// The triggers rule at the end of a turn (RSI design 3.8, increment 3): one line in the observe log
// for each piece of evidence, in every profile, and nothing else written. It never stops a session:
// a broken ledger line, a ledger it can't read or a log it can't write leave the hook silent, exit 0.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import {
  SESSION,
  dispatch,
  fixture,
  gitRepo,
  snapshot,
  tmp,
  write,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import { outcomesDir } from "./ledger-run.ts";

const stopEvent = fixture("Stop/stop.json");
const DAY = 86_400_000;
const M = "MARKERt3Qv";

const month = (): string => new Date().toISOString().slice(0, 7);

const observePath = (home: string): string =>
  path.join(home, ".claude", "agenticdaddy", "observe.jsonl");

interface Staged {
  readonly event: string;
  readonly session?: string;
  readonly daysAgo?: number;
  readonly [key: string]: unknown;
}

// A ledger written by hand in the month file of now, one line for each signal, in order.
const stageLedger = (
  home: string,
  project: string,
  lines: readonly Staged[]
): void => {
  const text = lines
    .map(({ session = "s1", daysAgo = 0, ...rest }, i) =>
      JSON.stringify({
        at: new Date(Date.now() - daysAgo * DAY - 1000 + i).toISOString(),
        session,
        project,
        person: true,
        stage: 0,
        ...rest,
      })
    )
    .join("\n");
  write(path.join(outcomesDir(home), `${month()}.jsonl`), `${text}\n`);
};

// A check that meets every add rule of stage 4, and a task that needed three done runs (stage 5).
const evidence = (check: string): Staged[] => [
  { event: "check", exit: 1, check, session: "a", daysAgo: 3 },
  { event: "edit", session: "a", daysAgo: 3 },
  { event: "check", exit: 0, check, session: "a", daysAgo: 3 },
  { event: "check", exit: 0, check, session: "b", daysAgo: 2 },
  { event: "check", exit: 0, check, session: "c", daysAgo: 1 },
  { event: "done", exit: 1, plan: "0123456789ab", task: "T1" },
  { event: "done", exit: 1, plan: "0123456789ab", task: "T1" },
  { event: "done", exit: 0, plan: "0123456789ab", task: "T1" },
];

const stop = (home: string, repo: string, extra: Vars = {}) => {
  const r = dispatch(
    ["Stop", "triggers"],
    { ...stopEvent, session_id: SESSION, cwd: repo },
    home,
    extra
  );
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
};

const observed = (home: string): Record<string, unknown>[] =>
  existsSync(observePath(home))
    ? readFileSync(observePath(home), "utf-8")
        .split("\n")
        .filter(Boolean)
        .flatMap((text) => {
          try {
            return [JSON.parse(text)];
          } catch {
            return [];
          }
        })
    : [];

const triggerLines = (home: string) =>
  observed(home).filter((l) => l.rule === "triggers");

const setUp = (check = "npm test") => {
  const home = tmp();
  const repo = gitRepo();
  const project = path.basename(repo);
  stageLedger(home, project, evidence(check));
  return { home, repo, project };
};

// Catches: a rule that writes no line, the wrong fields, or more than unit, trigger and counts.
test("a Stop writes one would-propose line for each fired trigger", () => {
  const { home, repo, project } = setUp();
  stop(home, repo);
  const lines = triggerLines(home).map(({ at, key, ...rest }) => {
    assert.equal(typeof at, "string");
    assert.equal(typeof key, "string");
    return rest;
  });
  assert.deepEqual(lines, [
    {
      rule: "triggers",
      would: "propose",
      unit: "facts",
      trigger: "check-add",
      stage: 4,
      project,
      counts: { sessions: 3, passes: 3, failsThenPassed: 1 },
    },
    {
      rule: "triggers",
      would: "propose",
      unit: "skill",
      trigger: "done-runs",
      stage: 5,
      project,
      counts: { runs: 3, failed: 2 },
    },
  ]);
});

// Catches: a line written again on every later Stop for the same evidence, or new evidence missed.
test("the same evidence is logged once over many Stops, and new evidence once more", () => {
  const { home, repo, project } = setUp();
  stop(home, repo);
  stop(home, repo);
  assert.equal(triggerLines(home).length, 2);
  stageLedger(home, project, [
    ...evidence("npm test"),
    { event: "done", exit: 0, plan: "0123456789ab", task: "T1" },
    { event: "done", exit: 1, plan: "0123456789ab", task: "T2" },
    { event: "done", exit: 1, plan: "0123456789ab", task: "T2" },
    { event: "done", exit: 0, plan: "0123456789ab", task: "T2" },
  ]);
  stop(home, repo);
  stop(home, repo);
  assert.deepEqual(
    triggerLines(home).map((l) => l.trigger),
    ["check-add", "done-runs", "done-runs"]
  );
  const keys = triggerLines(home).map((l) => l.key);
  assert.equal(new Set(keys).size, 3);
});

// Catches: a rule left out of a profile: the observe log is written in every profile.
test("the rule writes its lines in the profiles standard, observe and minimal", () => {
  for (const profile of ["standard", "observe", "minimal"]) {
    const { home, repo } = setUp();
    const r = dispatch(
      ["Stop", "save", "learn", "triggers"],
      { ...stopEvent, session_id: SESSION, cwd: repo, transcript_path: "" },
      home,
      { AGENTICDADDY_PROFILE: profile }
    );
    assert.deepEqual([r.status, r.stdout], [0, ""], profile);
    assert.equal(triggerLines(home).length, 2, profile);
  }
});

