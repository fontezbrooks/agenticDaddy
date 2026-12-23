// RSI increment 4: who reads the kept check facts (design 3.11, 4 stage 4 "Who reads it"). /ad:plan
// and /ad:verify look for a check in one more place, right after .agenticdaddy.json; the end-of-turn
// check names the commands of the kept facts after the project's own and before the session's.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  PLUGIN,
  SESSION,
  dispatch,
  fixture,
  gitRepo,
  tmp,
  write,
  writeState,
} from "./helpers.ts";
import { factsFile } from "./proposal-run.ts";
import type { Place } from "./proposal-run.ts";

const stopEvent = fixture("Stop/stop.json");

// The reason the end-of-turn check gives for a turn with unchecked edits, in a repository whose
// person named one check and whose memory keeps one fact.
const stopReason = (at: Place): string => {
  writeState(at.home, {
    changed: [path.join(at.cwd, "src", "a.ts")],
    unverified: true,
    checks: [{ command: "npm run session-check", exit: 0 }],
  });
  const r = dispatch(
    ["Stop", "verify"],
    { ...stopEvent, session_id: SESSION, cwd: at.cwd },
    at.home,
    { AGENTICDADDY_MEMORY: "files" }
  );
  assert.equal(r.status, 0, r.stderr);
  return String(JSON.parse(r.stdout).reason);
};

const withNamed = (): Place => {
  const at = { home: tmp(), cwd: gitRepo() };
  write(
    path.join(at.cwd, ".agenticdaddy.json"),
    JSON.stringify({ checks: ["npm run named"] })
  );
  return at;
};

// Catches: an end-of-turn check that leaves the kept facts out, or names them before the person's.
test("the end-of-turn check names the kept facts after the project's checks and before the session's", () => {
  const at = withNamed();
  write(
    factsFile(at),
    "version: 2\n- `npm run fact` passed 3 times, first run 2026-12-01, last run 2026-12-20\n"
  );
  assert.match(
    stopReason(at),
    /^Checks: `npm run named`, `npm run fact`, `npm run session-check`\.$/mu
  );
});

// Catches: a memory that can't be read making the rule throw, so the turn goes on with no block.
test("a facts memory that can't be read leaves the other checks named", () => {
  const at = withNamed();
  mkdirSync(factsFile(at), { recursive: true });
  assert.match(
    stopReason(at),
    /^Checks: `npm run named`, `npm run session-check`\.$/mu
  );
});

const skill = (name: string): string =>
  readFileSync(path.join(PLUGIN, "skills", name, "SKILL.md"), "utf-8");

// The place of each needle in the text, in the order given: every one is there, in that order.
const inOrder = (text: string, needles: readonly string[]): boolean => {
  const at = needles.map((needle) => text.indexOf(needle));
  return (
    at.every((i) => i !== -1) &&
    at.every((i, n) => n === 0 || i > Number(at[n - 1]))
  );
};

// Catches: the check facts read before what the person named, or not read at all.
test("/ad:verify and /ad:plan read the check facts right after .agenticdaddy.json", () => {
  const verify = skill("verify");
  assert.ok(
    inOrder(verify, [
      "`checks` in `.agenticdaddy.json`",
      "`ad.ts memory load ad/facts/checks`",
      "The project's own scripts",
    ]),
    "verify rule 2"
  );
  const plan = skill("plan");
  assert.ok(
    inOrder(plan, [
      "`checks` in `.agenticdaddy.json`",
      "`ad.ts memory load ad/facts/checks`",
      "the project's own scripts",
    ]),
    "plan rule 6"
  );
});
