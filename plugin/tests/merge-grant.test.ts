// Tests for the merge grant (design 7.1, decision 9): which typed command sets it, who cannot set it,
// and what ends it. Each event goes through the dispatcher with a temporary HOME, as Claude Code
// sends it. Using the grant up is guard's part, tested in guard-merge.test.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  PLUGIN,
  SESSION,
  ad,
  body,
  dispatch,
  fixture,
  gitRepo,
  must,
  readState,
  task,
  tmp,
  writeState,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";

const repo = gitRepo();
const [FIRST, SECOND] = ["turn-1", "turn-2"];
const WORKER = { ORCA_TERMINAL_HANDLE: "structworker_7" };
const HEADLESS = { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" };
const AUTOMATION =
  "You are running as an unattended Orca automation. /ad:task --merge ship it";
const MAIL = "──── From: WORKER-1 (worker_done) ────\nDone.";
const BRIEF =
  "You are working inside Orca, a multi-agent IDE. You are a dispatched worker.\n/ad:task --merge ship it";
const TRANSCRIPT = path.join(
  PLUGIN,
  "tests",
  "fixtures",
  "transcript",
  "session.jsonl"
);

const send = (
  event: string | readonly string[],
  home: string,
  input: Record<string, unknown>,
  extra: Vars = {}
): void => {
  const r = dispatch(
    event,
    { session_id: SESSION, cwd: repo, ...input },
    home,
    extra
  );
  assert.deepEqual([r.status, r.stderr], [0, ""]);
};

const start = (home: string, extra: Vars = {}): void =>
  send(
    "SessionStart",
    home,
    { ...fixture("SessionStart/startup.json"), session_id: SESSION },
    extra
  );

const message = (
  home: string,
  turn: string,
  prompt: string,
  extra: Vars = {}
): void =>
  send(
    "UserPromptSubmit",
    home,
    { hook_event_name: "UserPromptSubmit", prompt, prompt_id: turn },
    extra
  );

// The event Claude Code sends only for a typed command. `prompt` is what the prompt event carries.
const expand = (
  home: string,
  turn: string,
  name: string,
  args: string,
  {
    extra = {},
    prompt = `/${name} ${args}`,
  }: { extra?: Vars; prompt?: string } = {}
): void =>
  send(
    "UserPromptExpansion",
    home,
    {
      ...fixture("verb/user-prompt-expansion.json"),
      session_id: SESSION,
      cwd: repo,
      command_name: name,
      command_args: args,
      prompt,
      prompt_id: turn,
    },
    extra
  );

// A person types the command: the prompt event, then the expansion, as Claude Code 2.1.347 sends them.
const typed = (
  home: string,
  turn: string,
  name: string,
  args: string,
  extra: Vars = {}
): void => {
  message(home, turn, `/${name} ${args}`, extra);
  expand(home, turn, name, args, { extra });
};

const bash = (home: string, turn: string, command = "ls"): void =>
  send("PreToolUse", home, {
    ...fixture("PreToolUse/bash.json"),
    session_id: SESSION,
    cwd: repo,
    prompt_id: turn,
    tool_input: { command },
  });

const session = (extra: Vars = {}): string => {
  const home = tmp();
  start(home, extra);
  return home;
};

const grantOf = (home: string) => readState(home).mergeGrant;

const switched = (turn = FIRST): string => {
  const home = session();
  typed(home, turn, "ad:task", "--merge ship the fix");
  assert.notEqual(grantOf(home), null, "the switch was typed");
  return home;
};

// --- what sets it ---

test("a typed /ad:task --merge in a session a person is in sets the grant of that turn", () => {
  const home = session();
  typed(home, FIRST, "ad:task", "--merge ship the fix");
  const grant = must(grantOf(home), "the merge grant");
  assert.equal(grant.turn, FIRST);
  assert.ok(Date.parse(grant.at) > Date.now() - 60_000, grant.at);
  assert.notEqual(
    readState(home).taskGrant,
    null,
    "it is still a typed /ad:task"
  );
});

test("a typed /ad:implement --merge sets the grant and still approves the waiting plan", () => {
  const home = session();
  const r = ad(["plan", "new", "--size", "standard"], {
    home,
    cwd: repo,
    input: body([task(1)]),
  });
  assert.equal(r.status, 0, r.stderr);
  const file = must(
    r.stdout.match(/^Plan written: (?<file>.+)$/mu)?.groups?.file,
    "the plan's path"
  );
  assert.match(readFileSync(file, "utf-8"), /^status: draft$/mu);
  typed(home, FIRST, "ad:implement", "--merge");
  assert.notEqual(grantOf(home), null);
  assert.match(readFileSync(file, "utf-8"), /^status: approved$/mu);
});

test("the switch counts only as the first word after /ad:task or /ad:implement", () => {
  for (const [name, args] of [
    ["ad:task", "fix the --merge option of the CLI"],
    ["ad:task", "--merged ship it"],
    ["ad:task", "-merge ship it"],
    ["ad:task", "ship it --merge"],
    ["ad:implement", "the plan, --merge"],
    ["ad:plan", "--merge ship it"],
    ["ad:pr", "--merge 12"],
    ["sc:task", "--merge ship it"],
  ] as const) {
    const home = session();
    typed(home, FIRST, name, args);
    assert.equal(grantOf(home), null, `/${name} ${args}`);
  }
});

test("/ad:implement with a job after the switch leaves the waiting plan alone", () => {
  const home = session();
  const r = ad(["plan", "new", "--size", "standard"], {
    home,
    cwd: repo,
    input: body([task(1)]),
  });
  const file = must(
    r.stdout.match(/^Plan written: (?<file>.+)$/mu)?.groups?.file,
    "the plan's path"
  );
  typed(home, FIRST, "ad:implement", "--merge another job");
  assert.match(readFileSync(file, "utf-8"), /^status: draft$/mu);
  assert.notEqual(grantOf(home), null);
});

// --- who cannot set it ---

test("an Orca worker cannot set the grant, whatever its brief says", () => {
  const home = session(WORKER);
  message(home, FIRST, BRIEF, WORKER);
  expand(home, FIRST, "ad:task", "--merge ship it", { extra: WORKER });
  assert.equal(grantOf(home), null);
});

test("a headless run cannot set the grant", () => {
  const home = session(HEADLESS);
  typed(home, FIRST, "ad:task", "--merge ship it", HEADLESS);
  assert.equal(grantOf(home), null);
});

test("a skill the model starts sets no grant: only the typed command's event can", () => {
  const home = session();
  message(home, FIRST, "Ship the fix, and merge it when it is ready.");
  send("PreToolUse", home, {
    hook_event_name: "PreToolUse",
    prompt_id: FIRST,
    tool_name: "Skill",
    tool_input: { skill: "ad:task", args: "--merge ship it" },
  });
  message(home, FIRST, "/ad:task --merge ship it");
  assert.equal(grantOf(home), null);
});

test("the prompt of an automation sets no grant, in either order of the two events", () => {
  const submitFirst = session();
  message(submitFirst, FIRST, AUTOMATION);
  expand(submitFirst, FIRST, "ad:task", "--merge ship it");
  assert.equal(grantOf(submitFirst), null, "prompt event first");

  const expansionFirst = session();
  expand(expansionFirst, FIRST, "ad:task", "--merge ship it");
  assert.notEqual(
    grantOf(expansionFirst),
    null,
    "set before the prompt is read"
  );
  message(expansionFirst, FIRST, AUTOMATION);
  assert.equal(grantOf(expansionFirst), null, "prompt event second");
});

test("a prompt with the mark of another agent sets no grant", () => {
  const home = session();
  expand(home, FIRST, "ad:task", "--merge ship it", {
    prompt: `${MAIL}\n/ad:task --merge ship it`,
  });
  assert.equal(grantOf(home), null);
});

test("a worker's brief in the same turn takes the grant away", () => {
  const home = session();
  expand(home, FIRST, "ad:task", "--merge ship it");
  message(home, FIRST, BRIEF);
  assert.equal(grantOf(home), null);
});

// --- what ends it ---

test("the end of the turn ends the grant", () => {
  const home = switched();
  send(["Stop", "save"], home, {
    ...fixture("Stop/stop.json"),
    session_id: SESSION,
    cwd: repo,
    transcript_path: TRANSCRIPT,
    prompt_id: FIRST,
  });
  assert.equal(grantOf(home), null);
});

test("the first event of another turn ends the grant: a message, or a command after an interrupt", () => {
  const byMessage = switched();
  message(byMessage, SECOND, "go on");
  assert.equal(grantOf(byMessage), null, "a typed message");

  const byCommand = switched();
  bash(byCommand, SECOND);
  assert.equal(grantOf(byCommand), null, "a Bash call of the next turn");
});

test("what arrives during the turn ends nothing: a command, mail from an agent, a message", () => {
  const home = switched();
  bash(home, FIRST, "npm test");
  message(home, FIRST, MAIL);
  message(home, FIRST, "and add a line to the README");
  assert.notEqual(grantOf(home), null);
});

test("any other typed /ad: command ends the grant", () => {
  for (const [name, args] of [
    ["ad:verify", ""],
    ["ad:pr", "12"],
    ["ad:task", "another job"],
  ] as const) {
    const home = switched();
    typed(home, FIRST, name, args);
    assert.equal(grantOf(home), null, `/${name} ${args}`);
  }
});

test("a grant in a state file that cannot be read is no grant, and the next switch is set again", () => {
  const home = session();
  writeState(home, { mergeGrant: { at: "not a time", turn: 7 } });
  // Any write goes through the state's reader: what it can't read comes back as the default.
  typed(home, FIRST, "ad:verify", "");
  assert.equal(grantOf(home), null);
  typed(home, FIRST, "ad:task", "--merge ship it");
  assert.equal(must(grantOf(home), "the new grant").turn, FIRST);
});
