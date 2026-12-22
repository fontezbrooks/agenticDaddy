// Tests for the fresh rule (UserPromptSubmit), through the dispatcher (spec "Fresh branch at start",
// FB9 and FB10): one line once a session that asks Claude to run ad.ts fresh, silent where the spec
// says, no process started, and nothing broken when it fails.
import assert from "node:assert/strict";
import { chmodSync, existsSync } from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import {
  SESSION,
  dispatch,
  git,
  gitRepo,
  readState,
  tmp,
  write,
} from "./helpers.ts";
import type { Run, Vars } from "./helpers.ts";

const LINE =
  "agenticDaddy: before you change a file in this session, run `ad.ts fresh` once and read its last line.";
const REQUEST = "Fix the login bug in the sync service.";

// A repository with a remote origin. The rule reads only the config, so the URL is never reached.
const repoWithOrigin = (): string => {
  const repo = gitRepo();
  git(repo, "remote", "add", "origin", "file:///nowhere/origin.git");
  return repo;
};

interface Send {
  readonly cwd?: string;
  readonly extra?: Vars;
  readonly more?: Readonly<Record<string, unknown>>;
}

// onboard is off: its text at a first prompt in a repository with no map is not what this file tests (tests/onboard.test.ts).
const onboardOff = (extra: Vars): Vars => ({
  ...extra,
  AGENTICDADDY_DISABLED: [extra.AGENTICDADDY_DISABLED, "onboard"]
    .filter(Boolean)
    .join(","),
});

// One prompt through the dispatcher. enhance is off unless a test turns it on: its text is not this rule's.
const send = (
  home: string,
  prompt: string,
  { cwd = repoWithOrigin(), extra = {}, more = {} }: Send = {}
): Run =>
  dispatch(
    "UserPromptSubmit",
    {
      session_id: SESSION,
      cwd,
      hook_event_name: "UserPromptSubmit",
      prompt,
      ...more,
    },
    home,
    onboardOff({ AGENTICDADDY_DISABLED: "enhance", ...extra })
  );

// What the rules added for Claude, or null. Every run exits 0 and writes nothing to standard error.
const added = (r: Run): string | null => {
  assert.deepEqual([r.status, r.stderr], [0, ""]);
  return r.stdout === ""
    ? null
    : (JSON.parse(r.stdout)?.hookSpecificOutput?.additionalContext ?? null);
};

// Catches: a rule that never speaks, or one that speaks at every prompt.
test("FB9: the line comes once per session, at the first prompt, and is recorded in the state", () => {
  const [home, cwd] = [tmp(), repoWithOrigin()];
  assert.equal(added(send(home, REQUEST, { cwd })), LINE);
  assert.equal(readState(home).isFreshOffered, true);
  assert.equal(added(send(home, "And the logout bug too.", { cwd })), null);
});

// Catches: a second session that finds the first one's mark, or one session's line in another.
test("FB9: each session gets its own line", () => {
  const [home, cwd] = [tmp(), repoWithOrigin()];
  assert.equal(added(send(home, REQUEST, { cwd })), LINE);
  assert.equal(
    added(send(home, REQUEST, { cwd, more: { session_id: "other-session" } })),
    LINE
  );
});

// Catches: the line put before the enhancer's text, or one rule's output replacing the other's.
test("FB9: with the enhancer on, the fresh line comes after its text, joined", () => {
  const text = added(
    send(tmp(), REQUEST, { extra: { AGENTICDADDY_DISABLED: "" } })
  );
  assert.ok(text?.endsWith(`\n\n${LINE}`), text ?? "nothing");
  assert.equal(text?.split(LINE).length, 2, "the line comes once");
});

// Catches: a linked worktree, whose own git folder has no config, taken for a repository with no origin.
test("FB9: in a linked worktree the origin of the shared config counts", () => {
  const repo = repoWithOrigin();
  const worktree = nodePath.join(tmp("ad-wt-"), "feature");
  git(repo, "worktree", "add", "-q", "-b", "feature", worktree);
  assert.equal(added(send(tmp(), REQUEST, { cwd: worktree })), LINE);
});

// Catches: a line where ad.ts fresh would only say there is nothing to do.
test("FB9: silent outside a repository, and in one with no remote origin", () => {
  assert.equal(added(send(tmp(), REQUEST, { cwd: tmp("ad-plain-") })), null);
  const local = gitRepo();
  git(local, "remote", "add", "upstream", "file:///nowhere/up.git");
  const home = tmp();
  assert.equal(added(send(home, REQUEST, { cwd: local })), null);
  assert.equal(readState(home)?.isFreshOffered ?? false, false);
});

// Catches: a second request to run it beside a verb that runs it when it loads.
test("FB9: silent when the prompt is /ad:task, /ad:plan or /ad:implement, and the session counts as offered", () => {
  for (const prompt of [
    "/ad:task add a discount to the cart",
    "/ad:plan add a discount",
    "/ad:implement",
  ]) {
    const [home, cwd] = [tmp(), repoWithOrigin()];
    assert.equal(added(send(home, prompt, { cwd })), null, prompt);
    assert.equal(added(send(home, REQUEST, { cwd })), null, prompt);
  }
});

