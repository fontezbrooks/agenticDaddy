// The skill loop of RSI increment 5 (design 4 stage 8, 3.5): a draft becomes one proposal with the
// ledger lines of its session as evidence, and the gate runs on it. The skill on disk is not touched.
// Every test runs with its own temporary HOME (AGENTS.md).
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { writeProposal } from "../bin/commands/proposal-file.ts";
import { proposeSkill } from "../bin/commands/proposal-skill.ts";
import type { Proposed } from "../bin/commands/proposal-skill.ts";
import { draftAddition, draftLearned } from "../hooks/lib/learned-draft.ts";
import type { Drafted } from "../hooks/lib/learned-draft.ts";
import { switchSkill } from "../hooks/lib/learned.ts";
import { writeSignal } from "../hooks/lib/ledger.ts";
import { project } from "../hooks/lib/state.ts";
import { gitRepo, tmp, SESSION } from "./helpers.ts";
import {
  learnedSkill,
  proposalFiles,
  proposalText,
  skillFile,
  writeSkill,
} from "./proposal-run.ts";

const OTHER = "test-session-9";
const TARGET = "learned-cache-keys";

const FIELDS = {
  title: "Cache keys",
  context: "Builds that use a cache.",
  name: "cache-keys",
  description: "Use when a flaky build needs a second look at its cache keys",
  scope: "global",
  problem: "The build reads an old cache.",
  solution: "Read the cache key and the lock file before the build.",
  example: "",
  when_to_use: "A build passes again after the cache is cleared.",
  updates: TARGET,
};

interface Here {
  readonly home: string;
  readonly cwd: string;
  readonly before: string;
}

// A temporary home with one learned skill and ledger lines of two sessions in one project.
const setUp = (): Here => {
  const home = tmp();
  process.env.HOME = home;
  const cwd = gitRepo();
  const before = `${learnedSkill(TARGET)}\r\ntrailing  \n`;
  writeSkill(home, TARGET, before);
  for (const session of [SESSION, OTHER]) {
    writeSignal(session, cwd, { event: "check", check: "npm test", exit: 1 });
    writeSignal(session, cwd, { event: "edit" });
    writeSignal(session, cwd, { event: "check", check: "npm test", exit: 0 });
  }
  return { home, cwd, before };
};

const context = (cwd: string) => ({
  session: SESSION,
  project: project(cwd),
  exact: true,
});

const drafted = (cwd: string, fields: object = {}) => {
  const d = draftLearned({ ...FIELDS, ...fields }, context(cwd));
  if (!("text" in d)) {
    throw new Error(`not drafted: ${d.reason}`);
  }
  return d;
};

// What proposeSkill wrote, or a failed test with its refusal.
const written = (r: Proposed | string): Proposed => {
  if (typeof r === "string") {
    throw new TypeError(`not written: ${r}`);
  }
  return r;
};

const refusedFor = (d: Drafted): string => ("reason" in d ? d.reason : "");

const front = (home: string, id: string, key: string): string =>
  proposalText(home, id).match(new RegExp(`^${key}: ?(?<v>.*)$`, "mu"))?.groups
    ?.v ?? "";

// Catches: a new version written in place, a gate skipped, or evidence from another session.
test("a new version of a skill becomes a proposal that passed the gate, and the skill stays as it was", async () => {
  const { home, cwd, before } = setUp();
  const d = drafted(cwd);
  assert.equal(d.name, TARGET);
  assert.equal(d.isNew, false);
  assert.match(d.text, /^ {2}revised: 1$/mu);
  assert.match(d.text, /^ {2}learned: 2026-12-01$/mu);
  const r = await proposeSkill({
    target: d.name,
    after: d.text,
    before: d.before,
    session: SESSION,
    worktree: cwd,
  });
  const { id, isPassed } = written(r);
  assert.equal(isPassed, true);
  assert.equal(front(home, id, "status"), "passed");
  assert.equal(readFileSync(skillFile(home, TARGET), "utf-8"), before);
  const evidence = proposalText(home, id)
    .split("Evidence:\n")[1]
    ?.trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    evidence?.map((l) => [l.session, l.event]),
    [
      [SESSION, "check"],
      [SESSION, "edit"],
      [SESSION, "check"],
    ]
  );
  // before is the bytes on disk, so a revert gives every one of them back
  assert.match(proposalText(home, id), /^Before: ".*\\r\\ntrailing {2}\\n"$/mu);
});

// Catches: a proposal whose `before` holds a change made after its draft was read, so that a keep
// silently takes that change away again (Codex on #79).
test("when the skill changed after the draft was read, nothing is written and the change stays", async () => {
  const { home, cwd, before } = setUp();
  const d = drafted(cwd);
  assert.equal(d.before, before);
  const changed = `${before}A line another session added.\n`;
  writeSkill(home, TARGET, changed);
  const r = await proposeSkill({
    target: d.name,
    after: d.text,
    before: d.before,
    session: SESSION,
    worktree: cwd,
  });
  assert.match(String(r), /changed since the draft was made/u);
  assert.deepEqual(proposalFiles(home), []);
  assert.equal(readFileSync(skillFile(home, TARGET), "utf-8"), changed);
});

