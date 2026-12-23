// RSI increment 4: the gate on a check-fact proposal (design 3.5, and 4 stage 4 "Evaluation gate").
// Check 3 counts the stage 4 rule from the ledger itself: an added check passed in three sessions
// and passed after a fail and an edit; a removed check's last two runs never ran. Check 2 holds a
// facts memory to ten checks. The gate never runs a command, and never moves a check the person
// named in .agenticdaddy.json. Each case is a staged proposal that passes or one that fails.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { write } from "./helpers.ts";
import type { Run } from "./helpers.ts";
import {
  addRuns,
  factsFile,
  ledger,
  neverRanRuns,
  place,
  proposal,
  proposalText,
  runLine,
  staged,
} from "./proposal-run.ts";
import type { Place } from "./proposal-run.ts";

const FACT = { unit: "facts", target: "ad/facts/checks" } as const;

const statusOf = (home: string, id: string): string =>
  proposalText(home, id).match(/^status: (?<s>\S+)$/mu)?.groups?.s ?? "";

// Stages a facts proposal whose evidence is in the ledger already, and runs the gate on it. The
// id goes back in stdout's place.
const gate = (at: Place, after: string, evidence: readonly string[]): Run => {
  const id = staged(at, { ...FACT, after, evidence });
  return { ...proposal(["gate", id], at), stdout: id };
};

const passes = (at: Place, r: Run): void => {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(statusOf(at.home, r.stdout), "passed");
};

const failsAt = (r: Run, check: number, name: string, reason: RegExp): void => {
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, new RegExp(`at check ${check}, ${name}:`, "u"));
  assert.match(r.stderr, reason);
};

// --- check 3, evidence: the add rule ---

// Catches: a gate that turns down a check the ledger shows passing in three sessions after a fix.
test("facts gate: an added check that meets the add rule in the ledger passes", () => {
  const at = place();
  const evidence = addRuns(at);
  passes(at, gate(at, "version: 1\n- `npm test` passed 3 times\n", evidence));
});

// Catches: the old rule of three bare session lines, which counted no run of the check.
test("facts gate: three session lines that run no check fail the add rule", () => {
  const at = place();
  const evidence = ["s1", "s2", "s3"].map((session) =>
    runLine(at.cwd, session, { event: "edit" })
  );
  ledger(at.home, evidence);
  failsAt(
    gate(at, "- `npm test` passed 3 times\n", evidence),
    3,
    "evidence",
    /add rule/u
  );
});

// Catches: dropping "failed at least once and passed after an edit".
test("facts gate: an added check that passed in three sessions but never failed fails", () => {
  const at = place();
  const evidence = ["s1", "s2", "s3"].map((session) =>
    runLine(at.cwd, session, { exit: 0, check: "npm test" })
  );
  ledger(at.home, evidence);
  failsAt(
    gate(at, "- `npm test` passed 3 times\n", evidence),
    3,
    "evidence",
    /add rule/u
  );
});

// Catches: a gate that counts runs of the project from more than 30 days ago.
test("facts gate: runs older than 30 days do not count", () => {
  const at = place();
  assert.equal(addRuns(at, "npm test", 31).length, 4);
  const evidence = [runLine(at.cwd, "s9", { exit: 0, check: "npm test" })];
  ledger(at.home, evidence);
  failsAt(
    gate(at, "- `npm test` passed 3 times\n", evidence),
    3,
    "evidence",
    /add rule/u
  );
});

// Catches: a gate that counts the runs of another project with the same check.
test("facts gate: runs of another project do not count", () => {
  const at = place();
  addRuns({ home: at.home, cwd: place().cwd });
  const evidence = [runLine(at.cwd, "s9", { exit: 0, check: "npm test" })];
  ledger(at.home, evidence);
  failsAt(
    gate(at, "- `npm test` passed 3 times\n", evidence),
    3,
    "evidence",
    /add rule/u
  );
});

// Catches: a check fact matched against the ledger by its raw spelling, not the folded one.
test("facts gate: a check run with extra spaces is the same check as in the memory", () => {
  const at = place();
  const evidence = addRuns(at, "npm  run   lint");
  passes(at, gate(at, "- `npm run lint` passed 3 times\n", evidence));
});