// Catches: text from a session reaching the observe log: a check command, or a check a person named.
test("no observe line holds a marker value from a check or from .agenticdaddy.json", () => {
  const { home, repo } = setUp(`npm test -- --grep ${M}`);
  write(
    path.join(repo, ".agenticdaddy.json"),
    JSON.stringify({ checks: [`npm run ${M}-named`] })
  );
  stop(home, repo);
  assert.equal(triggerLines(home).length, 2);
  assert.doesNotMatch(readFileSync(observePath(home), "utf-8"), /MARKER/u);
});

// Catches: a check a person named in .agenticdaddy.json that the rule does not read.
test("a check named in .agenticdaddy.json is not proposed", () => {
  const { home, repo } = setUp();
  write(
    path.join(repo, ".agenticdaddy.json"),
    JSON.stringify({ checks: ["npm test"] })
  );
  stop(home, repo);
  assert.deepEqual(
    triggerLines(home).map((l) => l.trigger),
    ["done-runs"]
  );
});

// Catches: a rule that writes anything but the observe log: a proposal, a memory, a skill, state.
test("the rule writes nothing but lines in the observe log", () => {
  const { home, repo } = setUp();
  const before = snapshot(home);
  const repoBefore = snapshot(repo);
  stop(home, repo);
  const after = snapshot(home);
  const changed = Object.keys(after).filter((k) => after[k] !== before[k]);
  assert.deepEqual(
    changed.map((k) => path.relative(home, k)),
    [path.join(".claude", "agenticdaddy", "observe.jsonl")]
  );
  assert.deepEqual(snapshot(repo), repoBefore);
});

// Catches: a broken ledger line that stops the count, or ends the hook with output.
test("a broken ledger line is skipped and the rest still counts", () => {
  const { home, repo } = setUp();
  const file = path.join(outcomesDir(home), `${month()}.jsonl`);
  write(file, `{not json\n${readFileSync(file, "utf-8")}"a string"\n`);
  stop(home, repo);
  assert.equal(triggerLines(home).length, 2);
});

// Catches: a throw inside the rule that reaches the session: a ledger that can't be read, a log
// that can't be written, a cwd that is no folder, or no HOME.
test("a throw in the rule leaves the session going on, silent and exit 0", () => {
  const unreadable = tmp();
  const repo = gitRepo();
  mkdirSync(path.join(outcomesDir(unreadable), `${month()}.jsonl`), {
    recursive: true,
  });
  stop(unreadable, repo);
  assert.deepEqual(triggerLines(unreadable), []);

  const { home } = setUp();
  mkdirSync(observePath(home), { recursive: true });
  stop(home, repo);

  stop(setUp().home, path.join(tmp(), "gone"));
  stop(setUp().home, repo, { HOME: undefined });
});

// Catches: a broken trigger line in the observe log that stops the rule, so no new line is written.
test("a broken trigger line in the observe log is skipped, and the evidence is still logged", () => {
  const { home, repo } = setUp();
  write(
    observePath(home),
    `{"rule":"triggers","key":\n{"rule":"triggers","key":5}\n`
  );
  stop(home, repo);
  assert.equal(triggerLines(home).length, 3);
  assert.deepEqual(
    triggerLines(home)
      .slice(1)
      .map((l) => l.trigger),
    ["check-add", "done-runs"]
  );
});

// One commit caught and fixed in a project: an escape, threads-fixed and checks-fixed.
const caughtAndFixed = (session: string): Staged[] => [
  { event: "check", exit: 0, check: "npm test", session },
  {
    event: "review-threads",
    commit: "abc1234def",
    reviewer: "aaaaaaaaaaaa",
    threads: 2,
    session,
  },
  { event: "ci-checks", commit: "abc1234def", failed: 1, session },
  { event: "edit", session },
  { event: "check", exit: 0, check: "npm test", session },
];

// Catches: commit keys with no project, so a fork and its upstream that share a commit dedupe each
// other in the observe log, and the second project's evidence is never logged (Codex on PR 75).
test("one commit in two projects is logged once for each project", () => {
  const home = tmp();
  const upstream = gitRepo();
  const fork = gitRepo();
  const text = [
    ...caughtAndFixed("s1").map((l) => ({
      ...l,
      project: path.basename(upstream),
    })),
    ...caughtAndFixed("s2").map((l) => ({
      ...l,
      project: path.basename(fork),
    })),
  ]
    .map(({ session, project, ...rest }, i) =>
      JSON.stringify({
        at: new Date(Date.now() - 1000 + i).toISOString(),
        session,
        project,
        person: true,
        stage: 0,
        ...rest,
      })
    )
    .join("\n");
  write(path.join(outcomesDir(home), `${month()}.jsonl`), `${text}\n`);
  stop(home, upstream);
  stop(home, fork);
  const triggers = ["escape", "threads-fixed", "checks-fixed"];
  for (const repo of [upstream, fork]) {
    assert.deepEqual(
      triggerLines(home)
        .filter((l) => l.project === path.basename(repo))
        .map((l) => l.trigger),
      triggers
    );
  }
  assert.equal(new Set(triggerLines(home).map((l) => l.key)).size, 6);
});
