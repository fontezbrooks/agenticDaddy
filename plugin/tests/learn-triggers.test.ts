// The triggers of stages 5 to 7 turned on (RSI increment 5, design 4 stages 5 to 8): behind both
// switches, a trigger that fired on the session's own ledger lines starts one learning run, and what
// it drafts waits for the person as a proposal, a new skill too. One piece of evidence starts one run,
// and such runs get at most $5 of the month. Every test runs with a temporary HOME and the stand-in
// for claude (AGENTS.md).
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { writeProposal } from "../bin/commands/proposal-file.ts";
import { readLearn } from "../hooks/lib/learn-state.ts";
import { dueTriggers, reasonNotToTrigger } from "../hooks/lib/learn-trigger.ts";
import { writeSignal } from "../hooks/lib/ledger.ts";
import { tmp, write } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import {
  SESSION,
  calls,
  event,
  file,
  learnedNames,
  log,
  root,
  run,
  stub,
} from "./learn-worker-run.ts";
import { proposalFiles, proposalText } from "./proposal-run.ts";
import { lines, says, user } from "./stretches.ts";

const ON: Vars = {
  AGENTICDADDY_PROFILE: "standard",
  AGENTICDADDY_LOOPS: "skill",
};
const CWD = "/Users/dev/proj";

// A task of a plan that needed three done runs, the third passing: the trigger of stage 5.
const doneRuns = (home: string, session = SESSION): void => {
  for (const exit of [1, 1, 0]) {
    writeSignal(
      session,
      CWD,
      { event: "done", plan: "/plans/p.md", task: "T1", exit },
      { HOME: home }
    );
  }
};

// A stretch with no signal of today's three in it.
const plain = () => file([user(`Go on. ${"p".repeat(400)}`), says("Done.")]);

const learnLines = (home: string) => {
  const month = path.join(
    root(home),
    "outcomes",
    `${new Date().toISOString().slice(0, 7)}.jsonl`
  );
  return existsSync(month)
    ? readFileSync(month, "utf-8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
        .filter((line) => String(line.event).startsWith("learn-"))
    : [];
};

// Catches: a trigger that starts no run, or a draft from one saved with no approval.
test("a trigger of stage 5 starts a run with no signal in the transcript, and its new skill waits as a proposal", () => {
  const home = tmp();
  doneRuns(home);
  const s = stub();
  run(home, event("Stop", plain()), { ...s.extra, ...ON });
  assert.equal(calls(s.calls).length, 2);
  assert.deepEqual(learnedNames(home), []);
  const [line] = log(home);
  assert.deepEqual(
    [line?.result, line?.name, line?.loop],
    ["proposed", "learned-date-in-utc", "skill"]
  );
  const [name] = proposalFiles(home);
  assert.match(
    proposalText(home, String(name).slice(0, -3)),
    /^status: passed$/mu
  );
  assert.deepEqual(readLearn(SESSION, { HOME: home }).used?.length, 1);
  assert.deepEqual(
    learnLines(home).map((l) => [l.event, l.reason, l.unit]),
    [
      ["learn-signal", "done-runs", undefined],
      ["learn-run", undefined, "skill"],
    ]
  );
});

// Catches: one piece of evidence paid for at every Stop.
test("the same evidence starts one run: the next Stop is quiet", () => {
  const home = tmp();
  doneRuns(home);
  const s = stub();
  const at = plain();
  run(home, event("Stop", at), { ...s.extra, ...ON });
  appendFileSync(at, lines([user(`Later. ${"q".repeat(400)}`), says("Ok.")]));
  run(home, event("Stop", at), { ...s.extra, ...ON });
  assert.equal(calls(s.calls).length, 2);
  assert.deepEqual(
    log(home).map((l) => l.result),
    ["proposed", "quiet"]
  );
});

// Catches: a trigger that pays while the person has not turned the loop on.
test("with the profile observe, or loops not naming skill, a trigger starts no run", () => {
  for (const extra of [
    { AGENTICDADDY_PROFILE: "observe", AGENTICDADDY_LOOPS: "skill" },
    { AGENTICDADDY_PROFILE: "standard", AGENTICDADDY_LOOPS: "facts" },
  ]) {
    const home = tmp();
    doneRuns(home);
    const s = stub();
    run(home, event("Stop", plain()), { ...s.extra, ...extra });
    assert.equal(calls(s.calls).length, 0, JSON.stringify(extra));
    assert.deepEqual(
      log(home).map((l) => l.result),
      ["quiet"]
    );
  }
});

// Catches: a skill drawn from another session's evidence.
test("a trigger that fired on another session's lines starts no run here", () => {
  const home = tmp();
  doneRuns(home, "another-session");
  const s = stub();
  run(home, event("Stop", plain()), { ...s.extra, ...ON });
  assert.equal(calls(s.calls).length, 0);
});

const waiting = (home: string, n: number): void => {
  writeProposal(
    {
      id: `2026-12-23-skill-${n}`,
      unit: "skill",
      target: `learned-other-${n}`,
      status: "passed",
      tries: 1,
      created: new Date().toISOString(),
      worktree: CWD,
      gate: "pass 0",
      approved: "",
      kept: "",
      reverted: "",
      version: 0,
      before: null,
      after: "x",
      evidence: [],
    },
    { HOME: home }
  );
};

// Catches: money spent on proposals nobody reads, or the new loops eating what learning needs.
test("while five proposals wait, or triggered runs spent their $5 this month, a trigger starts no run", () => {
  const full = tmp();
  for (let n = 1; n <= 5; n += 1) {
    waiting(full, n);
  }
  assert.equal(
    reasonNotToTrigger({ HOME: full, ...ON }),
    "5 proposals wait for the person"
  );
  const spent = tmp();
  write(
    path.join(root(spent), "learn.log"),
    `${JSON.stringify({ at: new Date().toISOString(), run: "r1", result: "proposed", cost: 4.6, loop: "skill" })}\n${JSON.stringify({ at: new Date().toISOString(), run: "r2", result: "new", cost: 9 })}\n`
  );
  assert.match(
    reasonNotToTrigger({ HOME: spent, ...ON }),
    /share of \$5\.00 a month/u
  );
  assert.equal(reasonNotToTrigger({ HOME: tmp(), ...ON }), "");
  for (const home of [full, spent]) {
    doneRuns(home);
    const s = stub();
    run(home, event("Stop", plain()), { ...s.extra, ...ON });
    assert.equal(calls(s.calls).length, 0);
  }
});

// Catches: keys of other units or used ones counted as due.
test("dueTriggers gives the skill triggers of the session whose key was not used", () => {
  const home = tmp();
  doneRuns(home);
  const env = { HOME: home };
  const [due, ...rest] = dueTriggers(SESSION, CWD, [], env);
  assert.deepEqual(rest, []);
  assert.equal(due?.trigger, "done-runs");
  assert.deepEqual(dueTriggers(SESSION, CWD, [String(due?.key)], env), []);
  assert.deepEqual(dueTriggers("another-session", CWD, [], env), []);
});
