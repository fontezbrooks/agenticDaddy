// RSI increment 4: the check facts loop writes (design 3.2 steps 4 and 5, 3.8, 4 stage 4). At the
// end of a turn the rule triggers hands the facts results to a script that writes one proposal for
// ad/facts/checks and gates it, only when the profile is not observe and the option loops names
// facts. Otherwise the observe line is all. No model, and the hook stays silent with exit 0.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { SESSION, dispatch, fixture, write } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import {
  WRITING,
  addRuns,
  factsFile,
  neverRanRuns,
  place,
  proposalFiles,
  proposalText,
  proposalsDir,
  setFrontLine,
} from "./proposal-run.ts";
import type { Place } from "./proposal-run.ts";

const stopEvent = fixture("Stop/stop.json");
const DAY = 86_400_000;

// One end of a turn through the dispatcher, as Claude Code runs the async Stop registration.
const stop = (at: Place, extra: Vars = {}): void => {
  const r = dispatch(
    ["Stop", "triggers"],
    { ...stopEvent, session_id: SESSION, cwd: at.cwd },
    at.home,
    { ...WRITING, ...extra }
  );
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
};

const front = (home: string, id: string, key: string): string =>
  proposalText(home, id).match(new RegExp(`^${key}: ?(?<v>.*)$`, "mu"))?.groups
    ?.v ?? "";

const ids = (home: string): string[] =>
  proposalFiles(home)
    .filter((name) => name.endsWith(".md"))
    .map((name) => name.slice(0, -3));

const afterOf = (home: string, id: string): string =>
  JSON.parse(
    String(proposalText(home, id).match(/^After: (?<a>.*)$/mu)?.groups?.a)
  );

