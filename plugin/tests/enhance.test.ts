import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, cpSync, rmSync } from "node:fs";
import nodePath from "node:path";
// Tests for the enhance rule (UserPromptSubmit, SessionStart), through the dispatcher: what a
// person types gets the enhancer's instructions beside it, once a session, and nothing else does.
import test from "node:test";

import { saveLearned } from "../hooks/lib/learned.ts";
import { typedByPerson } from "../hooks/lib/prompt.ts";
import {
  PLUGIN,
  SESSION,
  tmp,
  dispatch,
  env,
  folderOf,
  readState,
  writeState,
  fixture,
  must,
} from "./helpers.ts";
import type { Run, Vars } from "./helpers.ts";

const CLAUDE = nodePath.join(PLUGIN, "enhancer", "claude.md");
const CHATGPT = nodePath.join(PLUGIN, "enhancer", "chatgpt.md");
const REQUEST = "Build me something that tracks my invoices.";
type Fields = Readonly<Record<string, unknown>>;

const input = (prompt: string, more: Fields = {}) => ({
  session_id: SESSION,
  cwd: "/",
  hook_event_name: "UserPromptSubmit",
  prompt,
  ...more,
});
const send = (
  home: string,
  prompt = REQUEST,
  { more, extra }: { more?: Fields; extra?: Vars } = {}
) => dispatch("UserPromptSubmit", input(prompt, more), home, extra);
const output = (r: Run) => {
  assert.deepEqual([r.status, r.stderr], [0, ""]);
  return r.stdout === "" ? null : JSON.parse(r.stdout);
};
// What the rule added for Claude: 'full', 'reminder' or null. The who rule's line is not from this rule.
const added = (r: Run) => {
  const text = output(r)?.hookSpecificOutput?.additionalContext;
  if (
    text === undefined ||
    text.startsWith("agenticDaddy: an automation started this turn")
  ) {
    return null;
  }
  return text.includes("\n") ? "full" : "reminder";
};
const start = (home: string, source: string, extra?: Vars) =>
  dispatch(
    "SessionStart",
    {
      ...fixture("SessionStart/startup.json"),
      session_id: SESSION,
      cwd: home,
      source,
    },
    home,
    extra
  );

// --- what is added ---

