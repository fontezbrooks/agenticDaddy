// RSI increment 4: a facts proposal the loop wrote is kept only after the person typed
// /ad:proposal keep <id> (design 3.6), lands in the memory ad/facts/checks with its version line,
// and a revert gives back the exact bytes the memory held before (design 3.7).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { SESSION, dispatch, fixture, write, writeState } from "./helpers.ts";
import {
  WRITING,
  addRuns,
  factsFile,
  neverRanRuns,
  place,
  proposal,
  proposalFiles,
  proposalText,
} from "./proposal-run.ts";
import type { Place } from "./proposal-run.ts";

const stopEvent = fixture("Stop/stop.json");

// One end of a turn: the loop writes and gates a proposal. Its id.
const written = (at: Place): string => {
  dispatch(
    ["Stop", "triggers"],
    { ...stopEvent, session_id: SESSION, cwd: at.cwd },
    at.home,
    WRITING
  );
  const file = proposalFiles(at.home).find((name) => name.endsWith(".md"));
  return String(file).slice(0, -3);
};

const statusOf = (home: string, id: string): string =>
  proposalText(home, id).match(/^status: (?<s>\S+)$/mu)?.groups?.s ?? "";

// What the verb rule writes when a person types /ad:proposal <args>.
const typed = (home: string, args: string, kind = "attended"): void => {
  writeState(home, {
    kind,
    verbs: [{ verb: "proposal", args, at: new Date().toISOString() }],
  });
};

// Catches: a keep with no typed approval, or one the model approved for itself (design 3.6).
test("keep refuses a written facts proposal without the person's typed command", () => {
  const at = place();
  addRuns(at);
  const id = written(at);
  assert.equal(statusOf(at.home, id), "passed");
  const cases: [string, string][] = [
    ["", "attended"],
    [`reject ${id}`, "attended"],
    [`keep ${id}`, "headless"],
  ];
  for (const [args, kind] of cases) {
    writeState(at.home, { kind, verbs: [] });
    if (args) {
      typed(at.home, args, kind);
    }
    const r = proposal(["keep", id], at);
    assert.equal(r.status, 1, args);
    assert.match(r.stderr, /Only a person may keep/u);
  }
  assert.equal(existsSync(factsFile(at)), false);
  assert.equal(statusOf(at.home, id), "passed");
});

// Catches: a keep that writes something other than the proposal's text, or no version line.
test("a typed keep writes the memory with its version line, and a revert removes it again", () => {
  const at = place();
  addRuns(at);
  const id = written(at);
  typed(at.home, `keep ${id}`);
  const kept = proposal(["keep", id], at);
  assert.equal(kept.status, 0, kept.stderr);
  const memory = readFileSync(factsFile(at), "utf-8");
  assert.match(memory, /^version: 1\n- `npm test` passed 3 times, /u);
  assert.equal(memory.trim().split("\n").length, 2);
  typed(at.home, `revert ${id}`);
  assert.equal(proposal(["revert", id], at).status, 0);
  assert.equal(existsSync(factsFile(at)), false);
});

// Catches: a revert that rewrites the memory in its own format instead of the bytes it held.
test("a revert of a written removal restores every byte of the memory before", () => {
  const at = place();
  const before =
    "version: 7\r\n- `npm test` passed 3 times  \n\n- `npm run e2e` passed 1 time\n\t\n";
  write(factsFile(at), before);
  neverRanRuns(at);
  const id = written(at);
  typed(at.home, `keep ${id}`);
  assert.equal(proposal(["keep", id], at).status, 0);
  assert.equal(
    readFileSync(factsFile(at), "utf-8"),
    "version: 8\n- `npm test` passed 3 times\n"
  );
  typed(at.home, `revert ${id}`);
  assert.equal(proposal(["revert", id], at).status, 0);
  assert.equal(readFileSync(factsFile(at), "utf-8"), before);
});
