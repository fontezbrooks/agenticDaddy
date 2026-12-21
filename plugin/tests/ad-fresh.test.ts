// Tests for `ad.ts fresh` (spec "Fresh branch at start", FB1 to FB8). Every test runs the real command
// against a local bare repository as `origin`, over file://, with an empty temporary HOME. No network,
// no money. The edge cases, the failures and what review found are in ad-fresh-2.test.ts.
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import {
  commitFile,
  clone,
  makeOrigin,
  advance,
  head,
  tree,
  fresh,
  isMerging,
  gitStatus,
  conflicted,
} from "./ad-fresh-run.ts";
import { git, tmp, write, writeState } from "./helpers.ts";

// --- FB1: fast-forward ---

// Catches: a new branch that is left behind, or one that gets a merge commit it does not need.
test("FB1: a clean branch with no commits of its own is fast-forwarded to origin/main", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const tip = advance(origin, 2);
  const { last } = fresh(work);
  assert.equal(head(work), tip);
  assert.equal(
    last,
    `Fresh: "feat", was 2 behind "origin/main": fast-forwarded.`
  );
});

// Catches: a local main that is only behind and is left there (the 42 behind of the spec).
test("FB1: a clean local main that is only behind is fast-forwarded", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  const tip = advance(origin, 3);
  const { last } = fresh(work);
  assert.equal(head(work), tip);
  assert.equal(
    last,
    `Fresh: "main", was 3 behind "origin/main": fast-forwarded.`
  );
});

// --- FB2: merge ---

// Catches: a rebase in place of a merge (own commit ids change, so a forced push would follow).
test("FB2: a clean branch with commits of its own gets a merge commit, and its own commit ids stay", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const pushed = commitFile(work, "src/b.ts", "export const b = 2;\n");
  git(work, "push", "-q", "origin", "feat");
  const local = commitFile(work, "src/c.ts", "export const c = 3;\n");
  const tip = advance(origin, 2);
  const { last } = fresh(work);
  assert.equal(last, `Fresh: "feat", was 2 behind "origin/main": merged.`);
  assert.equal(git(work, "rev-parse", "HEAD^1").trim(), local);
  assert.equal(git(work, "rev-parse", "HEAD^2").trim(), tip);
  assert.equal(git(work, "rev-parse", "HEAD^1^1").trim(), pushed);
  assert.equal(git(work, "status", "--porcelain").trim(), "");
});

// --- FB3: a merge or rebase in progress ---

// Catches: an abort or a move that ends somebody's merge.
test("FB3: a merge in progress is left alone: nothing moved, nothing aborted", () => {
  const { origin, work } = conflicted();
  assert.notEqual(gitStatus(work, "merge", "origin/main"), 0);
  assert.equal(isMerging(work), true);
  advance(origin, 1);
  const before = [head(work), tree(work)];
  const { last } = fresh(work);
  assert.equal(
    last,
    "Fresh: a merge or rebase is in progress; nothing was moved."
  );
  assert.equal(isMerging(work), true);
  assert.deepEqual([head(work), tree(work)], before);
});

// Catches: a rebase in progress that the command does not see.
test("FB3: a rebase in progress is left alone: nothing moved, nothing aborted", () => {
  const { work } = conflicted();
  assert.notEqual(gitStatus(work, "rebase", "origin/main"), 0);
  const rebaseDir = nodePath.join(work, ".git", "rebase-merge");
  assert.equal(existsSync(rebaseDir), true);
  const before = tree(work);
  const { last } = fresh(work);
  assert.equal(
    last,
    "Fresh: a merge or rebase is in progress; nothing was moved."
  );
  assert.equal(existsSync(rebaseDir), true);
  assert.deepEqual(tree(work), before);
});

// --- FB4: a tree with changes ---

// Catches: a stash, a checkout or a merge over a person's unsaved work.
test("FB4: a tree with changes in tracked files is never moved, every file stays, and the count is given", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  write(nodePath.join(work, "src/a.ts"), "export const a = 'unsaved';\n");
  write(nodePath.join(work, "src/new.ts"), "staged\n");
  git(work, "add", "src/new.ts");
  write(nodePath.join(work, "notes.txt"), "untracked\n");
  advance(origin, 2);
  const before = [head(work), tree(work)];
  const { last } = fresh(work);
  assert.deepEqual([head(work), tree(work)], before);
  assert.equal(
    last,
    `Fresh: "feat" is 2 behind "origin/main". Tracked files have changes, so nothing was moved. Commit them, then run ad.ts fresh again.`
  );
  assert.equal(git(work, "stash", "list").trim(), "", "nothing was put aside");
});