const observeLines = (home: string): Record<string, unknown>[] => {
  const file = path.join(home, ".claude", "agenticdaddy", "observe.jsonl");
  return existsSync(file)
    ? readFileSync(file, "utf-8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
};

const factsObserved = (home: string): number =>
  observeLines(home).filter((l) => l.rule === "triggers" && l.unit === "facts")
    .length;

const DATE = /\d{4}-\d{2}-\d{2}/u.source;

// --- the two switches (R1) ---

// Catches: a writer that writes nothing with both switches on, or a proposal that skips the gate.
test("standard with loops=facts: one proposal for ad/facts/checks is written and gated", () => {
  const at = place();
  addRuns(at);
  stop(at);
  const [id, ...more] = ids(at.home);
  assert.deepEqual(more, []);
  const p = String(id);
  assert.equal(front(at.home, p, "unit"), "facts");
  assert.equal(front(at.home, p, "target"), "ad/facts/checks");
  assert.equal(front(at.home, p, "status"), "passed");
  assert.match(
    afterOf(at.home, p),
    new RegExp(
      `^version: 1\\n- \`npm test\` passed 3 times, first run ${DATE}, last run ${DATE}\\n$`,
      "u"
    )
  );
  assert.equal(factsObserved(at.home), 1);
  assert.equal(existsSync(factsFile(at)), false);
});

// Catches: a writer that runs in observe, the first switch.
test("observe with loops=facts: only the observe line, no proposal", () => {
  const at = place();
  addRuns(at);
  stop(at, { AGENTICDADDY_PROFILE: "observe" });
  assert.deepEqual(ids(at.home), []);
  assert.equal(factsObserved(at.home), 1);
});

// Catches: a writer that runs when the option loops does not name facts, the second switch.
test("standard with loops empty or naming other loops: only the observe line, no proposal", () => {
  for (const loops of ["", "skill,lens"]) {
    const at = place();
    addRuns(at);
    stop(at, { AGENTICDADDY_LOOPS: loops });
    assert.deepEqual(ids(at.home), []);
    assert.equal(factsObserved(at.home), 1);
  }
});

// Catches: the plugin option not read where the environment variable is not set.
test("the plugin option loops counts as the switch when the variable is not set", () => {
  const at = place();
  addRuns(at);
  stop(at, {
    AGENTICDADDY_LOOPS: undefined,
    CLAUDE_PLUGIN_OPTION_LOOPS: "facts",
  });
  assert.equal(ids(at.home).length, 1);
});

// --- what is written ---

// Catches: a remove trigger turned into nothing, or into a proposal that drops the wrong line.
test("a kept check whose last two runs never ran gets a proposal that removes its line", () => {
  const at = place();
  write(
    factsFile(at),
    "version: 3\n- `npm test` passed 3 times\n- `npm run e2e` passed 4 times\n"
  );
  neverRanRuns(at);
  stop(at);
  const [id] = ids(at.home);
  assert.equal(front(at.home, String(id), "status"), "passed");
  assert.equal(
    afterOf(at.home, String(id)),
    "version: 4\n- `npm test` passed 3 times\n"
  );
});

// Catches: a check proposed again that the memory holds already, or one the memory has no room for.
test("no proposal for a check the memory holds, or for an eleventh check", () => {
  const held = place();
  write(factsFile(held), "version: 1\n- `npm test` passed 3 times\n");
  addRuns(held);
  stop(held);
  assert.deepEqual(ids(held.home), []);
  const full = place();
  const ten = Array.from(
    { length: 10 },
    (_, i) => `- \`npm run c${i}\` passed 3 times`
  );
  write(factsFile(full), `version: 1\n${ten.join("\n")}\n`);
  addRuns(full);
  stop(full);
  assert.deepEqual(ids(full.home), []);
});

// Catches: a removal for a check the memory does not hold.
test("no removal for a check the memory does not hold", () => {
  const at = place();
  neverRanRuns(at);
  stop(at);
  assert.deepEqual(ids(at.home), []);
});

// Catches: a new proposal on every turn while one waits for the person.
test("while a facts proposal waits, later turns write no other", () => {
  const at = place();
  addRuns(at);
  addRuns(at, "npm run lint");
  stop(at);
  stop(at);
  stop(at);
  assert.equal(ids(at.home).length, 1);
});

// --- after a fail or a no ---

// An invisible character in the command: the trigger and guard take it, check 2 of the gate does not.
const INVISIBLE_CHECK = "npm test\u200B";

// Catches: a script-written proposal given a rewrite (design 3.7), or written again within 7 days.
test("a proposal the gate fails is closed with no rewrite, and the trigger waits 7 days", () => {
  const at = place();
  addRuns(at, INVISIBLE_CHECK);
  stop(at);
  const [id] = ids(at.home);
  const p = String(id);
  assert.equal(front(at.home, p, "status"), "failed");
  assert.equal(front(at.home, p, "tries"), "2");
  assert.match(front(at.home, p, "gate"), /^form: /u);
  addRuns(at);
  stop(at);
  assert.deepEqual(ids(at.home), [p]);
  setFrontLine(
    at.home,
    p,
    "created",
    new Date(Date.now() - 8 * DAY).toISOString()
  );
  stop(at);
  assert.equal(ids(at.home).length, 2);
});

// Catches: a change the person turned down proposed again on the next turn.
test("a check whose proposal was rejected is not proposed again within 30 days; another is", () => {
  const at = place();
  addRuns(at);
  stop(at);
  const [first] = ids(at.home);
  setFrontLine(at.home, String(first), "status", "rejected");
  stop(at);
  assert.deepEqual(ids(at.home), [String(first)]);
  addRuns(at, "npm run lint");
  stop(at);
  const [, second] = ids(at.home);
  assert.match(afterOf(at.home, String(second)), /`npm run lint`/u);
  assert.doesNotMatch(afterOf(at.home, String(second)), /`npm test`/u);
});

// --- a hook never holds up a session ---

// Catches: an error in the writer that escapes the rule: the hook prints or exits non-zero.
test("a proposals folder that can't be written leaves the hook silent, exit 0", () => {
  const at = place();
  addRuns(at);
  write(proposalsDir(at.home), "not a folder\n");
  stop(at);
  assert.equal(factsObserved(at.home), 1);
});
