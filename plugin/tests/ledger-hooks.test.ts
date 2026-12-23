// The lines the hooks write to the ledger (RSI design 3.3), in every profile; a hook whose ledger
// write fails goes on as before; and no line holds text a person typed, a model said or a tool
// returned (design 6, row 2: the test with marker values).
import assert from "node:assert/strict";
import { readdirSync, renameSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import {
  SESSION,
  ad,
  body,
  dispatch,
  fixture,
  gitRepo,
  plansDir,
  readState,
  task,
  tmp,
  write,
  writeState,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import {
  eventsOf,
  idOf,
  ledgerOf,
  ledgerText,
  outcomesDir,
} from "./ledger-run.ts";

const repo = gitRepo();
const project = path.basename(repo);
const expansion = fixture("verb/user-prompt-expansion.json");
const stopEvent = fixture("Stop/stop.json");
const bashOk = fixture("PostToolUse/bash-exit0.json");
const bashFail = fixture("PostToolUseFailure/bash-exit1.json");
const OBSERVE: Vars = { AGENTICDADDY_PROFILE: "observe" };

const typed = (home: string, verb: string, args = "", extra: Vars = {}) => {
  const r = dispatch(
    "UserPromptExpansion",
    {
      ...expansion,
      session_id: SESSION,
      cwd: repo,
      command_name: `ad:${verb}`,
      command_args: args,
      prompt: `/ad:${verb} ${args}`,
    },
    home,
    extra
  );
  assert.deepEqual([r.status, r.stdout], [0, ""]);
};

// A standard draft written by a person's session, dated `daysOld` days back.
const draft = (home: string, daysOld = 0): string => {
  const r = ad(["plan", "new", "--size", "standard"], {
    home,
    cwd: repo,
    input: body([task(1), task(2)]),
    extra: { CLAUDE_CODE_SESSION_ID: "planner" },
  });
  assert.equal(r.status, 0, r.stderr);
  const dir = plansDir(home, project);
  const [name = ""] = readdirSync(dir);
  const date = new Date(Date.now() - daysOld * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const file = path.join(dir, name.replace(/^\d{4}-\d\d-\d\d/u, date));
  renameSync(path.join(dir, name), file);
  return file;
};

const bash = (
  home: string,
  command: string,
  exit = 0,
  extra: Vars = {},
  response: Readonly<Record<string, unknown>> = {}
) =>
  exit === 0
    ? dispatch(
        "PostToolUse",
        {
          ...bashOk,
          session_id: SESSION,
          cwd: repo,
          tool_input: { command },
          tool_response: { ...bashOk.tool_response, ...response },
        },
        home,
        extra
      )
    : dispatch(
        "PostToolUseFailure",
        {
          ...bashFail,
          session_id: SESSION,
          cwd: repo,
          tool_input: { command },
          error: `Exit code ${exit}`,
        },
        home,
        extra
      );

const stop = (
  home: string,
  extra: Vars = {},
  input: Readonly<Record<string, unknown>> = {}
) => {
  const r = dispatch(
    ["Stop", "verify"],
    { ...stopEvent, session_id: SESSION, cwd: repo, ...input },
    home,
    extra
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

const unchecked = (home: string): void =>
  writeState(home, {
    changed: [path.join(repo, "src", "a.ts")],
    unverified: true,
  });

// Catches: an approval by a typed /ad:implement that leaves no line, so stage 4 can't count it.
test("a typed /ad:implement that approves a draft writes plan-approved", () => {
  const home = tmp();
  const file = draft(home);
  typed(home, "implement");
  assert.deepEqual(eventsOf(home, "plan-approved"), [
    {
      person: true,
      stage: 4,
      event: "plan-approved",
      plan: idOf(file),
      reason: "typed",
    },
  ]);
});

// Catches: a stale draft that is refused in silence (design 3.3: a draft grew stale).
test("a typed /ad:implement that finds only a stale draft writes plan-stale, and approves nothing", () => {
  const home = tmp();
  const file = draft(home, 8);
  typed(home, "implement");
  assert.deepEqual(eventsOf(home, "plan-stale"), [
    { person: true, stage: 4, event: "plan-stale", plan: idOf(file) },
  ]);
  assert.deepEqual(eventsOf(home, "plan-approved"), []);
  typed(home, "implement", "something else");
  assert.equal(eventsOf(home, "plan-stale").length, 1);
});

// Catches: a check through the Bash tool that leaves no line, or a line only outside observe.
test("a check through the Bash tool writes check with its exit, in standard and in observe", () => {
  const home = tmp();
  bash(home, "npm test");
  bash(home, "npm test", 2, OBSERVE);
  bash(home, "ls -la");
  assert.deepEqual(eventsOf(home), [
    { person: true, stage: 6, event: "check", exit: 0, check: "npm test" },
    { person: true, stage: 6, event: "check", exit: 2, check: "npm test" },
  ]);
});

// Catches: an end-of-turn check whose block, second stop or observe log leaves no line.
test("the end-of-turn check writes turn-sent-back, or turn-let-go with why", () => {
  const home = tmp();
  unchecked(home);
  assert.match(stop(home), /"decision":"block"/u);
  assert.equal(stop(home, {}, { stop_hook_active: true }), "");
  assert.equal(stop(home, OBSERVE), "");
  assert.deepEqual(eventsOf(home), [
    { person: true, stage: 6, event: "turn-sent-back" },
    { person: true, stage: 6, event: "turn-let-go", reason: "stopped-again" },
    { person: true, stage: 6, event: "turn-let-go", reason: "observe" },
  ]);
  const clean = tmp();
  assert.equal(stop(clean), "");
  assert.deepEqual(ledgerOf(clean), []);
});

// Catches: a hook that throws, prints half an answer or exits 1 when the ledger can't be written.
test("with the ledger unwritable the hooks do what they did before, and exit 0", () => {
  const home = tmp();
  write(outcomesDir(home), "a file where the folder should be\n");
  unchecked(home);
  const r = bash(home, "npm test", 3);
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
  assert.deepEqual(readState(home).lastCheck, { command: "npm test", exit: 3 });
  assert.match(stop(home), /The last check failed/u);
});

// Catches: a dispatcher that stops a session on input it can't read now that rules write a line.
test("broken input through the dispatcher leaves the session going on, and writes no line", () => {
  const home = tmp();
  for (const event of [
    "PostToolUse",
    "PostToolUseFailure",
    "Stop",
    "UserPromptExpansion",
  ]) {
    const r = dispatch(event, "{not json", home);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
    const odd = dispatch(
      event,
      {
        session_id: "../x",
        tool_name: "Bash",
        tool_input: { command: "npm test" },
      },
      home
    );
    assert.deepEqual([odd.status, odd.stderr], [0, ""]);
  }
  assert.deepEqual(ledgerOf(home), []);
});

// Catches: any line that carries what a person typed, a model said or a tool returned (R2).
test("a session full of marker values leaves none of them in the ledger", () => {
  const home = tmp();
  const M = "MARKERq7Zx";
  const hooks = { AGENTICDADDY_PROFILE: "standard" };
  const prompt = dispatch(
    "UserPromptSubmit",
    {
      ...expansion,
      session_id: SESSION,
      cwd: repo,
      prompt: `please ${M}-prompt`,
    },
    home,
    hooks
  );
  assert.equal(prompt.status, 0);
  const r = ad(["plan", "new", "--size", "small"], {
    home,
    cwd: repo,
    input: body(
      [
        task(1, {
          title: `${M}-title`,
          change: `${M}-change`,
          test: "new",
          catches: `${M}-catches`,
          check: `echo ${M}-out; exit 1`,
          focus: `${M}-focus`,
        }),
        task(2, { title: `${M}-two`, check: "true" }),
      ],
      `${M} plan title`
    ),
  });
  assert.equal(r.status, 0, r.stderr);
  ad(["red", "T1"], { home, cwd: repo });
  ad(["done", "T1"], { home, cwd: repo });
  ad(["note", "--ruling", `${M}-ruling`], { home, cwd: repo });
  ad(["note", "--tried", `fix: ${M}-fix -> failed`], { home, cwd: repo });
  typed(home, "implement", `${M}-args`);
  bash(home, "npm test", 0, hooks, {
    stdout: `${M}-stdout`,
    stderr: `${M}-stderr`,
  });
  bash(home, "npm test", 1, hooks);
  unchecked(home);
  stop(home, hooks, { last_assistant_message: `${M}-said` });
  ad(["done", "T2"], { home, cwd: repo });

  const events = ledgerOf(home).map((line) => String(line.event));
  assert.deepEqual(events, [
    "plan-written",
    "red-recorded",
    "done",
    "ruling",
    "fix-failed",
    "check",
    "check",
    "turn-sent-back",
    "done",
  ]);
  const text = ledgerText(home);
  // The one exception the design names (3.3): a check is kept as its command, after the masker.
  // The plan's check was written into the plan, so it is the only place the marker may stand: in
  // the line of its red run and of its done run.
  assert.deepEqual(
    ledgerOf(home)
      .filter((line) => String(line.check ?? "").includes(M))
      .map((l) => `${String(l.event)} ${String(l.check)}`),
    [`red-recorded echo ${M}-out; exit 1`, `done echo ${M}-out; exit 1`]
  );
  assert.equal(text.split(M).length - 1, 2, text);
});