// Catches: a line at /ad:index, which only reads; or one that never comes after it.
test("FB9: silent when the prompt is /ad:index, and the next prompt gets the line", () => {
  const [home, cwd] = [tmp(), repoWithOrigin()];
  assert.equal(added(send(home, "/ad:index", { cwd })), null);
  assert.equal(added(send(home, REQUEST, { cwd })), LINE);
});

// Catches: the line used up on a prompt nobody wrote: mail from an agent, a wake-up, a task's report.
// An Orca worker's brief is not one of them (next test).
test("FB9: silent at agent mail and a system turn to a worker, and the next prompt a person writes gets the line", () => {
  const [home, cwd] = [tmp(), repoWithOrigin()];
  assert.equal(
    added(send(home, "──── From: WORKER-1 (worker_done) ────\nDone.", { cwd })),
    null
  );
  assert.equal(
    added(
      send(home, "You are working inside Orca, a multi-agent IDE. Do X.", {
        cwd,
        more: { source: "system" },
      })
    ),
    null
  );
  assert.equal(
    added(send(home, REQUEST, { cwd, more: { source: "system" } })),
    null
  );
  assert.equal(added(send(home, REQUEST, { cwd })), LINE);
});

// Catches: a worker started without a verb that gets no line, because its brief reads as written
// by nobody (Fontez on pull request 56, Q1 "a"). Also after Orca's notes, and only once.
test("FB9: an Orca worker's brief gets the line, once", () => {
  for (const brief of [
    "You are working inside Orca, a multi-agent IDE. Do X.",
    "[Orca: rules for this chat]\nYou are working inside Orca, a multi-agent IDE.\n\n=== TASK ===\nFix it.",
  ]) {
    const [home, cwd] = [tmp(), repoWithOrigin()];
    assert.equal(added(send(home, brief, { cwd })), LINE, brief);
    assert.equal(added(send(home, REQUEST, { cwd })), null, brief);
  }
});

// Catches: an automation that starts feature work with no line.
test("FB9: a prompt an automation wrote gets the line too", () => {
  assert.equal(
    added(
      send(tmp(), "This is an unattended Orca automation. Tidy the branch.")
    )?.endsWith(LINE),
    true
  );
});

// Catches: a switch that does not switch the rule off.
test("FB9: silent with AGENTICDADDY_DISABLED=fresh, in profile minimal, and with AGENTICDADDY=off", () => {
  for (const extra of [
    { AGENTICDADDY_DISABLED: "fresh,enhance" },
    { AGENTICDADDY_PROFILE: "minimal" },
    { AGENTICDADDY: "off" },
  ]) {
    const home = tmp();
    assert.equal(
      added(send(home, REQUEST, { extra })),
      null,
      JSON.stringify(extra)
    );
    assert.equal(readState(home)?.isFreshOffered ?? false, false);
  }
});

// Catches: observe holding back a line that only adds text (the spec's profile table).
test("FB9: in profile observe the line is added", () => {
  assert.equal(
    added(send(tmp(), REQUEST, { extra: { AGENTICDADDY_PROFILE: "observe" } })),
    LINE
  );
});

// Catches: a rule that runs git (or anything else) at every prompt, which waits on the disk or the network.
test("FB10: the rule starts no process", () => {
  const bin = tmp("ad-bin-");
  const marker = nodePath.join(bin, "ran");
  for (const name of ["git", "sh", "gh", "claude"]) {
    chmodSync(
      write(
        nodePath.join(bin, name),
        `#!/bin/sh\necho ${name} >> '${marker}'\n`
      ),
      0o755
    );
  }
  assert.equal(added(send(tmp(), REQUEST, { extra: { PATH: bin } })), LINE);
  assert.equal(existsSync(marker), false, "a process was started");
});

// Catches: a rule that blocks the prompt or asks for a decision.
test("FB10: the rule never blocks the prompt", () => {
  const r = send(tmp(), REQUEST);
  assert.equal(added(r), LINE);
  assert.deepEqual(Object.keys(JSON.parse(r.stdout)), ["hookSpecificOutput"]);
});

// Catches: a fault in the rule that breaks the prompt or prints half an answer.
test("FB10: it fails open: a bad session id or an unreadable config prints nothing and exits 0", () => {
  assert.equal(
    added(send(tmp(), REQUEST, { more: { session_id: "../escape" } })),
    null
  );
  const cwd = repoWithOrigin();
  const config = nodePath.join(cwd, ".git", "config");
  chmodSync(config, 0o000);
  try {
    assert.equal(added(send(tmp(), REQUEST, { cwd })), null);
  } finally {
    chmodSync(config, 0o644);
  }
});
