import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  read,
  update,
  kind,
  gitInfo,
  project,
  currentSessionId,
} from "../hooks/lib/state.ts";
import {
  tmp,
  gitRepo,
  git,
  write,
  writeState,
  dispatch,
  fixture,
  SESSION,
} from "./helpers.ts";

const withHome = <T>(fn: (home: string) => T): T => {
  const before = process.env.HOME;
  const home = tmp();
  process.env.HOME = home;
  try {
    return fn(home);
  } finally {
    process.env.HOME = before;
  }
};

// Catches: a crafted session id writing outside the state folder.
test("refuses a session id with a slash or ..", () =>
  withHome((home) => {
    for (const id of ["../../x", "a/b", "..", "", "a\\b"]) {
      assert.throws(() => update(id, (s) => s), /session id/u);
      assert.throws(() => read(id), /session id/u);
    }
    assert.equal(existsSync(path.join(home, "x.json")), false);
  }));

// Catches: one rule's write erasing a field another rule set.
test("update keeps fields it did not touch", () =>
  withHome(() => {
    update("s1", (s) => ({ ...s, changed: ["/r/a.ts"], unverified: true }));
    update("s1", (s) => ({ ...s, notes: ["n1"] }));
    const s = read("s1");
    assert.deepEqual(
      [s.changed, s.unverified, s.notes],
      [["/r/a.ts"], true, ["n1"]]
    );
  }));

// Catches: a rule crashing on a session's first event.
test("a missing file reads as defaults", () =>
  withHome(() => {
    const s = read("never-written");
    assert.deepEqual(
      [s.changed, s.unverified, s.lastCheck, s.verbs, s.notes, s.activePlan],
      [[], false, null, [], [], null]
    );
  }));

// Catches: a half-written state file after a crash (the write must go through a rename).
test("update leaves no temporary file behind", () =>
  withHome((home) => {
    update("s1", (s) => ({ ...s, notes: ["a"] }));
    assert.deepEqual(
      readdirSync(path.join(home, ".claude", "agenticdaddy", "state")),
      ["s1.json"]
    );
  }));

// Catches: a person at the keyboard being told nobody is there, or the reverse.
test("kind is attended for entrypoint cli with no ORCA variables", () => {
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: "cli" }), "attended");
});

test("kind is headless for claude -p outside Orca", () => {
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }), "headless");
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: "sdk-ts" }), "headless");
  assert.equal(kind({}), "headless");
});

// The values are the ones this Mac's Orca worker session carried (plan, Rulings, question 4).
test("kind is bot for a dispatched Orca worker", () => {
  assert.equal(
    kind({
      CLAUDE_CODE_ENTRYPOINT: "orca",
      ORCA_AGENT_SESSION_ID: "x",
      ORCA_TERMINAL_HANDLE: "structworker_4b041d69",
    }),
    "bot"
  );
});

test("kind is attended for an Orca session that is not a worker", () => {
  assert.equal(
    kind({
      CLAUDE_CODE_ENTRYPOINT: "orca",
      ORCA_AGENT_SESSION_ID: "x",
      ORCA_TERMINAL_HANDLE: "term_1",
    }),
    "attended"
  );
  assert.equal(
    kind({ CLAUDE_CODE_ENTRYPOINT: "cli", ORCA_TERMINAL_HANDLE: "term_1" }),
    "attended"
  );
});

// Catches: a one-shot run taken for a person because the terminal it was typed in belongs to Orca.
test("claude -p in an Orca terminal is headless", () => {
  assert.equal(
    kind({ CLAUDE_CODE_ENTRYPOINT: "sdk-cli", ORCA_TERMINAL_HANDLE: "term_1" }),
    "headless"
  );
  assert.equal(
    kind({
      CLAUDE_CODE_ENTRYPOINT: "sdk-cli",
      ORCA_TERMINAL_HANDLE: "structworker_1",
    }),
    "bot"
  );
});

