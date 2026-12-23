// ad.ts score --triggers (RSI design 6, row 3): the count of would-propose lines in the observe log,
// for each unit and trigger. The log is staged line by line, and every count was made by hand.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";

import { ad, gitRepo, tmp, write } from "./helpers.ts";

const repo = gitRepo();
const project = path.basename(repo);

const triggerLine = (
  unit: string,
  trigger: string,
  key: string,
  where = project
): string =>
  JSON.stringify({
    at: "2026-12-22T10:00:00.000Z",
    rule: "triggers",
    would: "propose",
    unit,
    trigger,
    stage: 0,
    project: where,
    key,
    counts: {},
  });

// By hand, this project: check-add 1 (k1 twice), done-runs 2 (k2, k3), escape 1 (k4); 4 in all.
// Another project: fixes 1 (k5). Not counted at all: guard lines, a broken line, a line with no key.
const staged = (home: string): void => {
  write(
    path.join(home, ".claude", "agenticdaddy", "observe.jsonl"),
    `${[
      triggerLine("facts", "check-add", "k1"),
      JSON.stringify({ at: "x", rule: "guard", would: "deny", key: "k9" }),
      triggerLine("skill", "done-runs", "k2"),
      triggerLine("facts", "check-add", "k1"),
      "{broken",
      triggerLine("skill", "done-runs", "k3"),
      triggerLine("skill", "escape", "k4"),
      triggerLine("skill", "fixes", "k5", "other-project"),
      JSON.stringify({
        rule: "triggers",
        unit: "skill",
        trigger: "fixes",
        project,
      }),
    ].join("\n")}\n`
  );
};

const score = (home: string, ...args: string[]) => {
  const r = ad(["score", "--triggers", ...args], { home, cwd: repo });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

// Catches: a repeated key counted twice, guard lines or another project's lines counted.
test("score --triggers prints the hand count of distinct would-propose lines for this project", () => {
  const home = tmp();
  staged(home);
  assert.equal(
    score(home),
    [
      `Would-propose lines in the observe log: 4, project ${project}.`,
      "- facts check-add (stage 4): 1",
      "- facts check-remove (stage 4): 0",
      "- skill done-runs (stage 5): 2",
      "- skill fixes (stage 6): 0",
      "- skill escape (stage 6): 1",
      "- skill threads-fixed (stage 7): 0",
      "- skill checks-fixed (stage 7): 0",
      "",
    ].join("\n")
  );
});

// Catches: --all that still filters by project.
test("score --triggers --all counts every project", () => {
  const home = tmp();
  staged(home);
  assert.match(
    score(home, "--all"),
    /^Would-propose lines in the observe log: 5, every project\.\n(?:.*\n){3}- skill fixes \(stage 6\): 1\n/u
  );
});

// Catches: a missing observe log that makes the command fail instead of printing zeros.
test("score --triggers with no observe log prints zeros and exits 0", () => {
  assert.match(
    score(tmp()),
    /^Would-propose lines in the observe log: 0, project .*\n- facts check-add \(stage 4\): 0\n/u
  );
});