// Catches: untracked files counted as changes, which would hold every branch back.
test("FB4: untracked files alone do not hold a branch back", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  write(nodePath.join(work, "notes.txt"), "untracked\n");
  const tip = advance(origin, 1);
  const { last } = fresh(work);
  assert.equal(head(work), tip);
  assert.equal(
    last,
    `Fresh: "main", was 1 behind "origin/main": fast-forwarded.`
  );
  assert.equal(
    readFileSync(nodePath.join(work, "notes.txt"), "utf-8"),
    "untracked\n"
  );
});

// --- FB5: a conflict ---

// Catches: a conflict left in the tree, an exit code that stops a skill, or files in conflict not named.
test("FB5: a conflict leaves the branch and the tree as before, exits 0, names the files and ends with left as it was", () => {
  const { work, own } = conflicted();
  const before = tree(work);
  const { last } = fresh(work);
  assert.equal(head(work), own);
  assert.equal(isMerging(work), false);
  assert.deepEqual(tree(work), before);
  assert.equal(git(work, "status", "--porcelain").trim(), "");
  assert.equal(
    last,
    `Fresh: "feat", was 1 behind "origin/main": left as it was (a conflict in "src/a.ts").`
  );
});

// Catches: a fast-forward that git refuses (untracked files in the way) reported as done, or a partial move.
test("FB5: untracked files that a fast-forward would overwrite: nothing moved, reported as left as it was", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  advance(origin, 1, () => "src/new.ts");
  write(nodePath.join(work, "src/new.ts"), "mine\n");
  const before = [head(work), tree(work)];
  const { last } = fresh(work);
  assert.deepEqual([head(work), tree(work)], before);
  assert.match(
    last,
    /^Fresh: "main", was 1 behind "origin\/main": left as it was \(.*src\/new\.ts.*\)\.$/u
  );
});

// Catches: a merge that git refuses before it starts (untracked files in the way) reported as merged.
test("FB5: untracked files that a merge would overwrite: nothing moved, nothing to abort", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const own = commitFile(work, "src/b.ts", "b\n");
  advance(origin, 1, () => "src/new.ts");
  write(nodePath.join(work, "src/new.ts"), "mine\n");
  const before = tree(work);
  const { last } = fresh(work);
  assert.equal(head(work), own);
  assert.deepEqual(tree(work), before);
  assert.equal(isMerging(work), false);
  assert.match(
    last,
    /^Fresh: "feat", was 1 behind "origin\/main": left as it was \(.*src\/new\.ts.*\)\.$/u
  );
});

// --- FB6: the fetch fails ---

// Catches: a failed fetch that stops the work, exits non-zero, or moves the branch on old refs.
test("FB6: a fetch that fails exits 0, moves nothing and says so", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "remote", "set-url", "origin", `file://${tmp()}/gone.git`);
  const before = head(work);
  const { last } = fresh(work);
  assert.equal(head(work), before);
  assert.match(
    last,
    /^Fresh: fetch failed \(.+\)\. Working on what is here\.$/u
  );
});

// A stand-in for git-upload-pack: it writes what GIT_TERMINAL_PROMPT was, then hangs for `seconds`.
const hangingUploadPack = (seconds: number) => {
  const dir = tmp("ad-hang-");
  const seen = nodePath.join(dir, "prompt.txt");
  const script = write(
    nodePath.join(dir, "upload-pack.sh"),
    `#!/bin/sh\nprintf '%s' "$GIT_TERMINAL_PROMPT" > '${seen}'\nexec sleep ${seconds}\n`
  );
  chmodSync(script, 0o755);
  return { script, seen };
};

// Catches: a fetch with no time limit, which holds a verb up for as long as the remote hangs.
test("FB6: a fetch that runs out of time exits 0 within the limit, moves nothing and says so", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  const { script } = hangingUploadPack(3);
  git(work, "config", "remote.origin.uploadpack", script);
  const before = head(work);
  const started = Date.now();
  const { last } = fresh(work, {
    extra: { AGENTICDADDY_FRESH_TIMEOUT_MS: "500" },
  });
  assert.ok(Date.now() - started < 2500, `took ${Date.now() - started} ms`);
  assert.equal(head(work), before);
  assert.match(
    last,
    /^Fresh: fetch failed \(.+\)\. Working on what is here\.$/u
  );
});

