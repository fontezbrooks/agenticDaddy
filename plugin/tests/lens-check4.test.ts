// Check 4 of the proposal gate for a lens (RSI design 3.5, 5.7), before any lens runs: no fault
// counts while a list of the lens's roster is not approved (decision 8). The runs of the lens with
// its proposed lessons are tested in lens-check4-runs.test.ts.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { plantedProblem } from "../bin/commands/lens-gate.ts";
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

// Catches: an approved shipped list read as waiting, so that no lens proposal could reach its runs.
test("with the shipped lists, nothing on the planted documents stops check 4 for any lens", () => {
  for (const lens of ALL) {
    assert.equal(plantedProblem(lens, SHIPPED), "", lens);
  }
});

// Catches: one approved list taken for the roster.
test("one list still waiting is enough to fail", () => {
  const dir = copyPlanted(true);
  editList(dir, "business", "cost.md", (l) => ({ ...l, approved: false }));
  assert.match(
    plantedProblem("risk", dir),
    /business roster are not all approved by a person.*1 of 3 wait/u
  );
});

// Catches: a list approved in a copy that still stops check 4, or a name that is no lens let through.
test("with every list approved nothing stops it, and a name that is no lens does", () => {
  const dir = copyPlanted(true);
  for (const lens of ALL) {
    assert.equal(plantedProblem(lens, dir), "", lens);
  }
  assert.equal(
    plantedProblem("nobody", dir),
    '"nobody" is not a lens of the spec or business roster'
  );
});

// Catches: a broken planted folder read as approved, or thrown out of the gate.
test("planted documents that can't be read fail check 4 with the problem", () => {
  const dir = copyPlanted(true);
  rmSync(path.join(dir, "spec", "ledger.md"));
  assert.match(
    plantedProblem("failure", dir),
    /^the planted documents of the spec roster can't be read: spec\/ledger\.faults\.json: no document ledger\.md beside it\./u
  );
});