// The apps a person types in that are no terminal: the VS Code extension, and the Code tab of the
// desktop app, with a Claude account and on a third-party provider.
const APPS = ["claude-vscode", "claude-desktop", "claude-desktop-3p"];

// Catches: a person in the desktop app or VS Code being told nobody is there.
test("kind is attended in the desktop app and the VS Code extension", () => {
  for (const app of APPS) {
    assert.equal(
      kind({ CLAUDE_CODE_ENTRYPOINT: app, CLAUDE_CODE_SESSION_ATTENDED: "1" }),
      "attended",
      app
    );
    assert.equal(
      kind({ CLAUDE_CODE_ENTRYPOINT: app }),
      "attended",
      `${app}, without the undocumented variable`
    );
    assert.equal(
      kind({
        CLAUDE_CODE_ENTRYPOINT: app,
        ORCA_TERMINAL_HANDLE: "structworker_1",
      }),
      "bot",
      app
    );
  }
});

// Catches: a one-shot run taken for a person because it was started from inside an app's session,
// whose entrypoint it inherits. Its plans would wait, and its end would pay for learning.
test("a claude -p or SDK run started from inside an app is headless", () => {
  for (const app of APPS) {
    const nested = {
      CLAUDE_CODE_ENTRYPOINT: app,
      CLAUDE_CODE_SESSION_ATTENDED: "0",
    };
    assert.equal(kind(nested), "headless", app);
    assert.equal(
      kind({ ...nested, ORCA_TERMINAL_HANDLE: "term_1" }),
      "headless",
      "the app was opened from an Orca terminal"
    );
  }
});

// Catches: the variable deciding for Orca or the terminal. With Orca's entrypoint it is 0 whoever is there.
test("CLAUDE_CODE_SESSION_ATTENDED changes nothing outside the apps", () => {
  for (const CLAUDE_CODE_SESSION_ATTENDED of ["0", "1"]) {
    assert.equal(
      kind({
        CLAUDE_CODE_ENTRYPOINT: "orca",
        ORCA_TERMINAL_HANDLE: "term_1",
        CLAUDE_CODE_SESSION_ATTENDED,
      }),
      "attended"
    );
    assert.equal(
      kind({ CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_SESSION_ATTENDED }),
      "attended"
    );
    assert.equal(
      kind({ CLAUDE_CODE_ENTRYPOINT: "sdk-ts", CLAUDE_CODE_SESSION_ATTENDED }),
      "headless"
    );
  }
});

// Catches: a task that runs at night waiting for an answer. The app's own entrypoint is on it too.
test("a run the desktop app starts on a schedule is headless", () => {
  for (const app of ["claude-desktop", "claude-desktop-3p"]) {
    const scheduled = {
      CLAUDE_CODE_ENTRYPOINT: app,
      CLAUDE_CODE_HOST_SCHEDULED_RUN: "1",
      CLAUDE_CODE_SESSION_ATTENDED: "1",
    };
    assert.equal(kind(scheduled), "headless", app);
    assert.equal(
      kind({ ...scheduled, ORCA_TERMINAL_HANDLE: "term_1" }),
      "headless",
      "the app was opened from an Orca terminal"
    );
  }
});

// Catches: any new entrypoint counting as a person. These are in Claude Code's own list.
test("every other entrypoint outside Orca is headless", () => {
  for (const other of [
    "sdk-ts",
    "sdk-py",
    "mcp",
    "claude-code-github-action",
    "local-agent",
    "remote",
    "remote_desktop",
    "remote_mobile",
    "remote_trigger",
    "claude-in-slack",
    "claude-desktop-4p",
  ]) {
    assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: other }), "headless", other);
  }
});

// Catches: a wrong guess with no way to correct it.
test("AGENTICDADDY_KIND overrides detection, and a bad value is ignored", () => {
  assert.equal(
    kind({ CLAUDE_CODE_ENTRYPOINT: "cli", AGENTICDADDY_KIND: "bot" }),
    "bot"
  );
  assert.equal(
    kind({ CLAUDE_CODE_ENTRYPOINT: "cli", AGENTICDADDY_KIND: "robot" }),
    "attended"
  );
});