// Catches: instructions the person sees and Claude does not, or the credit paid for in every session.
test("the first typed prompt gets the whole Claude file without its comment, for Claude and not for the person", () => {
  const told = output(send(tmp()));
  assert.deepEqual(Object.keys(told), ["hookSpecificOutput"]);
  assert.equal(told.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  const text = told.hookSpecificOutput.additionalContext;
  const file = readFileSync(CLAUDE, "utf-8");
  assert.equal(text, file.slice(file.indexOf("-->") + 3).trim());
  assert.equal(/Lyra|Tyagi|<!--/u.test(text), false);
});

// Catches: the whole text paid for at every prompt of a long session.
test("later prompts get one line", () => {
  const home = tmp();
  assert.equal(added(send(home)), "full");
  const later = output(send(home, "Now make the export faster somehow."))
    .hookSpecificOutput.additionalContext;
  assert.equal(later.includes("\n"), false);
  assert.ok(later.length < 250, `${later.length} characters`);
});

// A compaction removes the text from the conversation. Catches: one line that points at text Claude no longer has.
test("after a compaction the whole text is sent again, and after a resume it is not", () => {
  const home = tmp();
  send(home);
  start(home, "resume");
  assert.equal(added(send(home)), "reminder");
  assert.match(
    start(home, "compact").stdout,
    /^agenticDaddy, after compaction\./u,
    "load still prints"
  );
  assert.equal(added(send(home)), "full");
  assert.equal(added(send(home)), "reminder");
});

// Claude Code cuts a longer string to a preview and a file path (hooks reference).
test("the text is far under the 10,000 characters a hook may add", () => {
  assert.ok(
    output(send(tmp())).hookSpecificOutput.additionalContext.length < 5000
  );
});

// --- from the enhanced prompt to the work ---

// Claude Code shows a person the last message of a turn whole. Text before a tool call comes back as
// a hidden thinking block. So Claude ends its message with the enhanced prompt, and the rule goes on.
const ENHANCED =
  "**Enhanced prompt**\n\n> **Goal:** a ledger.\n\nStarting on it now.";
const stop = (
  home: string,
  last: string | undefined,
  more: Fields = {},
  extra: Vars = {}
) =>
  output(
    dispatch(
      ["Stop", "enhance", "verify", "tell"],
      {
        ...fixture("Stop/stop.json"),
        session_id: SESSION,
        cwd: "/",
        last_assistant_message: last,
        ...more,
      },
      home,
      extra
    )
  );

// Catches: a person who has to type "go" after every enhanced prompt, and a turn that never ends.
test("a turn that ends with the enhanced prompt goes on to the work, once", () => {
  const home = tmp();
  send(home);
  const told = stop(home, ENHANCED);
  assert.deepEqual(Object.keys(told), ["hookSpecificOutput"]);
  assert.equal(told.hookSpecificOutput.hookEventName, "Stop");
  assert.match(told.hookSpecificOutput.additionalContext, /work/u);
  assert.equal(stop(home, ENHANCED, { stop_hook_active: true }), null);
  send(home, "Now make the export faster somehow.");
  assert.ok(stop(home, ENHANCED), "after the next prompt");
});

const answered = (home: string, extra: Vars = {}) =>
  output(
    dispatch(
      ["PostToolUse", "enhance"],
      {
        session_id: SESSION,
        cwd: "/",
        hook_event_name: "PostToolUse",
        tool_name: "AskUserQuestion",
        tool_input: {},
        tool_response: {},
      },
      home,
      extra
    )
  );

// Found live: once its questions were answered Claude went straight to the work, seven times out of seven.
test("an answered question says that the enhanced prompt comes next, until it was shown", () => {
  const home = tmp();
  assert.equal(answered(home), null, "no prompt was enhanced");
  send(home);
  const told = answered(home);
  assert.equal(
    told.decision,
    "block",
    "as added context Sonnet passed over it, five times out of five"
  );
  assert.match(told.reason, /enhanced prompt/u);
  assert.equal(told.reason.includes("\n"), false);
  stop(home, ENHANCED);
  assert.equal(answered(home), null, "a question in the work");
});

// Catches: an enhanced prompt in the middle of /ad:brainstorm, which has questions of its own.
test("an answered question after a slash command or a yes says nothing", () => {
  for (const prompt of ["/ad:brainstorm a shop", "yes"]) {
    const home = tmp();
    send(home);
    send(home, prompt);
    assert.equal(answered(home), null, prompt);
  }
});

test("every other end of a turn is left alone", () => {
  const home = tmp();
  send(home);
  for (const last of [
    "Done.",
    undefined,
    "**Enhanced prompt**\n> x\n\nStarting on it now.\n\nHere is the post: hello.",
    "Starting on it now.",
  ]) {
    assert.equal(stop(home, last), null, last);
  }
  send(home, "yes");
  assert.equal(
    stop(home, ENHANCED),
    null,
    "the last prompt was not for the enhancer"
  );
  assert.equal(stop(tmp(), ENHANCED), null, "no prompt was");
});

// stop_hook_active is true for the rest of a turn that the enhancer carried on. Catches: verify
// taking that for its own block, and letting every enhanced request end with unchecked edits.
test("verify still blocks once after the enhancer carried the turn on", () => {
  const home = tmp();
  send(home);
  stop(home, ENHANCED);
  writeState(home, {
    ...readState(home),
    changed: ["/x/a.ts"],
    unverified: true,
  });
  assert.equal(
    stop(home, "Done.", { stop_hook_active: true }).decision,
    "block"
  );
  assert.equal(stop(home, "Done.", { stop_hook_active: true }), null);
});

// Catches: a prompt typed while Claude works, or a finished background task, that makes verify or the enhanced prompt drop out.
test("what arrives while the turn goes on changes neither", () => {
  const home = tmp();
  send(home);
  send(
    home,
    "<task-notification>\n<task-id>1</task-id>\n</task-notification>",
    { more: { source: "system" } }
  );
  assert.ok(
    stop(home, ENHANCED),
    "the enhanced prompt still goes on to the work"
  );
  send(home, "also rename it");
  writeState(home, {
    ...readState(home),
    changed: ["/x/a.ts"],
    unverified: true,
  });
  assert.equal(
    stop(home, "Done.", { stop_hook_active: true }).decision,
    "block"
  );
});

test("the form in the Claude file ends the way the rule looks for", () => {
  const text = readFileSync(CLAUDE, "utf-8");
  assert.ok(
    text.includes("**Enhanced prompt**") && text.includes("Starting on it now.")
  );
});

// --- which prompts ---

test("a prompt typed in the Orca app is typed, whatever its source says", () => {
  const orca = {
    CLAUDE_CODE_ENTRYPOINT: "orca",
    ORCA_AGENT_SESSION_ID: "x",
    ORCA_TERMINAL_HANDLE: "term_1",
  };
  const noted = `[Orca: your other chats active in the last 48 h, newest first.]\n<<<\nchat:1 [x]\n>>>\n\n${REQUEST}\n[Orca: they attached 1 image.]`;
  for (const prompt of [REQUEST, noted]) {
    assert.equal(
      added(send(tmp(), prompt, { more: { source: "sdk" }, extra: orca })),
      "full",
      prompt.slice(0, 20)
    );
  }
  assert.equal(
    added(send(tmp(), REQUEST, { more: { source: "user" } })),
    "full"
  );
  assert.equal(added(send(tmp(), REQUEST)), "full", "no source");
});

test("a prompt typed in the desktop app or VS Code is typed", () => {
  for (const app of ["claude-desktop", "claude-desktop-3p", "claude-vscode"]) {
    assert.equal(
      added(
        send(tmp(), REQUEST, {
          extra: {
            CLAUDE_CODE_ENTRYPOINT: app,
            CLAUDE_CODE_SESSION_ATTENDED: "1",
          },
        })
      ),
      "full",
      app
    );
  }
});

test("a slash command gets nothing, and a prompt that opens with a path is a prompt", () => {
  const noted = "[Orca: your other chats.]\n<<<\nx\n>>>\n/ad:task add a helper";
  for (const prompt of [
    "/ad:brainstorm a shop",
    "/compact",
    "  /sc:task x",
    noted,
  ]) {
    assert.equal(added(send(tmp(), prompt)), null, prompt);
  }
  assert.equal(
    added(send(tmp(), "/Users/me/app/server.mjs is slow, make it good")),
    "full"
  );
});

test("an unattended session gets nothing", () => {
  for (const extra of [
    { AGENTICDADDY_KIND: "bot" },
    { ORCA_TERMINAL_HANDLE: "structworker_1" },
    { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" },
    // claude -p typed in an Orca terminal
    { CLAUDE_CODE_ENTRYPOINT: "sdk-cli", ORCA_TERMINAL_HANDLE: "term_1" },
    {
      CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
      CLAUDE_CODE_HOST_SCHEDULED_RUN: "1",
    },
    // claude -p started from inside VS Code
    {
      CLAUDE_CODE_ENTRYPOINT: "claude-vscode",
      CLAUDE_CODE_SESSION_ATTENDED: "0",
    },
  ]) {
    assert.equal(
      added(send(tmp(), REQUEST, { extra })),
      null,
      JSON.stringify(extra)
    );
  }
  const home = tmp();
  writeState(home, { kind: "headless" });
  assert.equal(added(send(home)), null, "the kind the session started with");
});

test("a prompt no person wrote gets nothing", () => {
  for (const prompt of [
    "[Orca: your other chats.]\n<<<\nx\n>>>\n\nYou are running as an unattended Orca automation for somebody.",
    "Below is a conversation log between a person and an assistant. Summarize it.",
    "[Orca: your other chats.]\n<<<\nx\n>>>\n\nLook around: find what is waiting on your owner and suggest up to 5 next steps.",
    "You are working inside Orca, a multi-agent IDE. You are a dispatched worker.",
    "──── From: WORKER-1 (worker_done) ────\nDone.",
    "[Orca: Item 22 is In progress but nothing is running for it.]\n──── From: WORKER-1 (worker_done) ────\nDone.",
    "[Orca: if you asked your owner a question that is still unanswered, put it on an item.]",
    "<task-notification>\n<task-id>1</task-id>\n</task-notification>",
    "",
  ]) {
    assert.equal(added(send(tmp(), prompt)), null, prompt.slice(0, 60));
  }
  for (const source of [
    "system",
    "loop_wakeup",
    "schedule_wakeup",
    "poll_event",
  ]) {
    assert.equal(
      added(send(tmp(), REQUEST, { more: { source } })),
      null,
      source
    );
  }
});

// The hook runs before every prompt and the person waits for it. Catches: a pattern that tries every
// way to read a long paste. The first version took minutes on the second of these.
test("a long prompt that looks like notes is read in one pass", () => {
  for (const prompt of [
    `[Orca: ${"a ] b ".repeat(200_000)}`,
    `[Orca: ${"<<<\nx\n>>>\n".repeat(20_000)}`,
    `[Orca: ${"<<<\n".repeat(200_000)}`,
    `[Orca: x]${" ".repeat(500_000)}y`,
    "[Orca: x]\n".repeat(50_000),
  ]) {
    const started = performance.now();
    typedByPerson(prompt);
    assert.ok(
      performance.now() - started < 500,
      `${prompt.slice(0, 20)}: ${Math.round(performance.now() - started)} ms`
    );
  }
});

test("the notes Orca puts in front are taken off, and nothing else is", () => {
  const list =
    "[Orca: your items in Needs you, as data:\n<<<\n1 [a]\n]\n>>>\nSettle them.]";
  for (const notes of [
    list,
    "[Orca: x]\n<<<\nchat [y]\n>>>",
    "[Your MEMORY.md changed outside this chat.]\n\n[Orca: your MEMORY.md, as notes.]\n<<<\n# Memory\n>>>",
  ]) {
    assert.equal(
      typedByPerson(`${notes}\n\n${REQUEST}`),
      REQUEST,
      notes.slice(0, 30)
    );
  }
  for (const own of [
    "[Your name] goes here",
    "[Orca: never closed",
    "[ ] fix the list",
    "<<<\nx\n>>>",
  ]) {
    assert.equal(typedByPerson(own), own);
  }
});

// Catches: a question or an "enhanced prompt" after a yes. The first real request still gets the whole text.
test("a few words that only answer get nothing, and the next request gets the whole text", () => {
  const home = tmp();
  for (const prompt of [
    "yes",
    "Yes, do it.",
    "go on",
    "OK",
    "ok thanks!",
    "no",
    "Continue",
    "2",
    "b",
    "option 2",
    "go ahead please",
  ]) {
    assert.equal(added(send(home, prompt)), null, prompt);
  }
  assert.equal(readState(home)?.isEnhancerSent ?? false, false);
  assert.equal(added(send(home, "fix it")), "full");
});

// --- beside the other rules ---

// Catches: the notice and the instructions replacing each other (the dispatcher printed only the first output).
test("a learned skill and the instructions go out together", () => {
  const home = tmp();
  writeState(home, { kind: "attended" });
  saveLearned(
    {
      title: "Dates in UTC",
      context: "Date tests.",
      name: "date-in-utc",
      description: "Use when a date test fails only near midnight.",
      scope: "global",
      problem: "p",
      solution: "s",
      example: "",
      when_to_use: "w",
      updates: "",
    },
    { session: SESSION, project: "proj", env: { HOME: home } }
  );
  const told = output(send(home));
  assert.deepEqual(Object.keys(told).toSorted(), [
    "hookSpecificOutput",
    "systemMessage",
  ]);
  assert.match(told.systemMessage, /New skill learned-date-in-utc/u);
  assert.equal(told.hookSpecificOutput.hookEventName, "UserPromptSubmit");
});

test("it is off with DISABLED=enhance, in minimal and with AGENTICDADDY=off", () => {
  for (const extra of [
    { AGENTICDADDY_DISABLED: "enhance" },
    { AGENTICDADDY_PROFILE: "minimal" },
    { AGENTICDADDY: "off" },
  ]) {
    assert.equal(
      output(send(tmp(), REQUEST, { extra })),
      null,
      JSON.stringify(extra)
    );
  }
});

// Catches: a log that keeps what the person typed, or a session marked as having a text it never got.
test("observe adds nothing and logs one line without the prompt", () => {
  const home = tmp();
  assert.equal(
    output(send(home, REQUEST, { extra: { AGENTICDADDY_PROFILE: "observe" } })),
    null
  );
  const log = readFileSync(
    nodePath.join(home, ".claude", "agenticdaddy", "observe.jsonl"),
    "utf-8"
  );
  const { at, ...entry } = JSON.parse(log);
  assert.ok(at);
  assert.deepEqual(entry, {
    session: SESSION,
    rule: "enhance",
    would: "add the enhancer",
  });
  assert.equal(added(send(home)), "full");
});

// A session that was enhancing is resumed with other settings. Catches: a rule that only logs, or is
// off, still adding text or carrying a turn on, because of what the session did before.
test("observe, minimal or off adds nothing at any event, also to a session that was enhancing", () => {
  for (const extra of [
    { AGENTICDADDY_PROFILE: "observe" },
    { AGENTICDADDY_PROFILE: "minimal" },
    { AGENTICDADDY_DISABLED: "enhance" },
    { AGENTICDADDY: "off" },
  ]) {
    const what = JSON.stringify(extra);
    const home = tmp();
    send(home);
    assert.equal(readState(home).isEnhancing, true);
    const events = {
      answered: () => answered(home, extra),
      stop: () => stop(home, ENHANCED, {}, extra),
      prompt: () => output(send(home, REQUEST, { extra })),
      "answered after a prompt": () => answered(home, extra),
      "stop after a prompt": () => stop(home, ENHANCED, {}, extra),
      start: () =>
        /enhance/iu.test(start(home, "resume", extra).stdout) ? "text" : null,
    };
    for (const [event, run] of Object.entries(events)) {
      assert.equal(run(), null, `${what} ${event}`);
    }
  }
});

// Settings change when a session starts again. Catches: text added before the person typed anything,
// for a request from before the rule was switched off.
test("a resumed session is not enhancing until the next prompt, and a compaction does not stop it", () => {
  const home = tmp();
  send(home);
  start(home, "compact");
  assert.ok(answered(home), "a compaction in the middle of the turn");
  start(home, "resume");
  assert.equal(answered(home), null);
  assert.equal(stop(home, ENHANCED), null);
  send(home);
  assert.ok(answered(home));
});

// Catches: a prompt held up or an error shown because a file is gone or the input is odd.
test("when anything goes wrong the prompt goes through untouched", () => {
  const copy = nodePath.join(tmp(), "plugin");
  cpSync(PLUGIN, copy, {
    recursive: true,
    filter: (from) => !from.includes(nodePath.join(PLUGIN, "tests")),
  });
  rmSync(nodePath.join(copy, "enhancer"), { recursive: true });
  const r = spawnSync(
    process.execPath,
    [nodePath.join(copy, "hooks", "dispatch.ts"), "UserPromptSubmit"],
    {
      input: JSON.stringify(input(REQUEST)),
      env: env(tmp()),
      encoding: "utf-8",
    }
  );
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
  for (const more of [
    { session_id: "../x" },
    { session_id: undefined },
    { prompt: undefined },
    { prompt: 7 },
    { prompt: ["x"] },
  ]) {
    assert.equal(
      output(send(tmp(), REQUEST, { more })),
      null,
      JSON.stringify(more)
    );
  }
});

// --- the two files ---

test("both files credit Lyra and say no licence was found, and so does NOTICE", () => {
  for (const path of [CLAUDE, CHATGPT, nodePath.join(PLUGIN, "..", "NOTICE")]) {
    const text = readFileSync(path, "utf-8").replaceAll(/\s+/gu, " ");
    for (const part of [
      "Lyra",
      "Anand Tyagi",
      "https://github.com/ananddtyagi",
      "No licence was found",
    ]) {
      assert.ok(text.includes(part), `${path}: ${part}`);
    }
  }
});

// Catches: a choice the person asked to have removed.
test("neither file offers a style, a target, a greeting or another platform", () => {
  for (const path of [CLAUDE, CHATGPT]) {
    assert.equal(
      /\bbasic\b|gemini|welcome|hello|target ai|which ai/iu.test(
        readFileSync(path, "utf-8")
      ),
      false,
      path
    );
  }
  assert.equal(/chatgpt|openai/iu.test(readFileSync(CLAUDE, "utf-8")), false);
  assert.equal(
    /claude|anthropic/iu.test(readFileSync(CHATGPT, "utf-8")),
    false
  );
});

// The ChatGPT version is kept and not used. Catches: something in the plugin that starts to load it.
test("nothing in the plugin names the ChatGPT file, and no hook prints its text", () => {
  const shipped = readdirSync(PLUGIN, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => nodePath.join(folderOf(entry), entry.name))
    .filter(
      (path) =>
        path !== CHATGPT && !path.startsWith(nodePath.join(PLUGIN, "tests"))
    );
  assert.ok(shipped.includes(CLAUDE));
  for (const path of shipped) {
    assert.equal(/chatgpt/iu.test(readFileSync(path, "utf-8")), false, path);
  }
  // The one place that reads the folder names the Claude file, and never lists what is in it.
  const readers = shipped.filter((path) =>
    /['"`]enhancer\b/u.test(readFileSync(path, "utf-8"))
  );
  assert.deepEqual(readers, [
    nodePath.join(PLUGIN, "hooks", "rules", "enhance.ts"),
  ]);
  assert.equal(
    /readdir/u.test(readFileSync(must(readers[0], "the reader"), "utf-8")),
    false
  );
  assert.ok(existsSync(CHATGPT));
  const title = must(
    readFileSync(CHATGPT, "utf-8").match(/^# .+$/mu)?.[0],
    "a title"
  );
  assert.equal(
    output(send(tmp())).hookSpecificOutput.additionalContext.includes(title),
    false
  );
});