// Catches: a fetch that may stop to ask for a login, and waits for an answer nobody gives.
test("FB6: the fetch runs with GIT_TERMINAL_PROMPT=0", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  const { script, seen } = hangingUploadPack(0);
  git(work, "config", "remote.origin.uploadpack", script);
  fresh(work, { extra: { GIT_TERMINAL_PROMPT: "1" } });
  assert.equal(readFileSync(seen, "utf-8"), "0");
});

// --- FB7: the default branch ---

// Catches: a merge into main, or a rebase of it.
test("FB7: the default branch with commits of its own is never rewritten or merged into", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  const own = commitFile(work, "src/b.ts", "b\n");
  advance(origin, 1);
  const before = tree(work);
  const { last } = fresh(work);
  assert.equal(head(work), own);
  assert.deepEqual(tree(work), before);
  assert.equal(
    last,
    `Fresh: "main", was 1 behind "origin/main": left as it was ("main" has commits of its own, and the default branch is never merged into).`
  );
});

// --- FB8: profiles ---

const observeLines = (home: string): Record<string, unknown>[] => {
  const file = nodePath.join(home, ".claude", "agenticdaddy", "observe.jsonl");
  return existsSync(file)
    ? readFileSync(file, "utf-8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];
};

const withoutTime = ({ at, ...rest }: Record<string, unknown>) => {
  assert.equal(typeof at, "string");
  return rest;
};

// Catches: observe moving a branch, or leaving no trace of what it would have done.
test("FB8: in observe, set by the session's hooks, nothing moves and one line goes to observe.jsonl", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const home = tmp();
  writeState(home, { setup: { profile: "observe", off: [] } });
  advance(origin, 2);
  const before = head(work);
  const { last } = fresh(work, { home, extra: { AGENTICDADDY_PROFILE: "" } });
  assert.equal(head(work), before);
  assert.equal(
    last,
    `Fresh: "feat", was 2 behind "origin/main": left as it was (profile observe: it would have fast-forwarded).`
  );
  assert.deepEqual(observeLines(home).map(withoutTime), [
    {
      session: "test-session-1",
      rule: "fresh",
      would: "fast-forward",
      behind: 2,
    },
  ]);
});

// Catches: observe that logs a fast-forward where a merge would have been made.
test("FB8: in observe from the environment, a branch with commits of its own logs would merge", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const own = commitFile(work, "src/b.ts", "b\n");
  const home = tmp();
  advance(origin, 1);
  const { last } = fresh(work, {
    home,
    extra: { AGENTICDADDY_PROFILE: "observe" },
  });
  assert.equal(head(work), own);
  assert.equal(
    last,
    `Fresh: "feat", was 1 behind "origin/main": left as it was (profile observe: it would have merged).`
  );
  assert.deepEqual(
    observeLines(home).map((entry) => {
      const { would, behind, rule } = withoutTime(entry);
      return { would, behind, rule };
    }),
    [{ rule: "fresh", would: "merge", behind: 1 }]
  );
});

// Catches: the recorded profile of the session losing to a variable in front of the command.
test("FB8: the profile the session's hooks recorded wins over the environment", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  const home = tmp();
  writeState(home, { setup: { profile: "minimal", off: [] } });
  advance(origin, 1);
  const before = head(work);
  const { last } = fresh(work, {
    home,
    extra: { AGENTICDADDY_PROFILE: "standard" },
  });
  assert.equal(head(work), before);
  assert.match(last, /\(profile minimal: /u);
});

// Catches: minimal moving a branch, or writing to the observe log.
test("FB8: in minimal nothing moves and nothing is written to observe.jsonl", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  const home = tmp();
  advance(origin, 1);
  const before = head(work);
  const { last } = fresh(work, {
    home,
    extra: { AGENTICDADDY_PROFILE: "minimal" },
  });
  assert.equal(head(work), before);
  assert.equal(
    last,
    `Fresh: "main", was 1 behind "origin/main": left as it was (profile minimal: it would have fast-forwarded).`
  );
  assert.deepEqual(observeLines(home), []);
});
