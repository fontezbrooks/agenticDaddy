// Tests for the due mark a merge in a session writes (spec "Index on first run", F9, Q7): the edits
// rule reads a Bash call that ran `gh pr merge` and exited 0, and marks the map of the repository due.
// The rule reads the event only; no gh runs.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { mapPlace } from "../hooks/lib/index-map.ts";
import {
  SESSION,
  dispatch,
  fixture,
  git,
  gitRepo,
  must,
  tmp,
} from "./helpers.ts";
import type { Run } from "./helpers.ts";

const bashOk = fixture("PostToolUse/bash-exit0.json");
const bashFail = fixture("PostToolUseFailure/bash-exit1.json");
const TODAY = new Date().toISOString().slice(0, 10);

interface Ran {
  readonly exit?: number;
  readonly cwd?: string;
  readonly background?: boolean;
}

// One Bash call through the dispatcher, and the mark it left in the repository, or null.
const ran = (
  command: string,
  { exit = 0, cwd = gitRepo(), background = false }: Ran = {}
) => {
  const home = tmp();
  const event =
    exit === 0
      ? { ...bashOk, tool_input: { command, run_in_background: background } }
      : { ...bashFail, tool_input: { command }, error: `Exit code ${exit}` };
  const r: Run = dispatch(
    exit === 0 ? "PostToolUse" : "PostToolUseFailure",
    { ...event, session_id: SESSION, cwd },
    home
  );
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
  const place = mapPlace(cwd, { HOME: home });
  return place && existsSync(place.due)
    ? readFileSync(place.due, "utf-8")
    : null;
};

// Catches: a merge in a session that leaves no mark, or one that names another commit or reason.
test("F9: gh pr merge 41 --squash that exits 0 writes the mark: today, pending on origin's commit before the merge, pull request 41 merged", () => {
  const cwd = gitRepo();
  const head = git(cwd, "rev-parse", "HEAD").trim();
  assert.equal(
    ran("gh pr merge 41 --squash", { cwd }),
    `${TODAY} pending:${head} pull request 41 merged\n`
  );
});

// Catches: the reason lost for a URL, the current branch's pull request, or a wrapper in front.
test("F9: a URL, no number and a wrapper in front each write the mark", () => {
  const cases: readonly (readonly [string, string])[] = [
    [
      "gh pr merge https://github.com/o/r/pull/12 --merge",
      "pull request 12 merged",
    ],
    ["gh pr merge --squash --delete-branch", "a pull request merged"],
    ["timeout 60 gh pr merge 5 --rebase && git pull", "pull request 5 merged"],
  ];
  for (const [command, why] of cases) {
    assert.match(
      must(ran(command), command),
      new RegExp(` ${why}\\n$`, "u"),
      command
    );
  }
});

// Catches: a mark for a merge that failed, never ran, or only set auto-merge or another repository.
test("F9: no mark from exit 1, gh pr view, || true, ; echo, --auto, -R, a cd before it, a background run, or outside a repository", () => {
  assert.equal(ran("gh pr merge 41 --squash", { exit: 1 }), null);
  for (const command of [
    "gh pr view 41",
    "gh pr merge 41 || true",
    "true || gh pr merge 41",
    "gh pr merge 41; echo done",
    "gh pr merge 41 | tail -1",
    "gh pr merge --auto 41 --squash",
    "gh pr merge 41 --disable-auto",
    "gh pr merge -R owner/other 41",
    "gh pr merge --repo=owner/other 41",
    "cd ../other && gh pr merge 41",
    "echo gh pr merge 41",
  ]) {
    assert.equal(ran(command), null, command);
  }
  assert.equal(ran("gh pr merge 41", { background: true }), null);
  assert.equal(ran("gh pr merge 41", { cwd: tmp() }), null);
});
