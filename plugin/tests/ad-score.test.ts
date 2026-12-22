// ad.ts score (RSI design 6, row 2): the scores of stages 4 to 7, counted from the ledger. The
// ledger here is staged line by line, and every number the test expects was counted by hand.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import { test } from "node:test";

import { ad, gitRepo, plansDir, tmp, write } from "./helpers.ts";
import { outcomesDir } from "./ledger-run.ts";

const repo = gitRepo();
const project = path.basename(repo);

type Fields = Readonly<Record<string, unknown>>;

let minute = 0;
// One ledger line of this project, a minute after the one before.
const at = (event: string, fields: Fields = {}, where = project): string => {
  minute += 1;
  const time = new Date(Date.UTC(2026, 11, 1, 9, minute)).toISOString();
  return JSON.stringify({
    at: time,
    session: "s1",
    project: where,
    person: true,
    stage: 0,
    event,
    ...fields,
  });
};

const A = "aaaaaaaaaaaa";
const C = "cccccccccccc";
const D = "dddddddddddd";
const E = "eeeeeeeeeeee";

// Three finished plans (A, B, C), one open plan (D), and the lines of stages 6 and 7.
const staged = (home: string): { lines: string[]; b: string } => {
  const bFile = write(
    path.join(plansDir(home, project), "2026-12-20-add-slugs.md"),
    "---\nstatus: done\n---\n"
  );
  const B = createHash("sha256").update(bFile).digest("hex").slice(0, 12);
  const lines = [
    at("plan-written", { plan: A, reason: "size" }),
    at("plan-written", { plan: B, reason: "unattended" }),
    at("plan-written", { plan: C, reason: "draft" }),
    at("plan-approved", { plan: C, reason: "typed" }),
    at("plan-written", { plan: D, reason: "size" }),
    at("plan-refused"),
    at("plan-abandoned", { plan: E, reason: "replaced" }),
    at("plan-stale", { plan: E }),
    at("ruling", { plan: A }),
    at("ruling"),
    // A: T1 clean; T2 failed its first done; T3 had a refused red first. 1 of 3.
    at("red-recorded", { plan: A, task: "T1", exit: 1 }),
    at("done", { plan: A, task: "T1", exit: 0 }),
    at("done", { plan: A, task: "T2", exit: 1 }),
    at("done", { plan: A, task: "T2", exit: 0 }),
    at("red-refused", { plan: A, task: "T3", exit: 0, reason: "passes" }),
    at("red-recorded", { plan: A, task: "T3", exit: 1 }),
    at("done", { plan: A, task: "T3", exit: 0 }),
    at("plan-done", { plan: A, task: "T3" }),
    // B: both clean. 2 of 2.
    at("done", { plan: B, task: "T1", exit: 0 }),
    at("done", { plan: B, task: "T2", exit: 0 }),
    at("plan-done", { plan: B, task: "T2" }),
    // C: T1 three done runs; T2 did not finish first; T3 and T4 clean. 2 of 4.
    at("red-recorded", { plan: C, task: "T1", exit: 1 }),
    at("done", { plan: C, task: "T1", exit: 1 }),
    at("done", { plan: C, task: "T1", exit: 1 }),
    at("done", { plan: C, task: "T1", exit: 0 }),
    at("done", { plan: C, task: "T2", exit: null, reason: "did-not-finish" }),
    at("done", { plan: C, task: "T2", exit: 0 }),
    at("done", { plan: C, task: "T3", exit: 0 }),
    at("red-recorded", { plan: C, task: "T4", exit: 1 }),
    at("done", { plan: C, task: "T4", exit: 0 }),
    at("plan-done", { plan: C, task: "T4" }),
    // D is open: stage 5 counts its task, stage 4 does not.
    at("done", { plan: D, task: "T1", exit: 0 }),
    // Stage 6.
    at("check", { exit: 0, check: "npm test" }),
    at("check", { exit: 0, check: "npm test" }),
    at("check", { exit: 1, check: "npm test" }),
    at("check", { exit: 2, check: "npm run lint" }),
    at("check", { exit: 0, check: "npm run lint" }),
    at("turn-sent-back"),
    at("turn-sent-back"),
    at("turn-let-go", { reason: "stopped-again" }),
    at("fix-failed"),
    // Stage 7: c1 reported twice the same; c3 grew from 1 to 3; c2 had none.
    at("review-threads", { commit: "c1c1c1c", reviewer: "r1", threads: 2 }),
    at("review-threads", { commit: "c1c1c1c", reviewer: "r1", threads: 2 }),
    at("review-threads", { commit: "c1c1c1c", reviewer: "r2", threads: 1 }),
    at("review-threads", { commit: "c2c2c2c", reviewer: "r1", threads: 0 }),
    at("review-threads", { commit: "c3c3c3c", reviewer: "r2", threads: 1 }),
    at("review-threads", { commit: "c3c3c3c", reviewer: "r2", threads: 3 }),
    // Another project: only --all counts it.
    at("check", { exit: 1, check: "make test" }, "other-project"),
  ];
  return { lines, b: B };
};

const score = (home: string, args: readonly string[] = []) =>
  ad(["score", ...args], { home, cwd: repo });

// Catches: a score that counts a refused red, a second done or an open plan as clean, counts a
// repeated thread report twice, or counts the lines of another project.
test("score prints the stage 4 to 7 scores of three finished plans as counted by hand", () => {
  const home = tmp();
  const { lines, b } = staged(home);
  write(
    path.join(outcomesDir(home), "2026-12.jsonl"),
    `${lines.join("\n")}\nnot a line\n`
  );
  const r = score(home);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    r.stdout,
    [
      `Ledger: 47 lines, project ${project}.`,
      "Stage 4 plan: 5 of 9 tasks clean in 3 finished plans (56%).",
      `- ${A}: 1 of 3 tasks clean`,
      `- ${b} (2026-12-20-add-slugs.md): 2 of 2 tasks clean`,
      `- ${C}: 2 of 4 tasks clean`,
      "  Plans written 4, refused 1, approved 4, abandoned 1, stale 1. Rulings 2.",
      "Stage 5 build: 7 of 10 ticked tasks passed at their first done (70%). Tasks with three or more done runs: 1. Done runs 14, failed 4.",
      "Stage 6 prove and repair: 3 of 5 checks passed (60%). Turns sent back 2, let go 1. Failed fixes 1.",
      "Stage 7 commit and pull request: 2 of 3 reported commits got review threads (67%), 6 threads in all.",
      "",
    ].join("\n")
  );
  const all = score(home, ["--all"]);
  assert.match(all.stdout, /^Ledger: 48 lines, every project\.$/mu);
  assert.match(
    all.stdout,
    /^Stage 6 prove and repair: 3 of 6 checks passed \(50%\)\./mu
  );
});

// Catches: a score that divides by zero or prints NaN on an empty ledger, or exits other than 0.
test("score on an empty ledger prints none for each stage and exits 0", () => {
  const r = score(tmp());
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    r.stdout,
    [
      `Ledger: 0 lines, project ${project}.`,
      "Stage 4 plan: no finished plan.",
      "  Plans written 0, refused 0, approved 0, abandoned 0, stale 0. Rulings 0.",
      "Stage 5 build: no ticked task.",
      "Stage 6 prove and repair: no check. Turns sent back 0, let go 0. Failed fixes 0.",
      "Stage 7 commit and pull request: no reported commit.",
      "",
    ].join("\n")
  );
});

// Catches: score that ignores a wrong call.
test("score with a word after it is a wrong call", () => {
  assert.equal(score(tmp(), ["everything"]).status, 2);
});
