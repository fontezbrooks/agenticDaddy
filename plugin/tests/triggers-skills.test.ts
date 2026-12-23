// The learned-skill triggers (RSI design 4: stage 5, stage 6 triggers A and B, stage 7 with review
// threads only), on ledgers staged by hand: each fires on a ledger that meets its rule, and stays
// quiet on a near miss.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { LedgerLine } from "../hooks/lib/ledger.ts";
import { fired } from "../hooks/lib/triggers.ts";
import type { Fired } from "../hooks/lib/triggers.ts";
import { NOW, PROJECT, edit, fail, line, pass, repo } from "./triggers-run.ts";

const PLAN = "0123456789ab";
const COMMIT = "abc1234";

const skills = (lines: readonly LedgerLine[], trigger: string): Fired[] =>
  fired(lines, {
    now: NOW,
    project: PROJECT,
    named: [],
    worktree: repo,
    env: { HOME: repo },
  }).filter((f) => f.unit === "skill" && f.trigger === trigger);

const brief = (all: readonly Fired[]) =>
  all.map((f) => [f.trigger, f.stage, f.counts]);

const done = (session: string, exit: number, task = "T1") =>
  line(1, session, "done", { exit, plan: PLAN, task, check: "npm test" });

// Catches: a stage 5 trigger that never fires.
test("a task that needed three done runs and then passed fires done-runs", () => {
  const lines = [done("s", 1), done("s", 1), done("s", 0)];
  assert.deepEqual(brief(skills(lines, "done-runs")), [
    ["done-runs", 5, { runs: 3, failed: 2 }],
  ]);
});

// Catches: a stage 5 trigger on a pass at the second run, on three runs with no pass, or that
// adds up the runs of two tasks.
test("a pass at the second done, three fails, or two tasks of two runs stay quiet", () => {
  assert.deepEqual(skills([done("s", 1), done("s", 0)], "done-runs"), []);
  assert.deepEqual(
    skills([done("s", 1), done("s", 1), done("s", 1)], "done-runs"),
    []
  );
  const twoTasks = [done("s", 1), done("s", 1, "T2"), done("s", 0)];
  assert.deepEqual(skills(twoTasks, "done-runs"), []);
});

const fixFailed = (session: string) => line(1, session, "fix-failed");

// Catches: a stage 6 A trigger that never fires.
test("two failed fixes and then a passing check fire fixes", () => {
  const lines = [fixFailed("s"), fixFailed("s"), pass(1, "s")];
  assert.deepEqual(brief(skills(lines, "fixes")), [["fixes", 6, { fixes: 2 }]]);
  const byDone = [fixFailed("s"), fixFailed("s"), done("s", 0)];
  assert.equal(skills(byDone, "fixes").length, 1);
});

// Catches: a stage 6 A trigger on one failed fix, on no pass, on a pass between the fixes, or on
// fixes and a pass in two sessions.
test("one failed fix, no pass, a pass between, or another session stay quiet", () => {
  assert.deepEqual(skills([fixFailed("s"), pass(1, "s")], "fixes"), []);
  assert.deepEqual(skills([fixFailed("s"), fixFailed("s")], "fixes"), []);
  assert.deepEqual(
    skills(
      [fixFailed("s"), pass(1, "s"), fixFailed("s"), pass(1, "s")],
      "fixes"
    ),
    []
  );
  assert.deepEqual(
    skills([fixFailed("s"), fixFailed("s"), pass(1, "t")], "fixes"),
    []
  );
  assert.deepEqual(
    skills([fixFailed("s"), fixFailed("s"), fail(1, "s")], "fixes"),
    []
  );
});

const threads = (
  session: string,
  n: number,
  reviewer = "aaaaaaaaaaaa",
  commit = COMMIT
) => line(1, session, "review-threads", { commit, reviewer, threads: n });

// Catches: a stage 6 B trigger that never fires, or that adds up what /ad:pr reported twice.
test("review threads on a commit after a passing check fire escape", () => {
  const lines = [
    pass(2, "s"),
    threads("t", 2),
    threads("t", 2),
    threads("t", 1, "bbbbbbbbbbbb"),
  ];
  assert.deepEqual(brief(skills(lines, "escape")), [
    ["escape", 6, { threads: 3, reviewers: 2, failedChecks: 0 }],
  ]);
});

