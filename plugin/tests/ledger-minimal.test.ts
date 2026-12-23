// The ledger in the profile minimal (Fontez, answer B, 2026-12-22): a ledger-only part of edits and
// verify runs there, so the outcome ledger gets its check, edit and turn lines too. Nothing else of
// those rules runs in minimal: verify never sends a turn back, prints nothing and leaves no note,
// and edits keeps no merge base and marks no map due.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { rulesFor } from "../hooks/lib/flags.ts";
import { mapPlace } from "../hooks/lib/index-map.ts";
import {
  SESSION,
  dispatch,
  fixture,
  gitRepo,
  readState,
  tmp,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import { eventsOf } from "./ledger-run.ts";

const MINIMAL: Vars = { AGENTICDADDY_PROFILE: "minimal" };
const repo = gitRepo();
const editEvent = fixture("PostToolUse/edit.json");
const bashOk = fixture("PostToolUse/bash-exit0.json");
const bashFail = fixture("PostToolUseFailure/bash-exit1.json");
const bashPre = fixture("PreToolUse/bash.json");
const stopEvent = fixture("Stop/stop.json");

const quiet = (r: { status: number | null; stdout: string }) =>
  assert.deepEqual([r.status, r.stdout], [0, ""]);

const edit = (home: string, extra: Vars = MINIMAL) =>
  quiet(
    dispatch(
      ["PostToolUse", "edits"],
      {
        ...editEvent,
        session_id: SESSION,
        cwd: repo,
        tool_input: {
          ...editEvent.tool_input,
          file_path: path.join(repo, "src", "a.ts"),
        },
      },
      home,
      extra
    )
  );

const bash = (home: string, command: string, exit = 0, extra = MINIMAL) =>
  quiet(
    exit === 0
      ? dispatch(
          ["PostToolUse", "edits"],
          {
            ...bashOk,
            session_id: SESSION,
            cwd: repo,
            tool_input: { command },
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
        )
  );

const stop = (home: string, extra = MINIMAL) => {
  const r = dispatch(
    ["Stop", "enhance", "verify", "tell"],
    { ...stopEvent, session_id: SESSION, cwd: repo },
    home,
    extra
  );
  quiet(r);
};

// Catches: minimal that writes no check, edit or turn line.
test("in minimal an edit, a failed and a passed check and an unchecked stop write their lines", () => {
  const home = tmp();
  edit(home);
  bash(home, "npm test", 2);
  stop(home);
  bash(home, "npm test");
  stop(home);
  assert.deepEqual(
    eventsOf(home).map((line) => [line.event, line.exit, line.reason]),
    [
      ["edit", undefined, undefined],
      ["check", 2, undefined],
      ["turn-let-go", undefined, "minimal"],
      ["check", 0, undefined],
    ]
  );
});

// Catches: a verify that blocks, notes or logs to the observe log in minimal.
test("in minimal verify never sends a turn back, adds no note and writes no observe line", () => {
  const home = tmp();
  edit(home);
  stop(home);
  stop(home);
  assert.deepEqual(readState(home).notes, []);
  assert.equal(
    existsSync(path.join(home, ".claude", "agenticdaddy", "observe.jsonl")),
    false
  );
  assert.equal(eventsOf(home, "turn-let-go").length, 2);
});

// Catches: edits work beyond the ledger in minimal: a merge base kept, or the map marked due.
test("in minimal edits keeps no merge base and marks no map due after gh pr merge", () => {
  assert.deepEqual(rulesFor("PreToolUse", MINIMAL), ["verb", "guard"]);
  const home = tmp();
  quiet(
    dispatch(
      "PreToolUse",
      {
        ...bashPre,
        session_id: SESSION,
        cwd: repo,
        tool_input: { command: "gh pr merge 41 --squash" },
      },
      home,
      MINIMAL
    )
  );
  bash(home, "gh pr merge 41 --squash");
  const place = mapPlace(repo, { HOME: home });
  assert.ok(place);
  assert.equal(existsSync(place.due), false);
  assert.equal(readState(home)?.mergeBase ?? null, null);
});

// Catches: a ledger-only part that a person can't switch off, or one that runs at other events.
test("in minimal edits runs only after a tool call and verify only at Stop, and DISABLED still wins", () => {
  assert.deepEqual(rulesFor("PostToolUse", MINIMAL), ["edits"]);
  assert.deepEqual(rulesFor("PostToolUseFailure", MINIMAL), ["edits"]);
  assert.deepEqual(rulesFor("Stop", MINIMAL, ["enhance", "verify", "tell"]), [
    "verify",
    "tell",
  ]);
  assert.deepEqual(
    rulesFor("PostToolUse", { ...MINIMAL, AGENTICDADDY_DISABLED: "edits" }),
    []
  );
  const home = tmp();
  bash(home, "npm test", 0, { ...MINIMAL, AGENTICDADDY_DISABLED: "edits" });
  assert.deepEqual(eventsOf(home), []);
});

// Catches: standard changed by the minimal part: verify still sends the turn back there.
test("in standard verify still sends the turn back", () => {
  const home = tmp();
  edit(home, {});
  const r = dispatch(
    ["Stop", "enhance", "verify", "tell"],
    { ...stopEvent, session_id: SESSION, cwd: repo },
    home
  );
  assert.match(r.stdout, /"decision":"block"/u);
  assert.deepEqual(
    eventsOf(home).map((line) => line.event),
    ["edit", "turn-sent-back"]
  );
});
