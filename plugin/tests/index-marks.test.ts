// Tests for the due mark a merge in a session writes (spec "Index on first run", F9, Q7): the edits
// rule reads a Bash call that ran `gh pr merge` and exited 0, and marks the map of the repository due.
// The rule reads the event only; no gh runs.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { mapPlace } from "../hooks/lib/index-map.ts";
import {
  SESSION,
  ad,
  dispatch,
  fixture,
  git,
  gitRepo,
  must,
  tmp,
  write,
} from "./helpers.ts";
import type { Run } from "./helpers.ts";

const bashOk = fixture("PostToolUse/bash-exit0.json");
const bashPre = fixture("PreToolUse/bash.json");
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

// Catches: a cd or pushd missed when a redirection stands in front of it, so a merge in another
// folder marks this repository's map due; or a redirection on a command that is no move read as one.
test("F9: a cd or pushd behind leading redirections is a move before the merge; a redirection alone is not", () => {
  for (const command of [
    "2>/dev/null cd /elsewhere && gh pr merge 5",
    ">/dev/null pushd /x && gh pr merge 5",
    "2> /dev/null cd /elsewhere && gh pr merge 5",
  ]) {
    assert.equal(ran(command), null, command);
  }
  for (const command of [
    "gh pr merge 5",
    "echo 2>/dev/null && gh pr merge 5",
    "echo > cd && gh pr merge 5",
  ]) {
    assert.match(
      must(ran(command), command),
      / pull request 5 merged\n$/u,
      command
    );
  }
});

// origin's default branch at `commit`, as a fetch or a pull leaves it.
const originAt = (cwd: string, commit: string): void => {
  git(cwd, "update-ref", "refs/remotes/origin/main", commit);
};

const head = (cwd: string): string => git(cwd, "rev-parse", "HEAD").trim();

// One Bash call of `command` through the dispatcher at `event`, with the id Claude Code gives it.
const call = (
  event: "PreToolUse" | "PostToolUse",
  command: string,
  { cwd, home, id }: { cwd: string; home: string; id: string }
): void => {
  const r = dispatch(
    event,
    {
      ...(event === "PreToolUse" ? bashPre : bashOk),
      session_id: SESSION,
      cwd,
      tool_input: { command },
      tool_use_id: id,
    },
    home
  );
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
};

// A pull in the merge's own command: origin moves while the command runs.
const mergeAndPull = (id: string, postId = id) => {
  const [cwd, home] = [gitRepo(), tmp()];
  const before = head(cwd);
  originAt(cwd, before);
  const command = "gh pr merge 5 --squash && git pull";
  call("PreToolUse", command, { cwd, home, id });
  write(`${cwd}/merged.txt`, "merged\n");
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", "merged");
  const after = head(cwd);
  originAt(cwd, after);
  call("PostToolUse", command, { cwd, home, id: postId });
  const { due } = must(mapPlace(cwd, { HOME: home }), "the map's place");
  return { cwd, home, before, after, due };
};

// Catches: origin read only after the command, so a pull in it marks the merged tip as pending,
// and no look settles it until the default branch moves again. Found on 55dd03e by Codex.
test("F9: gh pr merge && git pull in one command marks origin's commit from before the command, and the next look settles it", () => {
  const { cwd, home, before, after, due } = mergeAndPull("toolu_merge");
  assert.equal(
    readFileSync(due, "utf-8"),
    `${TODAY} pending:${before} pull request 5 merged\n`
  );
  const look = ad(["index"], { cwd, home });
  assert.equal(look.status, 0, look.stderr);
  assert.equal(
    readFileSync(due, "utf-8"),
    `${TODAY} ${after} pull request 5 merged\n`
  );
});

// Catches: a commit kept at the start of one call used for the end of another.
test("F9: origin's commit kept for one call is not used for a call with another id", () => {
  const { before, after, due } = mergeAndPull("toolu_one", "toolu_two");
  assert.notEqual(before, after);
  assert.equal(
    readFileSync(due, "utf-8"),
    `${TODAY} pending:${after} pull request 5 merged\n`
  );
});
