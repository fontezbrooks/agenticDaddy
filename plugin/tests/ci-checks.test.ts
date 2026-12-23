// Red CI checks of a pushed commit (Fontez, answer A, 2026-12-22): /ad:pr hands the line
// "checks on <commit>: <n> failed" to ad.ts threads, which writes it to the ledger as a count.
// ad.ts score counts it in stage 7, and the escape trigger (6 B) and checks-fixed (7) read it.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";

import { fired } from "../hooks/lib/triggers.ts";
import type { Fired } from "../hooks/lib/triggers.ts";
import { ad, gitRepo, tmp, write } from "./helpers.ts";
import { eventsOf, ledgerText, outcomesDir } from "./ledger-run.ts";
import { NOW, PROJECT, edit, fail, line, pass, repo } from "./triggers-run.ts";

const here = gitRepo();
const project = path.basename(here);

// Catches: threads that drops the checks line, writes it twice for one commit, keeps a check's
// name, or reads a line with text after the count.
test("threads writes one ci-checks line per commit, at the highest count, and no name", () => {
  const home = tmp();
  const r = ad(["threads"], {
    home,
    cwd: here,
    input: [
      "checks on abc1234def: 2 failed",
      "checks on abc1234def: 1 failed",
      "checks on 0123456789: 0 failed",
      "checks on 0123456789: 1 failed MARKER-name",
      "checks on not-a-sha: 1 failed",
      "fail test (1/2) https://github.com/o/r/actions/runs/1/job/2",
      "found on abc1234def by codex: 1",
    ].join("\n"),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Ledger: 3 line\(s\) written, 3 skipped\.$/mu);
  assert.deepEqual(
    eventsOf(home)
      .filter((l) => l.event === "ci-checks")
      .map(({ person: _p, ...rest }) => rest),
    [
      { stage: 7, event: "ci-checks", commit: "abc1234def", failed: 2 },
      { stage: 7, event: "ci-checks", commit: "0123456789", failed: 0 },
    ]
  );
  assert.doesNotMatch(ledgerText(home), /MARKER|test \(1\/2\)|actions/u);
});

let minute = 0;
const at = (event: string, fields: Readonly<Record<string, unknown>>) => {
  minute += 1;
  return JSON.stringify({
    at: new Date(Date.UTC(2026, 11, 1, 9, minute)).toISOString(),
    session: "s1",
    project,
    person: true,
    stage: 7,
    event,
    ...fields,
  });
};

// Catches: a score that counts a commit twice, sums the rounds, or leaves red checks out of stage 7.
test("score stage 7 counts the commits with a red check, each at its highest", () => {
  const home = tmp();
  // By hand: c1 had 2, then 3 (highest 3); c2 had 0; c3 had 1, twice (1). 2 of 3 commits, 4 in all.
  write(
    path.join(outcomesDir(home), "2026-12.jsonl"),
    `${[
      at("ci-checks", { commit: "c1c1c1c", failed: 2 }),
      at("ci-checks", { commit: "c2c2c2c", failed: 0 }),
      at("ci-checks", { commit: "c1c1c1c", failed: 3 }),
      at("ci-checks", { commit: "c3c3c3c", failed: 1 }),
      at("ci-checks", { commit: "c3c3c3c", failed: 1 }),
    ].join("\n")}\n`
  );
  const r = ad(["score"], { home, cwd: here });
  assert.equal(r.status, 0, r.stderr);
  assert.match(
    r.stdout,
    /^Stage 7 commit and pull request: no reported commit\.\n {2}Red checks: 2 of 3 reported commits had a failing check \(67%\), 4 failing checks in all\.$/mu
  );
});

const skills = (lines: Parameters<typeof fired>[0], trigger: string): Fired[] =>
  fired(lines, {
    now: NOW,
    project: PROJECT,
    named: [],
    worktree: repo,
    env: { HOME: repo },
  }).filter((f) => f.trigger === trigger);

const red = (session: string, failed: number, commit = "abc1234") =>
  line(1, session, "ci-checks", { commit, failed });

// Catches: an escape that does not read red checks, or fires on 0 failed or with no pass before.
test("a red check on a commit after a passing check fires escape", () => {
  assert.deepEqual(
    skills([pass(2, "s"), red("t", 2)], "escape").map((f) => f.counts),
    [{ threads: 0, reviewers: 0, failedChecks: 2 }]
  );
  assert.deepEqual(skills([pass(2, "s"), red("t", 0)], "escape"), []);
  assert.deepEqual(skills([red("t", 2), pass(1, "t")], "escape"), []);
});

// Catches: a stage 7 trigger for red checks that never fires, or fires with no edit, in another
// session, on 0 failed, or on a failing check after the edit.
test("a red check, then an edit and a passing check in the same session fire checks-fixed", () => {
  assert.deepEqual(
    skills([red("s", 2), edit(1, "s"), pass(1, "s")], "checks-fixed").map(
      (f) => [f.unit, f.stage, f.counts]
    ),
    [["skill", 7, { failedChecks: 2 }]]
  );
  const near = [
    [red("s", 2), pass(1, "s")],
    [red("s", 2), edit(1, "t"), pass(1, "t")],
    [red("s", 0), edit(1, "s"), pass(1, "s")],
    [red("s", 2), edit(1, "s"), fail(1, "s")],
    [red("s", 2, "not a commit"), edit(1, "s"), pass(1, "s")],
  ];
  for (const lines of near) {
    assert.deepEqual(skills(lines, "checks-fixed"), []);
  }
});

// Catches: triggers that key a commit by its spelling, so the 10-character id /ad:pr gives the
// threads and the full id it gives the checks count as two commits (Codex on PR 75).
test("one commit spelled short and full is one commit for escape and checks-fixed", () => {
  const full = "abc1234def5678901234567890abcdef12345678";
  const caught = [
    pass(2, "s"),
    line(1, "t", "review-threads", {
      commit: full.slice(0, 10),
      reviewer: "aaaaaaaaaaaa",
      threads: 2,
    }),
    red("t", 1, full),
  ];
  assert.deepEqual(
    skills(caught, "escape").map((f) => f.counts),
    [{ threads: 2, reviewers: 1, failedChecks: 1 }]
  );
  const fixed = [
    red("s", 1, full.slice(0, 10)),
    red("s", 2, full),
    edit(1, "s"),
    pass(1, "s"),
  ];
  assert.deepEqual(
    skills(fixed, "checks-fixed").map((f) => f.counts),
    [{ failedChecks: 2 }]
  );
  const two = [pass(2, "s"), red("t", 1, "abc1234"), red("t", 1, "abc1235")];
  assert.equal(skills(two, "escape").length, 2);
});