// Catches: an escape with no thread, or with no passing check before the threads.
test("a reviewed commit with no thread, or no passing check before it, stays quiet", () => {
  assert.deepEqual(skills([pass(2, "s"), threads("t", 0)], "escape"), []);
  assert.deepEqual(skills([fail(2, "s"), threads("t", 2)], "escape"), []);
  assert.deepEqual(skills([threads("t", 2), pass(1, "t")], "escape"), []);
});

// Catches: a stage 7 trigger that never fires.
test("threads, then an edit and a passing check in the same session fire threads-fixed", () => {
  const lines = [threads("s", 2), edit(1, "s"), fail(1, "s"), pass(1, "s")];
  assert.deepEqual(brief(skills(lines, "threads-fixed")), [
    ["threads-fixed", 7, { threads: 2 }],
  ]);
});

// Catches: a stage 7 count that keeps only the largest reviewer of a commit, so two reviewers with
// 2 and 3 threads log 3 (Codex on PR 75).
test("two reviewers on one commit, then an edit and a passing check, add up in threads-fixed", () => {
  const lines = [
    threads("s", 2, "aaaaaaaaaaaa"),
    threads("s", 3, "bbbbbbbbbbbb"),
    edit(1, "s"),
    pass(1, "s"),
  ];
  assert.deepEqual(brief(skills(lines, "threads-fixed")), [
    ["threads-fixed", 7, { threads: 5 }],
  ]);
});

// Catches: a stage 7 count that adds up the rounds of one reviewer: /ad:pr reports the same
// threads each round.
test("one reviewer reporting 2 and then 3 threads counts 3 in threads-fixed", () => {
  const lines = [threads("s", 2), threads("s", 3), edit(1, "s"), pass(1, "s")];
  assert.deepEqual(brief(skills(lines, "threads-fixed")), [
    ["threads-fixed", 7, { threads: 3 }],
  ]);
});

// Catches: a stage 7 trigger with no edit, with the edit before the threads, with the edit and
// pass in another session, or on a commit with no thread.
test("no edit, an edit before the threads, another session, or no thread stay quiet", () => {
  const near: readonly (readonly LedgerLine[])[] = [
    [threads("s", 2), pass(1, "s")],
    [edit(1, "s"), threads("s", 2), pass(1, "s")],
    [threads("s", 2), edit(1, "t"), pass(1, "t")],
    [threads("s", 0), edit(1, "s"), pass(1, "s")],
    [threads("s", 2), edit(1, "s"), fail(1, "s")],
  ];
  for (const lines of near) {
    assert.deepEqual(skills(lines, "threads-fixed"), []);
  }
});

// Catches: a key that changes on a later event, so the same evidence is logged again.
test("the key of each skill trigger stays the same when later lines come", () => {
  const base = [
    done("s", 1),
    done("s", 1),
    done("s", 0),
    fixFailed("s"),
    fixFailed("s"),
    pass(1, "s"),
    threads("s", 2),
    edit(1, "s"),
    pass(1, "s"),
  ];
  const later = [...base, done("s", 0, "T2"), pass(0, "s"), threads("s", 1)];
  for (const trigger of ["done-runs", "fixes", "escape", "threads-fixed"]) {
    const keys = skills(base, trigger).map((f) => f.key);
    assert.equal(keys.length, 1, trigger);
    assert.deepEqual(
      skills(later, trigger).map((f) => f.key),
      keys,
      trigger
    );
  }
});

// Catches: an id that is not an id (a commit or plan that is no hex, a task that is no T<n>) carried into a key.
test("a line whose ids are out of form fires nothing", () => {
  const badTask = [
    line(1, "s", "done", { exit: 1, plan: PLAN, task: "rm -rf" }),
    line(1, "s", "done", { exit: 1, plan: PLAN, task: "rm -rf" }),
    line(1, "s", "done", { exit: 0, plan: PLAN, task: "rm -rf" }),
  ];
  assert.deepEqual(skills(badTask, "done-runs"), []);
  const badCommit = [
    pass(2, "s"),
    threads("s", 2, "aaaaaaaaaaaa", "not a commit"),
    edit(1, "s"),
    pass(1, "s"),
  ];
  assert.deepEqual(skills(badCommit, "escape"), []);
  assert.deepEqual(skills(badCommit, "threads-fixed"), []);
});
