import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import nodePath from "node:path";
// Tests for the edits rule (PostToolUse, PostToolUseFailure) and the verify rule (Stop). Plan T5, T6, T17.
import test from "node:test";

import {
  dispatch,
  fixture,
  gitRepo,
  tmp,
  write,
  readState,
  writeState,
  statePath,
  folderOf,
  SESSION,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";

const editEvent = fixture("PostToolUse/edit.json");
const bashOk = fixture("PostToolUse/bash-exit0.json");
const bashFail = fixture("PostToolUseFailure/bash-exit1.json");
const stopEvent = fixture("Stop/stop.json");
const repo = gitRepo();

const edit = (home: string, file: string, tool = "Edit", extra: Vars = {}) => {
  const tool_input =
    tool === "NotebookEdit"
      ? { notebook_path: file }
      : { ...editEvent.tool_input, file_path: file };
  return dispatch(
    "PostToolUse",
    {
      ...editEvent,
      session_id: SESSION,
      cwd: repo,
      tool_name: tool,
      tool_input,
    },
    home,
    extra
  );
};
const bash = (home: string, command: string, exit = 0, cwd = repo) => {
  if (exit === 0) {
    return dispatch(
      "PostToolUse",
      { ...bashOk, session_id: SESSION, cwd, tool_input: { command } },
      home
    );
  }
  return dispatch(
    "PostToolUseFailure",
    {
      ...bashFail,
      session_id: SESSION,
      cwd,
      tool_input: { command },
      error: `Exit code ${exit}`,
    },
    home
  );
};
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
  return r.stdout === "" ? null : JSON.parse(r.stdout);
};

// Every file under `dir` with its text.
const filesUnder = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => nodePath.join(folderOf(entry), entry.name))
    .map((path): [string, string] => [path, readFileSync(path, "utf-8")]);

// --- edits ---

test("Edit of src/a.ts in a git repo adds it to changed and sets unverified", () => {
  const home = tmp();
  const r = edit(home, nodePath.join(repo, "src", "a.ts"));
  assert.deepEqual([r.status, r.stdout], [0, ""]);
  const s = readState(home);
  assert.deepEqual(
    [s.changed, s.unverified],
    [[nodePath.join(repo, "src", "a.ts")], true]
  );
});

test("the same file edited twice is listed once, and Write and NotebookEdit count too", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"));
  edit(home, nodePath.join(repo, "src", "a.ts"));
  edit(home, nodePath.join(repo, "src", "b.ts"), "Write");
  edit(home, nodePath.join(repo, "nb.ipynb"), "NotebookEdit");
  assert.deepEqual(readState(home).changed, [
    nodePath.join(repo, "src", "a.ts"),
    nodePath.join(repo, "src", "b.ts"),
    nodePath.join(repo, "nb.ipynb"),
  ]);
});

// Catches: a Markdown edit forcing a test run.
test("Edit of notes.md or a .txt file does not set unverified", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "docs", "notes.md"));
  edit(home, nodePath.join(repo, "todo.TXT"));
  // Phase 3, T2: the state is written now, because both paths go into `edited`.
  const s = readState(home);
  assert.deepEqual([s.changed, s.unverified], [[], false]);
});

test("Edit outside a git repo does not set unverified", () => {
  const home = tmp();
  edit(home, nodePath.join(tmp(), "vault", "script.py"));
  assert.equal(existsSync(statePath(home)), false);
});

test("Bash npm test exit 0 clears unverified and stores 0", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"));
  bash(home, "npm test");
  const s = readState(home);
  assert.deepEqual(
    [s.unverified, s.lastCheck],
    [false, { command: "npm test", exit: 0 }]
  );
  assert.deepEqual(
    s.changed,
    [nodePath.join(repo, "src", "a.ts")],
    "changed files stay listed for the record"
  );
});

