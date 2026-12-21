// Tests for how long the approval of a typed /ad:task lives: as long as the turn it was typed in.
// An interrupted turn sends no Stop event, so nothing else ends it. Claude Code gives every turn its
// own prompt_id. Each test sends the events in the order Claude Code 2.1.347 sent them, measured in
// its terminal and through stream-json, and then writes a real plan: what counts is how that comes out.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  ad,
  body,
  task,
  dispatch,
  fixture,
  gitRepo,
  must,
  tmp,
  readState,
  SESSION,
} from "./helpers.ts";

const repo = gitRepo();
const [FIRST, SECOND, THIRD] = ["turn-1", "turn-2", "turn-3"];
const NOTICE =
  "<task-notification>\n<task-id>a1</task-id>\n</task-notification>";
const MAIL = "──── From: WORKER-1 (worker_done) ────\nDone.";
const EVENT =
  "[Orca event: GitHub · pull request opened · 2026-12-15T10:00:00.000Z]\nReview it.";

// `turn` is the prompt_id. Null leaves it out, as an older Claude Code does.
type Turn = string | null;
const send = (
  event: string,
  home: string,
  turn: Turn | undefined,
  more: Record<string, unknown>
) => {
  const r = dispatch(
    event,
    {
      session_id: SESSION,
      hook_event_name: event,
      ...more,
      cwd: repo,
      prompt_id: turn ?? undefined,
    },
    home
  );
  assert.deepEqual([r.status, r.stderr], [0, ""]);
  return r.stdout;
};
const start = (
  home: string,
  source = "startup",
  turn?: Turn,
  session_id = SESSION
) =>
  send("SessionStart", home, turn, {
    ...fixture("SessionStart/startup.json"),
    session_id,
    source,
  });
const message = (
  home: string,
  turn: Turn,
  prompt: string,
  more: Record<string, unknown> = {}
) => send("UserPromptSubmit", home, turn, { prompt, ...more });
const expand = (home: string, turn: Turn, name: string, args: string) =>
  send("UserPromptExpansion", home, turn, {
    ...fixture("verb/user-prompt-expansion.json"),
    session_id: SESSION,
    command_name: name,
    command_args: args,
    prompt: `/${name} ${args}`,
  });
const typed = (home: string, turn: Turn, name: string, args = "a job") => {
  message(home, turn, `/${name} ${args}`);
  expand(home, turn, name, args);
};
const bash = (
  home: string,
  turn: Turn,
  command = "ls",
  more: Record<string, unknown> = {}
) =>
  send("PreToolUse", home, turn, {
    ...fixture("PreToolUse/bash.json"),
    session_id: SESSION,
    tool_input: { command },
    ...more,
  });

// Claude writes a standard plan in this turn: the event before the command, then the command.
// Returns who approved it, or "draft".
const plan = (home: string, turn: Turn, session_id = SESSION) => {
  bash(home, turn, "ad.ts plan new --size standard", { session_id });
  const r = ad(["plan", "new", "--size", "standard"], {
    home,
    cwd: repo,
    input: body([task(1)]),
    extra: { CLAUDE_CODE_SESSION_ID: session_id },
  });
  assert.equal(r.status, 0, r.stderr);
  const [, status, approved] = readFileSync(
    must(
      r.stdout.match(/^Plan written: (?<file>.+)$/mu)?.[1],
      "the plan's path"
    ),
    "utf-8"
  ).split("\n");
  return status === "status: draft"
    ? "draft"
    : must(approved?.match(/by: (?<who>\w+)$/u)?.[1], "who approved");
};
const running = (turn: Turn = FIRST) => {
  const home = tmp();
  start(home);
  typed(home, turn, "ad:task");
  return home;
};

// --- interrupted: the next turn has a prompt_id of its own, and no Stop event came before it ---

test("after an interrupted /ad:task, the next typed message removes the approval", () => {
  for (const text of [
    "What does a.ts say?",
    "go on",
    "/sc:implement the other thing",
  ]) {
    const home = running();
    message(home, SECOND, text);
    assert.equal(readState(home).taskGrant, null, text);
    assert.equal(plan(home, SECOND), "draft", text);
  }
});

test("/ad:task typed again after an interrupted one approves one plan, and no second", () => {
  const home = running();
  typed(home, SECOND, "ad:task", "another job");
  assert.equal(plan(home, SECOND), "task");
  assert.equal(plan(home, SECOND), "draft");
});

test("another /ad: command after an interrupted /ad:task removes the approval", () => {
  const home = running();
  typed(home, SECOND, "ad:plan");
  assert.equal(plan(home, SECOND), "draft");
});

