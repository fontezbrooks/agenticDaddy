// RSI increment 1: the proposal file and its targets read in this process, for what the command
// line can't reach: broken files, ids that are not ids, and targets that can't be read.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  allProposals,
  fileOf,
  format,
  parse,
  readProposal,
} from "../bin/commands/proposal-file.ts";
import type { Proposal } from "../bin/commands/proposal-file.ts";
import { readTarget, writeTarget } from "../bin/commands/proposal-target.ts";
import { tmp, write } from "./helpers.ts";
import {
  LINE,
  draft,
  place,
  proposal,
  proposalFiles,
  proposalsDir,
  staged,
} from "./proposal-run.ts";

const GOOD: Proposal = {
  id: "2026-12-22-skill-1",
  unit: "skill",
  target: "learned-cache-keys",
  status: "proposed",
  tries: 1,
  created: "2026-12-22T00:00:00.000Z",
  worktree: "/tmp/x",
  gate: "none",
  approved: "",
  kept: "",
  reverted: "",
  version: 0,
  before: null,
  after: "a\r\nb\u2028c",
  evidence: [LINE],
};

// Catches: a file that is not one format() wrote read as a proposal.
test("parse reads back what format writes, and refuses a file that is not one", () => {
  assert.deepEqual(parse(format(GOOD)), GOOD);
  const text = format(GOOD);
  for (const broken of [
    "",
    "no front matter",
    "---\nid: x\n",
    text.replace("unit: skill", "unit: code"),
    text.replace("status: proposed", "status: maybe"),
    text.replace("tries: 1", "tries: x"),
    text.replace("Before: null", "Before: 3"),
    text.replace(/^After: .*$/mu, "After: {not json"),
    text.replace(/^After: .*$/mu, ""),
    text.replace("Evidence:", "Proof:"),
    text.replace("id: 2026-12-22-skill-1", "id: ../x"),
  ]) {
    assert.equal(parse(broken), null, broken.slice(0, 60));
  }
});

// Catches: an id that names a path outside the proposals folder.
test("fileOf refuses an id that is not one, and readProposal finds nothing for it", () => {
  const env = { HOME: tmp() };
  for (const id of ["../x", "2026-12-22-skill-0", "2026-12-22-code-1", "x"]) {
    assert.throws(() => fileOf(id, env), /invalid proposal id/u);
    assert.equal(readProposal(id, env), null);
  }
});

// Catches: a file copied under another name read as the proposal that name says.
test("a proposal file whose id is not its name is skipped, and so is a broken one", () => {
  const at = place();
  const id = staged(at);
  const dir = proposalsDir(at.home);
  copyFileSync(
    path.join(dir, `${id}.md`),
    path.join(dir, "2026-12-22-skill-9.md")
  );
  write(path.join(dir, "2026-12-22-skill-8.md"), "broken\n");
  write(path.join(dir, "notes.txt"), "not a proposal\n");
  const env = { HOME: at.home };
  assert.deepEqual(
    allProposals(env).map((p) => p.id),
    [id]
  );
  assert.equal(proposalFiles(at.home).length, 4);
  assert.match(proposal(["list"], at).stdout, new RegExp(`^- ${id} `, "mu"));
});

// Catches: a target read or written by a name check 1 refuses.
test("readTarget and writeTarget refuse a target the unit may not name", async () => {
  const env = { HOME: tmp() };
  const bad = { unit: "skill", target: "../x", worktree: "/tmp" } as const;
  await assert.rejects(readTarget(bad, env), /may only change/u);
  await assert.rejects(writeTarget(bad, "x", env), /may only change/u);
});

// Catches: a target that can't be read taken for one that does not exist.
test("readTarget throws when the target can't be read, and is null when it is not there", async () => {
  const home = tmp();
  const env = { HOME: home };
  const lens = { unit: "lens", target: "risk", worktree: home } as const;
  assert.equal(await readTarget(lens, env), null);
  mkdirSync(
    path.join(home, ".claude", "agenticdaddy", "panel", "risk", "lessons.md"),
    { recursive: true }
  );
  await assert.rejects(readTarget(lens, env), /EISDIR/u);
});

// Catches: a revert of a creation failing when the target is gone already, or removing a folder that holds more.
test("writeTarget with null removes the file, and the folder only when it is empty", async () => {
  const home = tmp();
  const env = { HOME: home };
  const lens = { unit: "lens", target: "risk", worktree: home } as const;
  await writeTarget(lens, null, env);
  await writeTarget(lens, "- a lesson\n", env);
  const folder = path.join(home, ".claude", "agenticdaddy", "panel", "risk");
  write(path.join(folder, "findings.jsonl"), "{}\n");
  await writeTarget(lens, null, env);
  assert.equal(existsSync(path.join(folder, "lessons.md")), false);
  assert.equal(
    readFileSync(path.join(folder, "findings.jsonl"), "utf-8"),
    "{}\n"
  );
});

// Catches: a proposal with endless evidence, a stray word taken for an id, or the plugin option ignored.
test("new refuses too much evidence, list and new take no words, and the plugin option names the loops", () => {
  const at = place();
  const many = Array.from({ length: 201 }, () => LINE);
  assert.equal(proposal(["new"], at, draft({ evidence: many })).status, 1);
  assert.equal(
    proposal(["new"], at, draft({ evidence: ["x".repeat(2001)] })).status,
    1
  );
  assert.equal(proposal(["new", "x"], at, draft()).status, 2);
  assert.equal(proposal(["list", "x"], at).status, 2);
  assert.deepEqual(proposalFiles(at.home), []);
  const option = proposal(["new"], at, draft(), {
    AGENTICDADDY_LOOPS: undefined,
    CLAUDE_PLUGIN_OPTION_LOOPS: "skill",
  });
  assert.equal(option.status, 0, option.stderr);
});