// Catches: a failing check clearing the flag as if it passed. A failing Bash call arrives as PostToolUseFailure (spike S4).
test("Bash npm test exit 1 stores 1 and leaves unverified set", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"));
  bash(home, "npm test", 1);
  const s = readState(home);
  assert.deepEqual(
    [s.unverified, s.lastCheck],
    [true, { command: "npm test", exit: 1 }]
  );
});

test("each default check pattern counts as a check", () => {
  for (const command of [
    "npx vitest run",
    "npx jest src",
    "pytest -q",
    "go test ./...",
    "cargo test",
    "npx tsc --noEmit",
    "npm run lint",
    "maestro test flows/login.yaml",
    "npx playwright test",
    "node --test 'plugin/tests/*.test.mjs'",
    "cd app && npm run test:unit",
  ]) {
    const home = tmp();
    bash(home, command, 2);
    assert.deepEqual(readState(home)?.lastCheck, { command, exit: 2 }, command);
  }
});

// Catches: a command that only mentions a test clearing the flag.
test("Bash ls, and commands that only mention tests, change nothing", () => {
  for (const command of [
    "ls",
    "ls tests/",
    "cat test.txt",
    "test -f src/a.ts",
    "[ -d tests ]",
    "test -f a && echo lint",
    'git commit -m "add test for lint"',
    "mkdir -p src/test",
    "grep -rn pytest .",
    "echo run npm test",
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

// Catches: a failing check hidden behind a command that always succeeds. The whole command
// exits 0, so it arrives as PostToolUse, but that says nothing about the check itself.
test("a check whose exit code the command can hide does not clear unverified", () => {
  for (const command of [
    "npm test; echo done",
    "npm test || true",
    "npm test | tail -5",
    "npm test\necho done",
    "npm test && npm run lint; echo done",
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

test("a check joined to what follows by && still counts when the command exits 0", () => {
  for (const command of [
    "npm test && echo ok",
    "cd app; npm test",
    "npm run lint && npm test && git status",
  ]) {
    const home = tmp();
    edit(home, nodePath.join(repo, "src", "a.ts"));
    bash(home, command);
    assert.deepEqual(
      [readState(home).unverified, readState(home).lastCheck],
      [false, { command, exit: 0 }],
      command
    );
  }
});

test("a failing command that holds a check is recorded as a failed check, whatever joins it", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"));
  bash(home, "npm test; exit 3", 3);
  assert.deepEqual(
    [readState(home).unverified, readState(home).lastCheck],
    [true, { command: "npm test; exit 3", exit: 3 }]
  );
});

test("the block message says to run the check as its own command", () => {
  const home = tmp();
  writeState(home, { changed: [A], unverified: true });
  assert.match(stop(home).reason, /not piped|its own command/u);
});

// Catches: a check that a || in front of it lets the shell skip. Exit 0 then proves nothing.
test("a check that may never have run does not clear unverified", () => {
  for (const command of [
    "true || npm test",
    "make build || npm test && echo ok",
    "ls || npm test",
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

// Catches: a check sent to the background, whose exit code the command never reports.
test("a check run in the background does not clear unverified", () => {
  for (const command of ["npm test & wait", "npm test &"]) {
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

// Catches: a check started with the Bash tool's own background option. The event reports
// the launch, not the result, so the test may still be running or may fail later.
test("a check launched with run_in_background does not clear unverified", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"));
  dispatch(
    "PostToolUse",
    {
      ...bashOk,
      session_id: SESSION,
      cwd: repo,
      tool_input: { command: "npm test", run_in_background: true },
      tool_response: { ...bashOk.tool_response, backgroundTaskId: "b123" },
    },
    home
  );
  assert.deepEqual(
    [readState(home).unverified, readState(home).lastCheck],
    [true, null]
  );
});

// Catches: a redirect such as 2>&1 being read as a background operator, so a plain check stops counting.
test("a check with redirects still counts", () => {
  for (const command of [
    "npm test 2>&1",
    "npm test &> out.log",
    "npm test > out.log 2>&1 && echo ok",
  ]) {
    const home = tmp();
    edit(home, nodePath.join(repo, "src", "a.ts"));
    bash(home, command);
    assert.equal(readState(home).unverified, false, command);
  }
});

// Catches: a negated check. "! npm test" exits 0 exactly when the tests fail.
test("a negated check does not clear unverified", () => {
  for (const command of ["! npm test", "cd app && ! npm test"]) {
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

// Catches: installing a test or lint tool being taken for running it.
test("installing a check tool is not a check", () => {
  for (const command of [
    "npm install --save-dev eslint",
    "npm i -D jest",
    "pnpm add -D vitest",
    "yarn add jest",
    "pip install pytest",
    "brew install golangci-lint",
    "npm uninstall eslint",
    "cargo install cargo-test-helper",
    "go get example.com/lint",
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

test("an install followed by a real check still counts", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"));
  bash(home, "npm install && npm test");
  assert.equal(readState(home).unverified, false);
});

test("a pattern from .agenticdaddy.json checks counts as a check", () => {
  const own = gitRepo();
  write(
    nodePath.join(own, ".agenticdaddy.json"),
    JSON.stringify({ checks: ["make verify-all"] })
  );
  const home = tmp();
  bash(home, "make verify-all", 0, nodePath.join(own, "src"));
  assert.deepEqual(readState(home).lastCheck, {
    command: "make verify-all",
    exit: 0,
  });
  const other = tmp();
  bash(other, "make verify-all", 0, repo);
  assert.equal(
    readState(other),
    null,
    "the pattern belongs to the repo that declares it"
  );
});

// ad.mjs red exits 0 when the check failed. Catches: that reading as a passed check.
test("a Bash command that runs ad.mjs red from a path that holds the word test does not clear unverified", () => {
  for (const command of [
    "/Users/dev/test/plugin/bin/ad.mjs red T1",
    'node "/Users/dev/tests/plugin/bin/ad.mjs" done T2',
    'ad.mjs note "run the test again"',
  ]) {
    const home = tmp();
    edit(home, nodePath.join(repo, "src", "a.ts"));
    bash(home, command);
    const s = readState(home);
    assert.deepEqual([command, s.unverified, s.checks], [command, true, []]);
  }
  // A real check joined to it still counts.
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"));
  bash(home, "/Users/dev/test/plugin/bin/ad.mjs note x && npm test");
  assert.equal(readState(home).unverified, false);
});

// The entry is ad.ts since the TypeScript port; the test above keeps ad.mjs for old records.
// Catches: runsAd knowing only the old name, so ad.ts red reads as a passed check.
test("a Bash command that runs ad.ts red from a path that holds the word test does not clear unverified", () => {
  for (const command of [
    "/Users/dev/test/plugin/bin/ad.ts red T1",
    'node "/Users/dev/tests/plugin/bin/ad.ts" done T2',
    'ad.ts note "run the test again"',
  ]) {
    const home = tmp();
    edit(home, nodePath.join(repo, "src", "a.ts"));
    bash(home, command);
    const s = readState(home);
    assert.deepEqual([command, s.unverified, s.checks], [command, true, []]);
  }
  // A file whose name only ends in ad.ts is no entry, and a real check joined to the entry still counts.
  for (const command of [
    "node /Users/dev/test/bad.ts",
    "/Users/dev/test/plugin/bin/ad.ts note x && npm test",
  ]) {
    const home = tmp();
    edit(home, nodePath.join(repo, "src", "a.ts"));
    bash(home, command);
    assert.equal(readState(home).unverified, false, command);
  }
});

// Seen live in phase 7: an apostrophe in the plan's text made the rest of it one segment that holds
// "node --test". Catches: writing a plan, a note or a file taken for a check that passed.
test("the text of a heredoc is no check, and a check beside one still is", () => {
  for (const command of [
    "ad.mjs plan new --size small <<'PLAN'\n  Change: end the user's sessions.\n  Check: node --test test/a.test.mjs\nPLAN",
    "ad.mjs note --save <<'AD_SAVE'\nnpm test\nAD_SAVE",
    'cat > run.sh <<-"END" && chmod +x run.sh\n\tnpm test\n\tEND',
  ]) {
    const home = tmp();
    edit(home, nodePath.join(repo, "src", "a.ts"));
    bash(home, command);
    assert.deepEqual(
      [readState(home).unverified, readState(home).checks],
      [true, []],
      command
    );
  }
  for (const command of [
    "cat > a.txt <<'E'\nit's text\nE\nnpm test",
    "cat <<E && npm test\nx\nE",
  ]) {
    const home = tmp();
    edit(home, nodePath.join(repo, "src", "a.ts"));
    bash(home, command);
    assert.equal(readState(home).unverified, false, command);
  }
});

test("an interrupted check is not recorded as a failure", () => {
  const home = tmp();
  dispatch(
    "PostToolUseFailure",
    {
      ...bashFail,
      session_id: SESSION,
      cwd: repo,
      tool_input: { command: "npm test" },
      error: "interrupted",
      is_interrupt: true,
    },
    home
  );
  assert.equal(readState(home), null);
});

test("malformed input exits 0 with no output", () => {
  for (const input of [
    "{bad",
    JSON.stringify({ ...editEvent, tool_input: null }),
    JSON.stringify({ ...editEvent, session_id: "../../x" }),
  ]) {
    const r = dispatch("PostToolUse", input, tmp());
    assert.deepEqual([r.status, r.stdout], [0, ""]);
  }
});

// In minimal only the ledger part of edits runs (Fontez, answer B): it records the edit, and the rest
// of minimal is in ledger-minimal.test.ts.
test("edits in the minimal profile records the edit for the ledger", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"), "Edit", {
    AGENTICDADDY_PROFILE: "minimal",
  });
  assert.equal(readState(home).isEditLogged, true);
});

// --- verify ---

const A = nodePath.join(repo, "src", "a.ts");

test("blocks when unverified, reason lists changed files and checks", () => {
  const own = gitRepo();
  write(
    nodePath.join(own, ".agenticdaddy.json"),
    JSON.stringify({ checks: ["make verify-all"] })
  );
  const home = tmp();
  writeState(home, {
    changed: [nodePath.join(own, "src", "a.ts")],
    unverified: true,
    checks: [{ command: "npm test", exit: 0 }],
  });
  const out = stop(home, {}, { cwd: own });
  assert.equal(out.decision, "block");
  for (const want of [
    nodePath.join(own, "src", "a.ts"),
    "make verify-all",
    "npm test",
  ]) {
    assert.ok(out.reason.includes(want), want);
  }
});

// Catches: a failing check followed by "done".
// Catches: the Stop hook naming a command that isn't there, or not naming the one that is.
test("the block reason names /ad:verify when the skill exists", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"));
  const withSkill = tmp();
  write(
    nodePath.join(withSkill, "skills", "verify", "SKILL.md"),
    "---\nname: verify\ndescription: Use when work needs proof.\n---\n"
  );
  assert.match(
    stop(home, { CLAUDE_PLUGIN_ROOT: withSkill }).reason,
    /^Use \/ad:verify\.$/mu
  );
  // The plugin as shipped has the skill.
  assert.match(stop(home).reason, /^Use \/ad:verify\.$/mu);
});

test("the block reason does not name /ad:verify when the plugin has no verify skill", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"));
  const bare = tmp();
  write(
    nodePath.join(bare, "skills", "plan", "SKILL.md"),
    "---\nname: plan\ndescription: Use when planning.\n---\n"
  );
  const { reason } = stop(home, { CLAUDE_PLUGIN_ROOT: bare });
  assert.equal(/\/ad:/u.test(reason), false);
  assert.match(reason, /Run a check, read its output/u);
});

test("blocks when the last check exited 1", () => {
  const home = tmp();
  writeState(home, {
    changed: [A],
    unverified: false,
    lastCheck: { command: "npm test", exit: 1 },
  });
  const out = stop(home);
  assert.equal(out.decision, "block");
  assert.match(out.reason, /npm test.*exit(?:ed)? 1/u);
});

// Catches: a block loop.
test("lets the stop through when stop_hook_active is true and adds one note", () => {
  const home = tmp();
  writeState(home, { changed: [A], unverified: true });
  assert.equal(stop(home, {}, { stop_hook_active: true }), null);
  const { notes } = readState(home);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /stopped with unchecked edits/u);
  assert.equal(readState(home).unverified, true);
});

// Catches: a block after a passing check.
test("silent when verified", () => {
  const home = tmp();
  writeState(home, {
    changed: [A],
    unverified: false,
    lastCheck: { command: "npm test", exit: 0 },
  });
  assert.equal(stop(home), null);
  assert.equal(stop(tmp()), null, "a session with no state");
});

test("silent when only Markdown changed", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "README.md"));
  assert.equal(stop(home), null);
});

test("silent in the minimal profile", () => {
  const home = tmp();
  writeState(home, { changed: [A], unverified: true });
  assert.equal(stop(home, { AGENTICDADDY_PROFILE: "minimal" }), null);
});

test("the Stop registration for save does not run verify", () => {
  const home = tmp();
  writeState(home, { changed: [A], unverified: true });
  const r = dispatch(
    ["Stop", "save"],
    { ...stopEvent, session_id: SESSION, cwd: repo },
    home
  );
  assert.equal(r.stdout, "");
});

test("observe: verify with unverified state lets the stop through and logs it", () => {
  const home = tmp();
  writeState(home, { changed: [A], unverified: true });
  assert.equal(stop(home, { AGENTICDADDY_PROFILE: "observe" }), null);
  const lines = readFileSync(
    nodePath.join(home, ".claude", "agenticdaddy", "observe.jsonl"),
    "utf-8"
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(lines.length, 1);
  assert.deepEqual(
    [lines[0].rule, lines[0].would, lines[0].session],
    ["verify", "block", SESSION]
  );
});

// Catches: observe changing what edits records.
test("observe: edits still records changes", () => {
  const home = tmp();
  edit(home, A, "Edit", { AGENTICDADDY_PROFILE: "observe" });
  assert.equal(readState(home).unverified, true);
});

// --- phase 3, T2: `edited`, the list /ad:git stages from ---

// Catches: a Markdown file the session wrote missing from the list /ad:git stages,
// and a Markdown edit setting unverified, which would make the Stop hook block a docs-only session.
test("an edit to README.md is in edited, is not in changed, and leaves unverified false", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "README.md"));
  const s = readState(home);
  assert.deepEqual(
    [s.edited, s.changed, s.unverified],
    [[nodePath.join(repo, "README.md")], [], false]
  );
});

test("an edit to src/a.ts is in edited and in changed, and sets unverified", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"));
  const s = readState(home);
  assert.deepEqual(
    [s.edited, s.changed, s.unverified],
    [
      [nodePath.join(repo, "src", "a.ts")],
      [nodePath.join(repo, "src", "a.ts")],
      true,
    ]
  );
});

test("a file outside any git repo is in neither list", () => {
  const home = tmp();
  edit(home, nodePath.join(tmp(), "vault", "script.py"));
  edit(home, nodePath.join(tmp(), "vault", "notes.md"));
  assert.equal(existsSync(statePath(home)), false);
});

test("the same path edited twice is listed once in edited", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "README.md"));
  edit(home, nodePath.join(repo, "src", "a.ts"));
  edit(home, nodePath.join(repo, "README.md"), "Write");
  assert.deepEqual(readState(home).edited, [
    nodePath.join(repo, "README.md"),
    nodePath.join(repo, "src", "a.ts"),
  ]);
});

test("a Stop after a Markdown-only session is not blocked", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "README.md"));
  edit(home, nodePath.join(repo, "docs", "guide.md"), "Write");
  assert.equal(readState(home).edited.length, 2);
  assert.equal(stop(home), null);
});

// Catches: a Markdown edit after a code edit clearing the flag the code edit set.
test("a Markdown edit after a code edit leaves unverified set", () => {
  const home = tmp();
  edit(home, nodePath.join(repo, "src", "a.ts"));
  edit(home, nodePath.join(repo, "README.md"));
  const s = readState(home);
  assert.deepEqual(
    [s.changed, s.unverified],
    [[nodePath.join(repo, "src", "a.ts")], true]
  );
});

// --- a secret in the command of a check (security faults, 19 December) ---

// Catches: the value of a token typed in front of a check, or given to it, kept in the state or the log of observe.
test("a secret in the command of a check is in no file the hooks write, and the check still counts", () => {
  const SECRET = "correcthorsebattery";
  const commands = [
    `API_TOKEN=${SECRET} npm test`,
    `npm test -- --token ${SECRET}`,
    `npm test --token=${SECRET}`,
    `curl -H "X-API-Key: ${SECRET}" localhost && npm test`,
    `DATABASE_URL=postgres://app:${SECRET}@db/main npm test`,
    `sh -c 'API_TOKEN=${SECRET} npm test'`,
  ];
  for (const command of commands) {
    const home = tmp();
    const extra = { AGENTICDADDY_PROFILE: "observe" };
    edit(home, A);
    bash(home, command);
    assert.deepEqual(
      [readState(home).unverified, readState(home).checks.length],
      [false, 1],
      command
    );
    bash(home, command, 1);
    assert.equal(readState(home).lastCheck.exit, 1, command);
    assert.equal(stop(home, extra), null);
    dispatch(
      ["Stop", "save"],
      { ...stopEvent, session_id: SESSION, cwd: repo },
      home,
      extra
    );
    const kept = filesUnder(nodePath.join(home, ".claude"));
    assert.ok(
      kept.some(([name]) => name.endsWith("observe.jsonl")) &&
        kept.some(([name]) => name.includes("sessions")),
      command
    );
    for (const [name, text] of kept) {
      assert.equal(text.includes(SECRET), false, `${name}: ${command}`);
    }
    assert.ok(
      readState(home).checks.every(
        (check: { command: string }) =>
          check.command.includes("npm test") &&
          check.command.includes("[masked]")
      ),
      command
    );
    const { reason } = stop(home);
    assert.ok(reason.includes("npm test") && !reason.includes(SECRET), command);
  }
});

// Catches: a state written before the fix, or a check named in the repo, copied unmasked into observe.jsonl.
test("a command from an older state or from .agenticdaddy.json is masked in what verify says and logs", () => {
  const home = tmp();
  const own = gitRepo();
  write(
    nodePath.join(own, ".agenticdaddy.json"),
    JSON.stringify({ checks: ["make check --token correcthorse"] })
  );
  const old = { command: "API_TOKEN=batterystaple npm test", exit: 1 };
  writeState(home, {
    changed: [A],
    unverified: true,
    lastCheck: old,
    checks: [old],
  });
  const { reason } = stop(home, {}, { cwd: own });
  assert.equal(
    stop(home, { AGENTICDADDY_PROFILE: "observe" }, { cwd: own }),
    null
  );
  for (const text of [
    reason,
    readFileSync(
      nodePath.join(home, ".claude", "agenticdaddy", "observe.jsonl"),
      "utf-8"
    ),
  ]) {
    assert.ok(
      text.includes("make check --token [masked]") &&
        text.includes("API_TOKEN=[masked] npm test"),
      text
    );
    assert.equal(/correcthorse|batterystaple/u.test(text), false);
  }
});
