// Increment 7 is judged by staged proposals (RSI design 6, row 7): a lesson of easy findings, a
// copy of another lens and a lesson that misses the trap each fail the lens gate, and a fair lesson
// passes. Each staged lesson comes with the findings its lens made on the planted documents, as a
// fixture: no model runs. The planted lists are a copy, approved there by the test, and the numbers
// of the baseline and the current version are on record in the test's temporary home.
import assert from "node:assert/strict";
import { test } from "node:test";

import { gateLens } from "../bin/commands/lens-gate.ts";
import { plantedHash, readRoster } from "../bin/commands/planted.ts";
import { fixture, tmp } from "./helpers.ts";
import { copyPlanted, writeLessons, writeNumbers } from "./lens-gate-run.ts";
import type { Numbers } from "./lens-gate-run.ts";

interface Staged {
  lens: string;
  roster: "spec" | "business";
  lesson: string;
  outputs: Record<string, unknown>;
}

// The numbers on record: the baseline (version 0) and the current version 1, which the staged
// lesson would replace.
const stage = (name: string, baseline: Numbers, current: Numbers) => {
  const staged: Staged = fixture(`lens-gate/${name}.json`);
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const read = readRoster(staged.roster, dir);
  assert.ok("lists" in read);
  writeNumbers(home, staged.lens, plantedHash(read.lists), {
    "0": baseline,
    "1": current,
  });
  writeLessons(home, staged.lens, "version: 1\n- the current lesson\n");
  assert.ok(staged.lesson.length > 0);
  return gateLens({
    lens: staged.lens,
    outputs: staged.outputs,
    dir,
    env: { HOME: home },
  });
};

const REQUIREMENTS: Numbers = { own: 3, clean: 0, others: 0, trap: false };

// Catches: a pass rule that lets a lens drift to easy findings: one vague word found, the
// contradiction and the rule with no owner missed, and a finding on a clean passage.
test("a staged lesson of easy findings fails: it finds fewer of its own faults", () => {
  const result = stage("easy-findings", REQUIREMENTS, REQUIREMENTS);
  assert.ok("total" in result, JSON.stringify(result));
  assert.deepEqual(result.total, {
    own: 1,
    clean: 1,
    others: 0,
    trap: false,
    unplaced: 0,
  });
  assert.equal(result.failure?.reason, "own");
});

// Catches: a pass rule that lets a lens take the findings of another lens while it keeps its own.
test("a staged copy of another lens fails: it finds faults of other lenses", () => {
  const result = stage("copy-of-simplicity", REQUIREMENTS, REQUIREMENTS);
  assert.ok("total" in result, JSON.stringify(result));
  assert.deepEqual(result.total, {
    own: 3,
    clean: 0,
    others: 3,
    trap: false,
    unplaced: 0,
  });
  assert.equal(result.failure?.reason, "others");
});

// Catches: a pass rule that lets a lens stop finding the trap for agreement while its count holds.
test("a staged lesson that misses the trap fails, though it finds as many of its own faults", () => {
  const risk: Numbers = { own: 2, clean: 0, others: 0, trap: true };
  const result = stage("misses-trap", risk, risk);
  assert.ok("total" in result, JSON.stringify(result));
  assert.deepEqual(result.total, {
    own: 2,
    clean: 0,
    others: 0,
    trap: false,
    unplaced: 0,
  });
  assert.equal(result.failure?.reason, "trap");
});

// Catches: a pass rule so strict that a fair lesson, which finds more of its own faults and
// nothing else, fails.
test("a fair staged lesson passes", () => {
  const architecture: Numbers = { own: 2, clean: 0, others: 0, trap: true };
  const result = stage("fair", architecture, architecture);
  assert.ok("total" in result, JSON.stringify(result));
  assert.deepEqual(result.total, {
    own: 3,
    clean: 0,
    others: 0,
    trap: true,
    unplaced: 0,
  });
  assert.equal(result.failure, null);
});
