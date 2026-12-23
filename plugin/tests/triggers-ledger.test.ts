// What the triggers of RSI increment 3 need from the ledger and nothing wrote before: a line when a
// stretch of edits starts (stage 4 "passed after an edit", stage 7 "an edit and a check that
// passes"), the check of each ad.ts red run (stage 4 "two runs in a row ended as never ran"), and a
// read of only the months the triggers look at.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { readLedger, readLedgerSince } from "../hooks/lib/ledger.ts";
import { fired } from "../hooks/lib/triggers.ts";
import {
  SESSION,
  ad,
  body,
  dispatch,
  fixture,
  gitRepo,
  plansDir,
  readState,
  statePath,
  task,
  tmp,
  write,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import { eventsOf, outcomesDir } from "./ledger-run.ts";

const repo = gitRepo();
const project = path.basename(repo);
const editEvent = fixture("PostToolUse/edit.json");
const bashOk = fixture("PostToolUse/bash-exit0.json");
const bashFail = fixture("PostToolUseFailure/bash-exit1.json");
const BOT: Vars = { AGENTICDADDY_KIND: "bot" };

const edit = (home: string, file = path.join(repo, "src", "a.ts")) => {
  const r = dispatch(
    ["PostToolUse", "edits"],
    {
      ...editEvent,
      session_id: SESSION,
      cwd: repo,
      tool_input: { ...editEvent.tool_input, file_path: file },
    },
    home
  );
  assert.deepEqual([r.status, r.stdout], [0, ""]);
};

const check = (home: string, exit: number) => {
  const r =
    exit === 0
      ? dispatch(
          "PostToolUse",
          {
            ...bashOk,
            session_id: SESSION,
            cwd: repo,
            tool_input: { command: "npm test" },
          },
          home
        )
      : dispatch(
          "PostToolUseFailure",
          {
            ...bashFail,
            session_id: SESSION,
            cwd: repo,
            tool_input: { command: "npm test" },
            error: `Exit code ${exit}`,
          },
          home
        );
  assert.equal(r.status, 0, r.stderr);
};

// Catches: an edits rule that writes no edit line, one line per edit, or a flag no check clears.
test("an edit line is written once for each stretch of edits between two recorded checks", () => {
  const home = tmp();
  edit(home);
  edit(home, path.join(repo, "src", "b.ts"));
  assert.equal(readState(home).isEditLogged, true);
  check(home, 1);
  assert.equal(readState(home).isEditLogged, false);
  edit(home);
  edit(home);
  check(home, 0);
  edit(home, path.join(repo, "README.md"));
  assert.deepEqual(
    eventsOf(home).map((line) => [line.event, line.exit]),
    [
      ["edit", undefined],
      ["check", 1],
      ["edit", undefined],
      ["check", 0],
      ["edit", undefined],
    ]
  );
  assert.deepEqual(eventsOf(home, "edit")[0], {
    person: true,
    stage: 6,
    event: "edit",
  });
});

// Catches: an edit outside a git repository that counts as an edit of the project.
test("an edit outside a git repository writes no edit line", () => {
  const home = tmp();
  edit(home, path.join(tmp("ad-plain-"), "a.ts"));
  assert.deepEqual(eventsOf(home, "edit"), []);
});

// Catches: red lines with no check, so no trigger can tell which check never ran.
test("the lines of ad.ts red carry the task's check", () => {
  const home = tmp();
  const r = ad(["plan", "new", "--size", "standard"], {
    home,
    cwd: repo,
    input: body([
      task(1, { test: "new", catches: "x", check: "exit 127" }),
      task(2, { test: "new", catches: "x", check: "exit 3" }),
    ]),
    extra: BOT,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readdirSync(plansDir(home, project)).length, 1);
  for (const id of ["T1", "T2"]) {
    ad(["red", id], { home, cwd: repo, extra: BOT });
  }
  assert.deepEqual(
    eventsOf(home)
      .filter((line) => String(line.event).startsWith("red-"))
      .map((line) => [line.event, line.reason, line.check]),
    [
      ["red-refused", "never-ran", "exit 127"],
      ["red-recorded", undefined, "exit 3"],
    ]
  );
});

const lineAt = (at: string): string =>
  `${JSON.stringify({ at, session: SESSION, project, event: "check", exit: 0 })}\n`;

// Catches: a read that opens every month, or skips the month the window starts in.
test("readLedgerSince reads the months from the month of the time on", () => {
  const home = tmp();
  const dir = outcomesDir(home);
  write(path.join(dir, "2026-10.jsonl"), lineAt("2026-10-30T10:00:00.000Z"));
  write(path.join(dir, "2026-11.jsonl"), lineAt("2026-11-02T10:00:00.000Z"));
  write(path.join(dir, "2026-12.jsonl"), lineAt("2026-12-20T10:00:00.000Z"));
  const lines = readLedgerSince(Date.parse("2026-11-20T00:00:00.000Z"), {
    HOME: home,
  });
  assert.deepEqual(
    lines.map((line) => line.at),
    ["2026-11-02T10:00:00.000Z", "2026-12-20T10:00:00.000Z"]
  );
  assert.deepEqual(readLedgerSince(Date.now(), { HOME: tmp() }), []);
});

// Catches: a red run that leaves the stretch open, so the edit that makes the test pass writes no
// edit line, and the stage 4 rule "passed after an edit" never holds (Codex on PR 75).
test("a red run ends a stretch of edits, and is not recorded as the session's check", () => {
  const home = tmp();
  const r = ad(["plan", "new", "--size", "small"], {
    home,
    cwd: repo,
    input: body([task(1, { test: "new", catches: "x", check: "exit 3" })]),
  });
  assert.equal(r.status, 0, r.stderr);
  edit(home);
  ad(["red", "T1"], { home, cwd: repo });
  assert.equal(readState(home).isEditLogged, false);
  assert.equal(readState(home).lastCheck, null);
  assert.equal(readState(home).unverified, true);
  edit(home);
  assert.deepEqual(
    eventsOf(home)
      .filter((line) => line.event !== "plan-written")
      .map((line) => line.event),
    ["edit", "red-recorded", "edit"]
  );
});

// Catches: a red run that stops when the session state can't be written.
test("a red run with a state that can't be written still records its line", () => {
  const home = tmp();
  const r = ad(["plan", "new", "--size", "small"], {
    home,
    cwd: repo,
    input: body([task(1, { test: "new", catches: "x", check: "exit 3" })]),
  });
  assert.equal(r.status, 0, r.stderr);
  // a folder where the state file of the session should be: the state can't be written
  rmSync(statePath(home), { force: true });
  mkdirSync(statePath(home), { recursive: true });
  const red = ad(["red", "T1"], { home, cwd: repo });
  assert.equal(red.status, 0, red.stderr);
  assert.deepEqual(
    eventsOf(home, "red-recorded").map((line) => line.check),
    ["exit 3"]
  );
});

// Catches: feedback handed over by /ad:pr inside an open stretch of edits, so the fix after it writes
// no edit line, and threads-fixed and checks-fixed stay quiet (Codex on PR 75).
test("ad.ts threads ends a stretch of edits, so the fix after the feedback writes an edit line", () => {
  const home = tmp();
  edit(home);
  const r = ad(["threads"], {
    home,
    cwd: repo,
    input: "found on abc1234def by codex: 1\nchecks on abc1234def: 1 failed\n",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readState(home).isEditLogged, false);
  edit(home);
  check(home, 0);
  assert.deepEqual(
    eventsOf(home).map((line) => line.event),
    ["edit", "review-threads", "ci-checks", "edit", "check"]
  );
  const ctx = {
    now: Date.now(),
    project,
    named: [],
    worktree: repo,
    env: { HOME: home },
  };
  assert.deepEqual(
    fired(readLedger({ HOME: home }), ctx).map((f) => f.trigger),
    ["threads-fixed", "checks-fixed"]
  );
});

// Catches: a threads run that wrote nothing ending the stretch, so one stretch gets two edit lines.
test("ad.ts threads that writes no line leaves the stretch of edits open", () => {
  const home = tmp();
  edit(home);
  const r = ad(["threads"], { home, cwd: repo, input: "nothing to count\n" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readState(home).isEditLogged, true);
});