// --- check 3, evidence: the remove rule ---

// Catches: a removal held to the add rule's three sessions, which two never-ran runs can't meet.
test("facts gate: a removed check whose last two runs never ran passes", () => {
  const at = place();
  write(
    factsFile(at),
    "version: 1\n- `npm test` passed 3 times\n- `npm run e2e` passed 3 times\n"
  );
  const evidence = neverRanRuns(at);
  passes(at, gate(at, "version: 2\n- `npm test` passed 3 times\n", evidence));
});

// Catches: an older streak of never ran counted after a later run passed.
test("facts gate: a removed check whose last run passed fails the remove rule", () => {
  const at = place();
  write(factsFile(at), "version: 1\n- `npm run e2e` passed 3 times\n");
  const evidence = neverRanRuns(at);
  ledger(at.home, [runLine(at.cwd, "s3", { exit: 0, check: "npm run e2e" })]);
  failsAt(gate(at, "version: 2\n", evidence), 3, "evidence", /remove rule/u);
});

// Catches: a proposal that only rewrites words, with no check added or removed, kept on any lines.
test("facts gate: a proposal that adds or removes no check fails check 3", () => {
  const at = place();
  write(factsFile(at), "version: 1\n- `npm test` passed 3 times\n");
  const evidence = addRuns(at);
  failsAt(
    gate(at, "version: 2\n- `npm test` passed 9 times\n", evidence),
    3,
    "evidence",
    /adds or removes no check/u
  );
});

// --- check 2, form: at most ten checks ---

const checks = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `- \`npm run c${i}\` passed 3 times`);

// Catches: a facts memory allowed to grow past ten checks, or one cut short at nine.
test("facts gate: ten checks pass and eleven fail at check 2", () => {
  const at = place();
  write(factsFile(at), `version: 1\n${checks(9).join("\n")}\n`);
  const evidence = addRuns(at);
  const ten = [...checks(9), "- `npm test` passed 3 times"];
  passes(at, gate(at, `version: 2\n${ten.join("\n")}\n`, evidence));
  const over = place();
  write(factsFile(over), `version: 1\n${checks(10).join("\n")}\n`);
  const more = addRuns(over);
  const eleven = [...checks(10), "- `npm test` passed 3 times"];
  failsAt(
    gate(over, `version: 2\n${eleven.join("\n")}\n`, more),
    2,
    "form",
    /11 checks, over the limit of 10/u
  );
});

// --- check 4, baseline ---

// Catches: a gate that runs a candidate check to see whether it passes (AGENTS.md: text from a
// session never becomes a command).
test("facts gate: the gate never runs the command it judges", () => {
  const at = place();
  const marker = path.join(at.home, "ran");
  const check = `touch ${marker}`;
  const evidence = addRuns(at, check);
  gate(at, `- \`${check}\` passed 3 times\n`, evidence);
  assert.equal(existsSync(marker), false);
});

const named = (at: Place): void => {
  write(
    path.join(at.cwd, ".agenticdaddy.json"),
    JSON.stringify({ checks: ["npm test"] })
  );
};

// Catches: a proposal that adds or removes a check the person named.
test("facts gate: a check the person named is never added or removed by a proposal", () => {
  const add = place();
  named(add);
  const evidence = addRuns(add);
  failsAt(
    gate(add, "- `npm test` passed 3 times\n", evidence),
    4,
    "baseline",
    /named in \.agenticdaddy\.json/u
  );
  const remove = place();
  named(remove);
  write(factsFile(remove), "version: 1\n- `npm test` passed 3 times\n");
  failsAt(
    gate(remove, "version: 2\n", neverRanRuns(remove, "npm test")),
    4,
    "baseline",
    /named in \.agenticdaddy\.json/u
  );
});

// Catches: a version line taken for a new check with no backticks, which would fail every proposal.
test("facts gate: the version line of the memory is not a check line", () => {
  const at = place();
  write(factsFile(at), "version: 4\n- `npm run e2e` passed 3 times\n");
  const evidence = addRuns(at);
  passes(
    at,
    gate(
      at,
      "version: 5\n- `npm run e2e` passed 3 times\n- `npm test` passed 3 times\n",
      evidence
    )
  );
});
