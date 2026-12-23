// The check-facts triggers of stage 4 (RSI design 4, stage 4, "Proposal"), on ledgers staged by hand:
// a check that meets every rule to be added fires, and one that misses any single rule stays quiet;
// two "never ran" in a row fire a removal.
import assert from "node:assert/strict";
import { test } from "node:test";

import { CHECK_LENGTH } from "../hooks/lib/ledger.ts";
import type { LedgerLine } from "../hooks/lib/ledger.ts";
import { fired } from "../hooks/lib/triggers.ts";
import type { Fired } from "../hooks/lib/triggers.ts";
import { reasonToRefuseCheck } from "../hooks/rules/guard.ts";
import { NOW, PROJECT, edit, fail, line, pass, repo } from "./triggers-run.ts";

const ctx = (named: readonly string[] = []) => ({
  now: NOW,
  project: PROJECT,
  named,
  worktree: repo,
  env: { HOME: repo },
});

const facts = (
  lines: readonly LedgerLine[],
  named: readonly string[] = []
): Fired[] => fired(lines, ctx(named)).filter((f) => f.unit === "facts");

const brief = (all: readonly Fired[]) =>
  all.map((f) => [f.trigger, f.stage, f.counts]);

// Passed in three sessions in 30 days, failed once and passed after an edit in session a.
const meetsEveryRule = (check = "npm test"): LedgerLine[] => [
  fail(10, "a", check),
  edit(10, "a"),
  pass(10, "a", check),
  pass(5, "b", check),
  line(2, "c", "done", { exit: 0, check, plan: "0123456789ab", task: "T1" }),
];

// Catches: a check-add trigger that never fires, or counts the wrong runs.
test("a check that meets every add rule fires check-add once, with its counts", () => {
  assert.deepEqual(brief(facts(meetsEveryRule())), [
    ["check-add", 4, { sessions: 3, passes: 3, failsThenPassed: 1 }],
  ]);
});

// Catches: dropping the rule of three sessions.
test("a check that passed in two sessions only stays quiet", () => {
  assert.deepEqual(facts(meetsEveryRule().slice(0, 4)), []);
});

// Catches: dropping the rule of 30 days.
test("a session whose pass is older than 30 days does not count", () => {
  const lines = meetsEveryRule();
  lines[3] = pass(31, "b");
  assert.deepEqual(facts(lines), []);
});

// Catches: dropping "failed at least once and passed after an edit".
test("a check that never failed, or passed again with no edit in between, stays quiet", () => {
  const noFail = [pass(10, "a"), pass(5, "b"), pass(2, "c")];
  assert.deepEqual(facts(noFail), []);
  const noEdit = [fail(10, "a"), pass(10, "a"), pass(5, "b"), pass(2, "c")];
  assert.deepEqual(facts(noEdit), []);
  const editBefore = [
    edit(10, "a"),
    fail(10, "a"),
    pass(10, "a"),
    pass(5, "b"),
    pass(2, "c"),
  ];
  assert.deepEqual(facts(editBefore), []);
  const otherSession = [
    fail(10, "a"),
    edit(10, "z"),
    pass(10, "a"),
    pass(5, "b"),
    pass(2, "c"),
  ];
  assert.deepEqual(facts(otherSession), []);
});

// Catches: dropping "not among the checks a person named", also when spaced differently.
test("a check a person named in .agenticdaddy.json stays quiet", () => {
  assert.deepEqual(facts(meetsEveryRule(), ["npm test"]), []);
  assert.deepEqual(facts(meetsEveryRule(), ["  npm   test "]), []);
});

// Catches: dropping check 4 of the gate: not standing alone, or refused by guard.
test("a check that does not stand alone, or that guard refuses, stays quiet", () => {
  for (const check of [
    "npm test | tail -5",
    "npm test; echo done",
    "npm test || true",
    "! npm test",
    "(npm test)",
    "npm test &>/dev/null",
    "cd sub && npm test",
  ]) {
    assert.deepEqual(facts(meetsEveryRule(check)), [], check);
  }
  const refused = "git reset --hard";
  assert.ok(reasonToRefuseCheck(refused, repo, {}));
  assert.deepEqual(facts(meetsEveryRule(refused)), []);
});

// Catches: a trigger that counts another project's lines.
test("lines of another project count for nothing", () => {
  const lines = meetsEveryRule().map((l) => ({ ...l, project: "other" }));
  assert.deepEqual(facts(lines), []);
});

// Catches: the same check spelled with other spaces counted as two checks.
test("runs of one check with other spacing count as one check", () => {
  const lines = meetsEveryRule();
  lines[3] = pass(5, "b", "npm   test");
  assert.deepEqual(brief(facts(lines)), [
    ["check-add", 4, { sessions: 3, passes: 3, failsThenPassed: 1 }],
  ]);
});

// What the ledger keeps of a check: its first CHECK_LENGTH characters (lib/ledger.ts).
const kept = (check: string): string => check.slice(0, CHECK_LENGTH);

// Catches: two long checks that share the part the ledger keeps counted as one check, so a failing
// "&& true" spelling and a passing "|| true" spelling, both cut, fire check-add (Codex on PR 75).
test("a check the ledger cut short is no evidence for a check fact", () => {
  const long = `npm test -- ${"x".repeat(CHECK_LENGTH)}`;
  const failing = kept(`${long} && true`);
  const passing = kept(`${long} || true`);
  assert.equal(failing, passing);
  const lines = [
    fail(10, "a", failing),
    edit(10, "a"),
    pass(10, "a", passing),
    pass(5, "b", passing),
    pass(2, "c", passing),
  ];
  assert.deepEqual(facts(lines), []);
  assert.deepEqual(facts([neverRan(3, failing), neverRan(2, passing)]), []);
  const whole = `npm test -- ${"x".repeat(CHECK_LENGTH - 13)}`;
  assert.equal(whole.length, CHECK_LENGTH - 1);
  assert.deepEqual(brief(facts(meetsEveryRule(whole))), [
    ["check-add", 4, { sessions: 3, passes: 3, failsThenPassed: 1 }],
  ]);
});

