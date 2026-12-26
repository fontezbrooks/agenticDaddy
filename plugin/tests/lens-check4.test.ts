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

// The card on which Fontez approved each shipped list (answer A on each, 2026-12-26).
const CARDS: Readonly<Record<string, string>> = {
  "spec/learning.md": "6jG79fx7M456vp2C",
  "spec/ledger.md": "6jG79fxGP84vQw6j",
  "spec/prompts.md": "6jG79fxGqp3CVj2j",
  "business/cost.md": "6jG79fwVPjXj9fXC",
  "business/framework.md": "6jG79g3VCHj3C3pC",
  "business/panel.md": "6jG79g2XM5VVWMgC",
};

// Catches: an approval of a shipped list lost, or one that names no card of Fontez's.
test("every shipped list is approved, each by Fontez on its own card", () => {
  const approvals: Record<string, string> = {};
  for (const roster of ["spec", "business"] as const) {
    const read = readRoster(roster, SHIPPED);
    assert.ok("lists" in read, roster);
    for (const list of read.lists.filter(isApproved)) {
      approvals[`${roster}/${list.document}`] = list.approvedBy;
    }
  }
  assert.deepEqual(
    approvals,
    Object.fromEntries(
      Object.entries(CARDS).map(([document, card]) => [
        document,
        `Fontez (Todoist card ${card}, 2026-12-26)`,
      ])
    )
  );
});

// Catches: check 4 passing a lens proposal on the shipped lists: the runs of a proposal are increment 8.
test("with the shipped lists, check 4 fails for every lens: the runs of a proposal come in increment 8", () => {
  for (const lens of ALL) {
    assert.match(
      lensBaselineProblem(lens, SHIPPED),
      /come in increment 8/u,
      lens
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
