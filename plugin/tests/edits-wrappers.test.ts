// Tests for the edits rule: a check behind timeout, env, nice, nohup, time, sudo or command is read
// past the wrapper (lib/shell.ts commandOf), as guard reads it.
import assert from "node:assert/strict";
import nodePath from "node:path";
import test from "node:test";

import {
  dispatch,
  fixture,
  gitRepo,
  tmp,
  readState,
  SESSION,
} from "./helpers.ts";

const editEvent = fixture("PostToolUse/edit.json");
const bashOk = fixture("PostToolUse/bash-exit0.json");
const bashFail = fixture("PostToolUseFailure/bash-exit1.json");
const repo = gitRepo();

const edit = (home: string, file: string) =>
  dispatch(
    "PostToolUse",
    {
      ...editEvent,
      session_id: SESSION,
      cwd: repo,
      tool_input: { ...editEvent.tool_input, file_path: file },
    },
    home
  );
const bash = (home: string, command: string, exit = 0) =>
  exit === 0
    ? dispatch(
        "PostToolUse",
        { ...bashOk, session_id: SESSION, cwd: repo, tool_input: { command } },
        home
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
        home
      );

// Catches: edits reading the wrapper as the program, so a wrapped check is judged by other words than the bare one.
test("a check behind timeout, env, nice, nohup, time, sudo or command counts as the bare check does", () => {
  for (const command of [
    "timeout 60 bun run test",
    "env CI=1 bun run test",
    "nice -n 10 npm test",
    "nohup npm test",
    "time npm test",
    "sudo -u ci npm test",
    "command npm test",
    "timeout -s KILL 60 env CI=1 npx vitest run",
  ]) {
    const passed = tmp();
    edit(passed, nodePath.join(repo, "src", "a.ts"));
    bash(passed, command);
    assert.deepEqual(
      [readState(passed).unverified, readState(passed).lastCheck],
      [false, { command, exit: 0 }],
      command
    );
    const failed = tmp();
    bash(failed, command, 2);
    assert.deepEqual(
      readState(failed)?.lastCheck,
      { command, exit: 2 },
      command
    );
  }
});

// Catches: a wrapper word that hides what runs behind it, so a file read or an install clears the flag.
test("what is no check stays none behind a wrapper, and so does a wrapper that runs nothing", () => {
  for (const command of [
    "timeout 5 cat test.txt",
    "env CI=1 npm install --save-dev eslint",
    "nice git log --grep test",
    "time ls tests/",
    "nohup echo run npm test",
    "command -v jest",
    "sudo -l npm test",
    "timeout 60 ad.ts red T1",
  ]) {
    const home = tmp();
    edit(home, nodePath.join(repo, "src", "a.ts"));
    bash(home, command);
    assert.deepEqual(
      [readState(home).unverified, readState(home).lastCheck],
      [true, null],
      command
    );
  }
});