// Measured: a message typed while the turn runs, and then Escape. Claude Code starts the next turn
// with that message and sends no UserPromptSubmit for it. The first event with the new id is a tool call.
// Catches: a check on prompts alone.
test("a message sent before Escape starts the next turn unseen, and its first command removes the approval", () => {
  const home = running();
  message(home, FIRST, "What does a.ts say?");
  bash(home, SECOND);
  assert.equal(readState(home).taskGrant, null);
  assert.equal(plan(home, SECOND), "draft");
});

// Catches: a background task that wakes Claude after Escape, and a plan nobody is waiting for.
test("a turn nobody typed after an interrupted /ad:task has no approval either", () => {
  for (const text of [NOTICE, MAIL]) {
    const home = running();
    message(home, SECOND, text);
    assert.equal(plan(home, SECOND), "draft", text);
  }
});

test("the same session resumed after an interrupted /ad:task: the first typed message removes the approval", () => {
  const home = running();
  start(home, "resume");
  message(home, THIRD, "Where were we?");
  assert.equal(plan(home, THIRD), "draft");
});

// --- not interrupted: the same prompt_id until the turn ends ---

// An answer to the question tool is a tool result: it sends no prompt event.
test("a question that the running /ad:task asks and gets answered keeps the approval", () => {
  const home = running();
  bash(home, FIRST);
  const answered = dispatch(
    ["PostToolUse", "enhance"],
    {
      session_id: SESSION,
      cwd: repo,
      prompt_id: FIRST,
      hook_event_name: "PostToolUse",
      tool_name: "AskUserQuestion",
      tool_input: { questions: [] },
      tool_response: { answers: { "Which one?": "One" } },
    },
    home
  );
  assert.equal(answered.status, 0);
  assert.equal(plan(home, FIRST), "task");
});

test("a message that arrives while the /ad:task runs keeps the approval, whoever sent it", () => {
  for (const text of ["also keep the old name", NOTICE, MAIL]) {
    const home = running();
    message(home, FIRST, text);
    assert.equal(plan(home, FIRST), "task", text);
  }
});

// The person started this turn, so the event does not make it unattended (who.test.ts).
test("an Orca event that arrives while the /ad:task runs keeps the approval, for one plan", () => {
  const home = running();
  message(home, FIRST, EVENT);
  assert.equal(plan(home, FIRST), "task");
  assert.equal(plan(home, FIRST), "draft");
});

test("a compaction in the middle of the /ad:task keeps the approval", () => {
  const home = running();
  bash(home, FIRST);
  start(home, "compact", FIRST);
  assert.equal(plan(home, FIRST), "task");
});

// A sub-agent's calls carry the id of the turn that is running.
test("a command of a sub-agent in the same turn keeps the approval", () => {
  const home = running();
  bash(home, FIRST, "ls", { agent_id: "a1", agent_type: "general-purpose" });
  assert.equal(plan(home, FIRST), "task");
});

// Catches: the prompt event and the command event read in one fixed order.
test("the approval is set whichever of its two events comes first", () => {
  const home = tmp();
  start(home);
  expand(home, FIRST, "ad:task", "a job");
  message(home, FIRST, "/ad:task a job");
  assert.equal(plan(home, FIRST), "task");
});

test("a new session has no approval from the session before", () => {
  const home = running();
  start(home, "startup", null, "test-session-2");
  assert.equal(plan(home, SECOND, "test-session-2"), "draft");
});

// --- no prompt_id: an interrupted turn and a running one look the same, so a typed message ends it ---

test("without a prompt_id a typed message removes the approval", () => {
  const home = running(null);
  message(home, null, "What does a.ts say?");
  assert.equal(plan(home, null), "draft");
});

test("without a prompt_id the command itself, and what nobody typed, keep the approval", () => {
  const home = running(null);
  for (const text of ["/ad:task a job", NOTICE, MAIL, "/compact"]) {
    message(home, null, text);
  }
  message(home, null, "Check again.", { source: "schedule_wakeup" });
  assert.equal(plan(home, null), "task");
});

// Catches: a session that was open while the plugin was updated.
test("an approval stored without its turn ends with the next typed message", () => {
  const home = running(null);
  message(home, SECOND, "What does a.ts say?");
  assert.equal(plan(home, SECOND), "draft");
});

// --- the rule shares the event with guard ---

test("guard still denies a command, with an old approval or without", () => {
  for (const home of [running(), tmp()]) {
    assert.match(
      bash(home, SECOND, "git push --force origin main"),
      /"permissionDecision":"deny"/u
    );
  }
});

test("with no approval to remove, a command writes no state", () => {
  const home = tmp();
  bash(home, FIRST);
  assert.equal(readState(home), null);
});