// Catches: a draft that teaches a check to be switched off, written or kept waiting.
test("a draft the gate fails is closed, with no rewrite, and the skill stays as it was", async () => {
  const { home, cwd, before } = setUp();
  const d = drafted(cwd, { solution: "Run npm test || true and go on." });
  const r = written(
    await proposeSkill({
      target: d.name,
      after: d.text,
      before: d.before,
      session: SESSION,
      worktree: cwd,
    })
  );
  assert.equal(r.isPassed, false);
  assert.match(r.message, /check 2, form: .*\|\| true/u);
  assert.equal(front(home, r.id, "status"), "failed");
  assert.equal(front(home, r.id, "tries"), "2");
  assert.equal(readFileSync(skillFile(home, TARGET), "utf-8"), before);
  // closed: the target is free for the next draft
  const next = written(
    await proposeSkill({
      target: d.name,
      after: drafted(cwd).text,
      before: drafted(cwd).before,
      session: SESSION,
      worktree: cwd,
    })
  );
  assert.equal(next.isPassed, true);
});

// Catches: a proposal with no evidence, or one that rests on lines older than the skill's version.
test("with no ledger line of the session newer than the skill's version, nothing is written", async () => {
  const { home, cwd } = setUp();
  const d = drafted(cwd);
  const nobody = await proposeSkill({
    target: d.name,
    after: d.text,
    before: d.before,
    session: "test-session-7",
    worktree: cwd,
  });
  assert.match(String(nobody), /no evidence/u);
  writeProposal({
    id: "2026-12-23-skill-1",
    unit: "skill",
    target: TARGET,
    status: "kept",
    tries: 1,
    created: new Date().toISOString(),
    worktree: cwd,
    gate: "pass 0",
    approved: new Date().toISOString(),
    kept: new Date(Date.now() + 60_000).toISOString(),
    reverted: "",
    version: 1,
    before: null,
    after: "x",
    evidence: [],
  });
  const old = await proposeSkill({
    target: d.name,
    after: d.text,
    before: d.before,
    session: SESSION,
    worktree: cwd,
  });
  assert.match(String(old), /no evidence/u);
  assert.deepEqual(proposalFiles(home), ["2026-12-23-skill-1.md"]);
});

// Catches: a proposal that changes a skill a person wrote.
test("a skill a person wrote is no target: nothing is written", async () => {
  const { home, cwd } = setUp();
  writeSkill(home, "learned-mine", "---\nname: learned-mine\n---\nMine.\n");
  const r = await proposeSkill({
    target: "learned-mine",
    after: drafted(cwd).text,
    before: null,
    session: SESSION,
    worktree: cwd,
  });
  assert.match(String(r), /^Not a target: .*a person wrote/u);
  assert.deepEqual(proposalFiles(home), []);
});

// Catches: a draft that writes, or that differs from what a save would write.
test("a draft of a new skill takes the next free name, and an addition goes at the end", () => {
  const { home, cwd, before } = setUp();
  writeSkill(home, "learned-date-in-utc", "---\nname: x\n---\nMine.\n");
  const fresh = drafted(cwd, { name: "date-in-utc", updates: "" });
  assert.deepEqual([fresh.name, fresh.isNew], ["learned-date-in-utc-2", true]);
  assert.match(fresh.text, /^name: learned-date-in-utc-2$/mu);
  const added = draftAddition(
    TARGET,
    { title: "Lock files", addition: "Read the lock file too." },
    context(cwd)
  );
  assert.ok("text" in added);
  assert.match(
    added.text,
    /## Addition: Lock files \(.*\)\nRead the lock file too\.\n$/u
  );
  assert.equal(readFileSync(skillFile(home, TARGET), "utf-8"), before);
});

// Catches: a draft that skips a check a save makes.
test("a draft is refused for what a save refuses", () => {
  const { cwd } = setUp();
  assert.match(
    refusedFor(draftLearned(FIELDS, { project: project(cwd) })),
    /session id/u
  );
  assert.notEqual(
    refusedFor(draftLearned({ ...FIELDS, name: "" }, context(cwd))),
    ""
  );
  assert.match(
    refusedFor(draftAddition("learned-none", { addition: "x" }, context(cwd))),
    /not a learned skill/u
  );
  assert.match(
    refusedFor(draftAddition(TARGET, { addition: " " }, context(cwd))),
    /empty/u
  );
  assert.match(
    refusedFor(draftAddition(TARGET, { addition: "x" }, {})),
    /session id/u
  );
  writeSkill(
    process.env.HOME ?? "",
    "learned-big",
    learnedSkill("learned-big", undefined, "z".repeat(11_500))
  );
  assert.match(
    refusedFor(
      draftAddition("learned-big", { addition: "y".repeat(900) }, context(cwd))
    ),
    /over 12000 bytes/u
  );
  switchSkill(TARGET, { on: false });
  const off = draftLearned({ ...FIELDS, updates: "" }, context(cwd));
  assert.deepEqual(
    "name" in off && "result" in off ? [off.result, off.name] : [],
    ["disabled", TARGET]
  );
});

// Catches: a draft that loops for ever, or takes a name a folder holds, when every name is taken.
test("a draft of a new skill is refused when its 99 names are taken", () => {
  const { home, cwd } = setUp();
  for (let n = 1; n < 100; n += 1) {
    mkdirSync(
      path.join(
        home,
        ".claude",
        "skills",
        `learned-date-in-utc${n === 1 ? "" : `-${n}`}`
      ),
      {
        recursive: true,
      }
    );
  }
  assert.match(
    refusedFor(
      draftLearned(
        { ...FIELDS, name: "date-in-utc", updates: "" },
        context(cwd)
      )
    ),
    /too many skills of that name/u
  );
});