// Catches: each worktree of one repo getting its own records folder, so load finds nothing.
test("a linked worktree has the main repo's project name and its own root and branch", () => {
  const base = tmp();
  const repo = gitRepo(path.join(base, "mainrepo"));
  const wt = path.join(base, "wt-feature");
  git(repo, "worktree", "add", "-q", "-b", "feat/x", wt);
  assert.deepEqual(gitInfo(path.join(repo, "src")), {
    root: repo,
    project: "mainrepo",
    branch: "main",
  });
  assert.deepEqual(gitInfo(wt), {
    root: wt,
    project: "mainrepo",
    branch: "feat/x",
  });
  assert.equal(project(wt), "mainrepo");
});

test("outside a git repo there is no git info and the project is the folder name", () => {
  const dir = path.join(tmp(), "notes-folder");
  write(path.join(dir, "x.txt"), "x");
  assert.equal(gitInfo(dir), null);
  assert.equal(project(dir), "notes-folder");
});

// Catches: ad.ts writing state under the wrong session, or under "undefined".
test("the CLI session id comes from --session, then CLAUDE_CODE_SESSION_ID, then CLAUDE_SESSION_ID", () => {
  assert.equal(
    currentSessionId(
      { CLAUDE_CODE_SESSION_ID: "code", CLAUDE_SESSION_ID: "old" },
      ["--session", "flag"]
    ),
    "flag"
  );
  assert.equal(
    currentSessionId(
      { CLAUDE_CODE_SESSION_ID: "code", CLAUDE_SESSION_ID: "old" },
      []
    ),
    "code"
  );
  assert.equal(currentSessionId({ CLAUDE_SESSION_ID: "old" }, []), "old");
  assert.equal(currentSessionId({}, []), null);
});

// Phase 3, T2. Catches: a session that was running when the plugin was updated crashing ad.ts changed on a missing list.
test("a state file written before this change reads with edited as an empty list", () =>
  withHome((home) => {
    writeState(
      home,
      { changed: ["/r/a.ts"], unverified: true, notes: ["n1"] },
      "old-session"
    );
    const s = read("old-session");
    assert.deepEqual([s.edited, s.changed, s.notes], [[], ["/r/a.ts"], ["n1"]]);
  }));

// The state file is written by the plugin, but anything can change it on disk. P3 of the port
// spec: a reader that keeps a field of the wrong type.
// Catches: a flag kept as the text "false", which every rule reads as true.
test("a field of the wrong type reads as its default", () =>
  withHome((home) => {
    const defaults = read("never-written");
    writeState(
      home,
      {
        unverified: "false",
        ended: 1,
        isAutomation: "true",
        isEnhancerSent: [],
        isEnhancing: {},
        isCarriedOn: "yes",
        isBrainstorming: 0,
        changed: "src/a.ts",
        notes: [1, 2],
        turn: 5,
      },
      "wrong-types"
    );
    const s = read("wrong-types");
    for (const key of [
      "unverified",
      "ended",
      "isAutomation",
      "isEnhancerSent",
      "isEnhancing",
      "isCarriedOn",
      "isBrainstorming",
      "changed",
      "notes",
      "turn",
    ] as const) {
      assert.deepEqual(s[key], defaults[key], key);
    }
  }));

// Catches: the same through the verify hook: a stop blocked for a check nobody owes.
test("a Stop is not blocked by an unverified flag that is the text false", () => {
  const repo = gitRepo();
  const home = tmp();
  writeState(home, {
    changed: [path.join(repo, "src", "a.ts")],
    unverified: "false",
  });
  const r = dispatch(
    ["Stop", "verify"],
    { ...fixture("Stop/stop.json"), session_id: SESSION, cwd: repo },
    home
  );
  assert.deepEqual([r.status, r.stdout], [0, ""]);
});
