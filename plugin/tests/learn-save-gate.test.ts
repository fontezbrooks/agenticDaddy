// `ad.ts learn save` and decision 1 = C (RSI design 4 stage 8, 3.8). /ad:learn, which Claude may
// start by itself, saves through this command. Behind both switches a new version of a learned
// skill, and an addition to one, wait as proposals here too, as they do for a learning run; a new
// skill saves at once. With either switch off, the command is what it was. A temporary HOME
// each, and the stand-in for claude (AGENTS.md).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { saveLearned } from "../hooks/lib/learned.ts";
import { ad, gitRepo, pathOf, SESSION, tmp } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import { PATTERN } from "./learn-worker-run.ts";
import {
  ledger,
  proposalFiles,
  proposalText,
  runLine,
  skillFile,
} from "./proposal-run.ts";

const ON: Vars = {
  AGENTICDADDY_PROFILE: "standard",
  AGENTICDADDY_LOOPS: "skill",
};

interface Setup {
  readonly home: string;
  readonly cwd: string;
  readonly file: string;
  readonly bytes: string;
}

// A learned skill from an earlier session, and a ledger line of this session in the project.
const setup = (isEvidence = true): Setup => {
  const home = tmp();
  const cwd = gitRepo();
  const saved = saveLearned(PATTERN, {
    session: "earlier-session",
    project: "proj",
    env: { HOME: home },
  });
  if (isEvidence) {
    ledger(home, [runLine(cwd, SESSION, { exit: 0, check: "npm test" }, 0)]);
  }
  const file = pathOf(saved);
  return { home, cwd, file, bytes: readFileSync(file, "utf-8") };
};

const save = (s: Setup, input: string, extra: Vars = ON) =>
  ad(["learn", "save"], { home: s.home, cwd: s.cwd, input, extra });

const NEWER = JSON.stringify({
  ...PATTERN,
  name: "another-name",
  solution: "The second version.",
  updates: "learned-date-in-utc",
});

const ADDITION =
  "title: Dates in fixtures\nabsorb_into: learned-date-in-utc\naddition:\nAlso in fixtures.\n";

// The id of the one proposal written, from its file name.
const onlyId = (home: string): string => {
  const files = proposalFiles(home);
  assert.equal(files.length, 1, "one proposal was written");
  return String(files[0]).replace(/\.md$/u, "");
};

const statusOf = (home: string, id: string): string =>
  proposalText(home, id).match(/^status: (?<s>\S+)$/mu)?.groups?.s ?? "";

// Catches: a typed save that still replaces a learned skill while the skill loop is on.
test("with the skill loop on, a new version from learn save waits as a proposal and the skill keeps its bytes", () => {
  const s = setup();
  const r = save(s, NEWER);
  assert.equal(r.status, 0, r.stderr);
  const id = onlyId(s.home);
  assert.equal(statusOf(s.home, id), "passed");
  assert.match(r.stdout, new RegExp(`Proposal ${id} waits`, "u"));
  assert.match(r.stdout, new RegExp(`/ad:proposal keep ${id}`, "u"));
  assert.equal(readFileSync(s.file, "utf-8"), s.bytes);
  assert.match(proposalText(s.home, id), /The second version\./u);
});

// Catches: absorb_into writing into a learned skill with no approval while the loop is on.
test("with the skill loop on, an addition from learn save waits as a proposal", () => {
  const s = setup();
  const r = save(s, ADDITION);
  assert.equal(r.status, 0, r.stderr);
  const id = onlyId(s.home);
  assert.match(proposalText(s.home, id), /Also in fixtures\./u);
  assert.equal(readFileSync(s.file, "utf-8"), s.bytes);
});

// Catches: the loop holding back a new skill, against decision C.
test("with the skill loop on, a new skill from learn save is saved at once", () => {
  const s = setup();
  const r = save(
    s,
    JSON.stringify({
      ...PATTERN,
      name: "other-thing",
      title: "Another thing",
      description:
        "Use when a lock file conflicts after a merge. Regenerate it from the manifest.",
    })
  );
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Saved \(new\): learned-other-thing/u);
  assert.deepEqual(proposalFiles(s.home), []);
  assert.match(
    readFileSync(skillFile(s.home, "learned-other-thing"), "utf-8"),
    /Another thing/u
  );
});

// Catches: a proposal with nothing behind it, or a skill written when the proposal can't be made.
test("with the skill loop on and no ledger line of the session, a new version is refused and nothing is written", () => {
  const s = setup(false);
  const r = save(s, NEWER);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no evidence/u);
  assert.deepEqual(proposalFiles(s.home), []);
  assert.equal(readFileSync(s.file, "utf-8"), s.bytes);
});

// Catches: a change to today's behaviour for a person who has not turned the loop on.
for (const [why, extra] of [
  ["the profile observe", { ...ON, AGENTICDADDY_PROFILE: "observe" }],
  ["loops not naming skill", { AGENTICDADDY_PROFILE: "standard" }],
] as const) {
  test(`with ${why}, learn save replaces the skill as before`, () => {
    const s = setup();
    const r = save(s, NEWER, extra);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Saved \(updated\): learned-date-in-utc/u);
    assert.deepEqual(proposalFiles(s.home), []);
    assert.match(readFileSync(s.file, "utf-8"), /The second version\./u);
  });
}
