// Check 4 of the proposal gate for a lens (RSI design 3.5, 5.7), as far as increment 7 goes: no fault
// counts while a list of the lens's roster is not approved, and once all are, the lens runs on the
// planted documents still wait for increment 8. No lens proposal passes, and nothing runs a lens.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { lensBaselineProblem } from "../bin/commands/lens-gate.ts";
import { ROSTERS, isApproved, readRoster } from "../bin/commands/planted.ts";
import { SHIPPED, copyPlanted, editList } from "./lens-gate-run.ts";

const ALL = [...ROSTERS.spec, ...ROSTERS.business];

// Catches: an approval of a shipped list lost, or one given that Fontez did not give.
test("of the shipped lists only spec/learning is approved", () => {
  const approved: string[] = [];
  for (const roster of ["spec", "business"] as const) {
    const read = readRoster(roster, SHIPPED);
    assert.ok("lists" in read, roster);
    for (const list of read.lists.filter(isApproved)) {
      approved.push(`${roster}/${list.document}`);
    }
  }
  assert.deepEqual(approved, ["spec/learning.md"]);
});

// Catches: check 4 passing a lens proposal while its roster's fault lists are not approved (R1).
test("with the shipped lists, check 4 fails for every lens: the lists wait for approval", () => {
  const waiting = { spec: 2, business: 3 };
  for (const lens of ALL) {
    const roster = ROSTERS.spec.includes(lens) ? "spec" : "business";
    assert.equal(
      lensBaselineProblem(lens, SHIPPED),
      `the fault lists of the ${roster} roster are not all approved by a person, so no planted fault counts yet: ${waiting[roster]} of 3 wait for approval`
    );
  }
});

// Catches: one approved list taken for the roster.
test("one list still waiting is enough to fail", () => {
  const dir = copyPlanted(true);
  editList(dir, "business", "cost.md", (l) => ({ ...l, approved: false }));
  assert.match(
    lensBaselineProblem("risk", dir),
    /business roster are not all approved by a person.*1 of 3 wait/u
  );
});

// Catches: check 4 passing, or running a lens, once the lists are approved: that is increment 8.
test("with every list approved, check 4 still fails: the lens runs come in increment 8", () => {
  const dir = copyPlanted(true);
  for (const lens of ALL) {
    assert.match(lensBaselineProblem(lens, dir), /come in increment 8/u, lens);
  }
  assert.equal(
    lensBaselineProblem("nobody", dir),
    '"nobody" is not a lens of the spec or business roster'
  );
});

// Catches: a broken planted folder read as approved, or thrown out of the gate.
test("planted documents that can't be read fail check 4 with the problem", () => {
  const dir = copyPlanted(true);
  rmSync(path.join(dir, "spec", "ledger.md"));
  assert.match(
    lensBaselineProblem("failure", dir),
    /^the planted documents of the spec roster can't be read: spec\/ledger\.faults\.json: no document ledger\.md beside it\./u
  );
});
