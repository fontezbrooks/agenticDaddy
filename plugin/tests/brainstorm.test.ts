// Tests for what a typed /ad:brainstorm leaves on (verb rule, UserPromptSubmit): Claude Code gives
// the edit tools back with the person's next message, and the brainstorm goes on.
// Live, before the rule: the first answer got the code edited in 2 of 2 runs (pull request, item 5).
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { dispatch, fixture, gitRepo, tmp, SESSION } from "./helpers.ts";
import type { Vars } from "./helpers.ts";

const repo = gitRepo();
const typed = (home: string, name: string, args = "") =>
  assert.equal(
    dispatch(
      "UserPromptExpansion",
      {
        ...fixture("verb/user-prompt-expansion.json"),
        session_id: SESSION,
        cwd: repo,
        command_name: name,
        command_args: args,
        prompt: `/${name} ${args}`,
      },
      home
    ).status,
    0
  );
interface PromptOptions {
  more?: Record<string, unknown>;
  extra?: Vars;
}
// onboard is off: its text at a first prompt in a repository with no map is not what this file tests (tests/onboard.test.ts).
const onboardOff = (extra: Vars): Vars => ({
  ...extra,
  AGENTICDADDY_DISABLED: [extra.AGENTICDADDY_DISABLED, "onboard"]
    .filter(Boolean)
    .join(","),
});

const prompt = (
  home: string,
  text: string,
  { more = {}, extra = {} }: PromptOptions = {}
) => {
  const r = dispatch(
    "UserPromptSubmit",
    {
      session_id: SESSION,
      cwd: repo,
      hook_event_name: "UserPromptSubmit",
      prompt: text,
      ...more,
    },
    home,
    onboardOff(extra)
  );
  assert.deepEqual([r.status, r.stderr], [0, ""]);
  return r.stdout === ""
    ? ""
    : (JSON.parse(r.stdout).hookSpecificOutput?.additionalContext ?? "");
};
const edit = (home: string) =>
  dispatch(
    ["PostToolUse", "edits"],
    {
      ...fixture("PostToolUse/edit.json"),
      session_id: SESSION,
      cwd: repo,
      tool_input: { file_path: path.join(repo, "src", "a.ts") },
    },
    home
  );
const HELD = /^agenticDaddy: the \/ad:brainstorm goes on\./u;
const ANSWER = "Fold them to plain letters. It is one line in src/slug.mjs.";

test("after a typed /ad:brainstorm every answer gets the line, and the enhancer stays out", () => {
  const home = tmp();
  typed(home, "ad:brainstorm", "what about accents?");
  assert.equal(
    prompt(home, "/ad:brainstorm what about accents?"),
    "",
    "the command itself has the skill"
  );
  for (const text of [
    ANSWER,
    "Build me something that tracks my invoices.",
    "yes",
  ]) {
    const said = prompt(home, text);
    assert.match(said, HELD, text);
    assert.equal(said.includes("\n"), false, "the line and nothing else");
  }
});

// Catches: a person who has moved on told at every message that they are still thinking.
test("another typed command ends it, also one that is not ours", () => {
  for (const name of ["ad:implement", "ad:plan", "sc:implement"]) {
    const home = tmp();
    typed(home, "ad:brainstorm");
    // the hook is registered for our own commands
    if (name.startsWith("ad:")) {
      typed(home, name);
    }
    assert.equal(prompt(home, `/${name} go`), "", name);
    assert.equal(HELD.test(prompt(home, ANSWER)), false, name);
  }
});

test("the change being made ends it", () => {
  const home = tmp();
  typed(home, "ad:brainstorm");
  assert.match(
    prompt(home, "Good. Now make that change."),
    HELD,
    "the line says what to do with this"
  );
  edit(home);
  assert.equal(HELD.test(prompt(home, "And rename the file.")), false);
});

test("without a typed /ad:brainstorm nothing is added, and a second one starts it again", () => {
  const home = tmp();
  typed(home, "ad:design", "slugs");
  assert.equal(HELD.test(prompt(home, ANSWER)), false);
  typed(home, "ad:brainstorm");
  typed(home, "ad:plan");
  typed(home, "ad:brainstorm");
  assert.match(prompt(home, ANSWER), HELD);
});

test("agent mail and a wake-up are no answer, and leave it on", () => {
  const home = tmp();
  typed(home, "ad:brainstorm");
  assert.equal(
    prompt(home, "──── From: WORKER-1 (worker_done) ────\nDone."),
    ""
  );
  assert.equal(
    prompt(home, "Check again.", { more: { source: "schedule_wakeup" } }),
    ""
  );
  assert.match(prompt(home, ANSWER), HELD);
});

test("AGENTICDADDY_DISABLED=verb adds no line", () => {
  const home = tmp();
  typed(home, "ad:brainstorm");
  assert.equal(
    HELD.test(
      prompt(home, ANSWER, { extra: { AGENTICDADDY_DISABLED: "verb" } })
    ),
    false
  );
});