const neverRan = (days: number, check = "npm run e2e") =>
  line(days, "s", "red-refused", {
    exit: 127,
    reason: "never-ran",
    check,
    plan: "0123456789ab",
    task: "T1",
  });

// Catches: a remove trigger that never fires.
test("two runs in a row that never ran fire check-remove", () => {
  assert.deepEqual(brief(facts([neverRan(3), neverRan(2)])), [
    ["check-remove", 4, { neverRan: 2 }],
  ]);
});

// Catches: a remove on one never-ran, on two with another run between, or for a named check.
test("one never-ran, two with a run between, or a named check stay quiet", () => {
  assert.deepEqual(facts([neverRan(3)]), []);
  const between = line(2, "s", "red-recorded", {
    exit: 1,
    check: "npm run e2e",
  });
  assert.deepEqual(facts([neverRan(3), between, neverRan(1)]), []);
  assert.deepEqual(facts([neverRan(3), neverRan(2)], ["npm run e2e"]), []);
  const other = neverRan(2, "npm run other");
  assert.deepEqual(facts([neverRan(3), other]), []);
});

// Catches: a key that changes as a streak grows (a second line for one streak), or that a new
// streak shares (no line for it).
test("a streak keeps its key as it grows, and a new streak gets a new key", () => {
  const first = [neverRan(5), neverRan(4)];
  const [one] = facts(first);
  const [grown] = facts([...first, neverRan(3)]);
  assert.equal(grown?.key, one?.key);
  const ok = line(2, "s", "done", { exit: 0, check: "npm run e2e" });
  const again = facts([...first, ok, neverRan(1), neverRan(0)]);
  assert.equal(again.length, 2);
  assert.notEqual(again[0]?.key, again[1]?.key);
});

// Catches: spaces folded inside quotes, so two checks whose quoted arguments differ count as one
// (Codex on PR 75).
test("checks whose quoted arguments differ in spaces stay two checks", () => {
  const lines = [
    fail(10, "a", "npm test -- -t 'a  b'"),
    edit(10, "a"),
    pass(10, "a", "npm test -- -t 'a  b'"),
    pass(5, "b", "npm test -- -t 'a b'"),
    pass(2, "c", "npm test -- -t 'a b'"),
  ];
  assert.deepEqual(facts(lines), []);
  const spacedOutside = [
    fail(10, "a", "npm  test -- -t 'a  b'"),
    edit(10, "a"),
    pass(10, "a", "npm test -- -t 'a  b'"),
    pass(5, "b", "npm test  --  -t 'a  b'"),
    pass(2, "c", "npm test -- -t 'a  b' "),
  ];
  assert.equal(facts(spacedOutside).length, 1);
});

// Catches: an escaped quote read as the start of a quote, so spaces after it are kept and one check
// counts as two.
test("an escaped quote opens no quote, and the spaces after it fold", () => {
  const lines = [
    fail(10, "a", "npm test -- -t \\'a  b\\'"),
    edit(10, "a"),
    pass(10, "a", "npm test -- -t \\'a  b\\'"),
    pass(5, "b", "npm test -- -t \\'a b\\'"),
    pass(2, "c", "npm test -- -t \\'a   b\\'"),
  ];
  assert.equal(facts(lines).length, 1);
});

// Catches: the separator after an escaped space folded away, so `a\  b` (two arguments) and `a\ b`
// (one argument) count as one check (Codex on PR 75).
test("an escaped space keeps the separator after it: two checks, not one", () => {
  const lines = [
    fail(10, "a", "npm test -- a\\  b"),
    edit(10, "a"),
    pass(10, "a", "npm test -- a\\  b"),
    pass(5, "b", "npm test -- a\\ b"),
    pass(2, "c", "npm test -- a\\ b"),
  ];
  assert.deepEqual(facts(lines), []);
  const spacedAfter = [
    fail(10, "a", "npm test -- a\\  b"),
    edit(10, "a"),
    pass(10, "a", "npm test -- a\\  b"),
    pass(5, "b", "npm test -- a\\    b"),
    pass(2, "c", "npm test -- a\\ \tb"),
  ];
  assert.equal(facts(spacedAfter).length, 1);
});

// Catches: a newline folded into a space, so a check of two commands on two lines passes as one
// command standing alone, and merges with its one-line spelling (Codex on PR 75).
test("a check on two lines is two commands: no check-add, and not its one-line spelling", () => {
  const twoLines = "npm test\nnpm run lint";
  const lines = [
    fail(10, "a", twoLines),
    edit(10, "a"),
    pass(10, "a", twoLines),
    pass(5, "b", twoLines),
    pass(2, "c", twoLines),
  ];
  assert.deepEqual(facts(lines), []);
  const oneLine = "npm test npm run lint";
  const mixed = [
    fail(10, "a", oneLine),
    edit(10, "a"),
    pass(10, "a", oneLine),
    pass(5, "b", twoLines),
    pass(2, "c", twoLines),
  ];
  assert.deepEqual(facts(mixed), []);
});
