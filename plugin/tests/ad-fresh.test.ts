// Tests for `ad.ts fresh` (spec "Fresh branch at start", FB1 to FB8, its edge cases and failures).
// Every test runs the real command against a local bare repository as `origin`, over file://, with an
// empty temporary HOME. No network, no money.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import { ad, git, must, snapshot, tmp, write, writeState } from "./helpers.ts";
import type { Run } from "./helpers.ts";

const FIRST = "export const a = 1;\n";

const commitFile = (
  dir: string,
  relative: string,
  text: string,
  message = `change ${relative}`
): string => {
  write(nodePath.join(dir, relative), text);
  git(dir, "add", "--", relative);
  git(dir, "commit", "-qm", message);
  return git(dir, "rev-parse", "HEAD").trim();
};

// A clone of `origin` in `dir`, with a name and an email of its own: a merge commit needs them, and
// the temporary HOME has none.
const clone = (origin: string, dir = tmp("ad-work-")): string => {
  git(dir, "clone", "-q", `file://${origin}`, ".");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "user.email", "t@example.com");
  return dir;
};

// A bare repository whose main holds one commit, and whose HEAD names main.
const makeOrigin = (): string => {
  const origin = tmp("ad-origin-");
  git(origin, "init", "-q", "--bare", "-b", "main");
  const seed = clone(origin, tmp("ad-seed-"));
  commitFile(seed, "src/a.ts", FIRST, "init");
  git(seed, "push", "-q", "origin", "main");
  return origin;
};

// Somebody else pushes `count` commits to origin's main. Returns the new tip.
const advance = (
  origin: string,
  count: number,
  file = (i: number) => `up/${i}.txt`
): string => {
  const other = clone(origin);
  let tip = "";
  for (let i = 0; i < count; i += 1) {
    tip = commitFile(other, file(i), `${i} ${other}\n`);
  }
  git(other, "push", "-q", "origin", "main");
  return tip;
};

const head = (dir: string): string => git(dir, "rev-parse", "HEAD").trim();

// The work tree without the git folder: equal only when no file was added, removed or changed.
const tree = (dir: string): Record<string, string> =>
  Object.fromEntries(
    Object.entries(snapshot(dir)).filter(
      ([file]) => !file.split(nodePath.sep).includes(".git")
    )
  );

interface Fresh {
  readonly run: Run;
  readonly lines: readonly string[];
  readonly last: string;
}

// Runs `ad.ts fresh` and checks the promise every run keeps: exit 0, the last line starts with Fresh:.
const fresh = (
  cwd: string,
  {
    home = tmp(),
    extra = {},
    args = [],
  }: {
    home?: string;
    extra?: Record<string, string>;
    args?: readonly string[];
  } = {}
): Fresh => {
  const run = ad(["fresh", ...args], {
    cwd,
    home,
    extra: { AGENTICDADDY_PROFILE: "standard", ...extra },
  });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  const lines = run.stdout.trimEnd().split("\n");
  const last = must(lines.at(-1), "a last line");
  assert.match(last, /^Fresh: /u, run.stdout);
  return { run, lines, last };
};

const isMerging = (dir: string): boolean =>
  existsSync(nodePath.join(dir, ".git", "MERGE_HEAD"));

// A plain spawn of git that may fail, for the setups that stop on a conflict.
const gitStatus = (cwd: string, ...args: string[]): number | null =>
  spawnSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, encoding: "utf-8", env: { ...process.env, GIT_EDITOR: "true" } }
  ).status;

// A branch feat whose own commit and origin's main change the same line of src/a.ts.
const conflicted = () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const own = commitFile(work, "src/a.ts", "export const a = 'mine';\n");
  advance(origin, 1, () => "src/a.ts");
  git(work, "fetch", "-q", "origin");
  return { origin, work, own };
};

// --- FB1: fast-forward ---

// Catches: a new branch that is left behind, or one that gets a merge commit it does not need.
test("FB1: a clean branch with no commits of its own is fast-forwarded to origin/main", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const tip = advance(origin, 2);
  const { last } = fresh(work);
  assert.equal(head(work), tip);
  assert.equal(last, "Fresh: feat, was 2 behind origin/main: fast-forwarded.");
});

// Catches: a local main that is only behind and is left there (the 42 behind of the spec).
test("FB1: a clean local main that is only behind is fast-forwarded", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  const tip = advance(origin, 3);
  const { last } = fresh(work);
  assert.equal(head(work), tip);
  assert.equal(last, "Fresh: main, was 3 behind origin/main: fast-forwarded.");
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
  assert.equal(last, "Fresh: feat, was 2 behind origin/main: merged.");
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
    "Fresh: feat is 2 behind origin/main. Tracked files have changes, so nothing was moved. Commit them, then run ad.ts fresh again."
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
  assert.equal(last, "Fresh: main, was 1 behind origin/main: fast-forwarded.");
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
    "Fresh: feat, was 1 behind origin/main: left as it was (a conflict in src/a.ts)."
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
    /^Fresh: main, was 1 behind origin\/main: left as it was \(.*src\/new\.ts.*\)\.$/u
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
    /^Fresh: feat, was 1 behind origin\/main: left as it was \(.*src\/new\.ts.*\)\.$/u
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
    "Fresh: main, was 1 behind origin/main: left as it was (main has commits of its own, and the default branch is never merged into)."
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
    "Fresh: feat, was 2 behind origin/main: left as it was (profile observe: it would have fast-forwarded)."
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
    "Fresh: feat, was 1 behind origin/main: left as it was (profile observe: it would have merged)."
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
    "Fresh: main, was 1 behind origin/main: left as it was (profile minimal: it would have fast-forwarded)."
  );
  assert.deepEqual(observeLines(home), []);
});

// --- the rest: current, count, edge cases, failures ---

// Catches: a branch that is current reported as moved, or a needless merge.
test("a branch that is current says so and moves nothing", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const own = commitFile(work, "src/b.ts", "b\n");
  const { last } = fresh(work);
  assert.equal(head(work), own);
  assert.equal(last, "Fresh: feat is current with origin/main.");
});

// Catches: a count that moves the branch, or one that does not fetch first.
test("--count fetches and counts behind and ahead, and moves nothing", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const own = commitFile(work, "src/b.ts", "b\n");
  advance(origin, 2);
  const { last } = fresh(work, { args: ["--count"] });
  assert.equal(head(work), own);
  assert.equal(last, "Fresh: feat is 2 behind and 1 ahead of origin/main.");
});

// Catches: a count that refuses while a merge is in progress: reading is always allowed.
test("--count counts during a merge in progress too, and leaves the merge", () => {
  const { work } = conflicted();
  assert.notEqual(gitStatus(work, "merge", "origin/main"), 0);
  const { last } = fresh(work, { args: ["--count"] });
  assert.equal(isMerging(work), true);
  assert.equal(last, "Fresh: feat is 1 behind and 1 ahead of origin/main.");
});

// Catches: a count whose fetch failed, reported as a count on old refs.
test("--count with a fetch that fails says so", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "remote", "set-url", "origin", `file://${tmp()}/gone.git`);
  const { last } = fresh(work, { args: ["--count"] });
  assert.match(
    last,
    /^Fresh: fetch failed \(.+\)\. Working on what is here\.$/u
  );
});

// Catches: a detached HEAD that is checked out onto a branch or moved.
test("a detached HEAD is counted and not moved", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "--detach");
  const before = head(work);
  advance(origin, 1);
  const { last } = fresh(work);
  assert.equal(head(work), before);
  assert.equal(git(work, "branch", "--show-current").trim(), "");
  assert.equal(
    last,
    "Fresh: HEAD, was 1 behind origin/main: left as it was (HEAD is detached, so no branch moves)."
  );
});

// Catches: the default branch of another remote taken for origin's.
test("a main on another remote is not what the branch is compared with", () => {
  const origin = makeOrigin();
  const upstream = makeOrigin();
  advance(upstream, 3);
  const work = clone(origin);
  git(work, "remote", "add", "upstream", `file://${upstream}`);
  git(work, "fetch", "-q", "upstream");
  const tip = advance(origin, 1);
  const { last } = fresh(work);
  assert.equal(head(work), tip);
  assert.equal(last, "Fresh: main, was 1 behind origin/main: fast-forwarded.");
});

// Catches: a missing origin/HEAD that stops the command, or a fallback that is not named.
test("with no origin/HEAD it falls back to main and says so", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "remote", "set-head", "origin", "-d");
  const tip = advance(origin, 1);
  const { lines, last } = fresh(work);
  assert.equal(head(work), tip);
  assert.deepEqual(lines, [
    "Fresh: origin/HEAD is not set, so the default branch is taken to be main.",
    "Fresh: main, was 1 behind origin/main: fast-forwarded.",
  ]);
  assert.equal(last, "Fresh: main, was 1 behind origin/main: fast-forwarded.");
});

// Catches: a default branch read from a fixed name instead of origin/HEAD.
test("the default branch is the one origin/HEAD names", () => {
  const origin = makeOrigin();
  const seed = clone(origin);
  git(seed, "push", "-q", "origin", "main:trunk");
  git(origin, "symbolic-ref", "HEAD", "refs/heads/trunk");
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const other = clone(origin);
  const tip = commitFile(other, "t.txt", "t\n");
  git(other, "push", "-q", "origin", "trunk");
  const { last } = fresh(work);
  assert.equal(head(work), tip);
  assert.equal(last, "Fresh: feat, was 1 behind origin/trunk: fast-forwarded.");
});

// Catches: a path that the command splits or quotes wrongly.
test("a worktree whose path has spaces works", () => {
  const origin = makeOrigin();
  const work = nodePath.join(tmp("ad space "), "my work");
  mkdirSync(work);
  clone(origin, work);
  const tip = advance(origin, 1);
  const { last } = fresh(work);
  assert.equal(head(work), tip);
  assert.equal(last, "Fresh: main, was 1 behind origin/main: fast-forwarded.");
});

// Catches: a crash, or an error text, outside a repository or with no origin.
test("outside a repository, or in one with no origin, it says there is nothing to do", () => {
  assert.deepEqual(fresh(tmp("ad-plain-")).lines, [
    "Fresh: no origin here, nothing to do.",
  ]);
  const repo = tmp("ad-local-");
  git(repo, "init", "-q", "-b", "main");
  commitFile(repo, "a.txt", "a\n");
  assert.deepEqual(fresh(repo).lines, [
    "Fresh: no origin here, nothing to do.",
  ]);
});

// Catches: a crash or a non-zero exit when git is not there.
test("with git missing from the PATH it says so in one line and exits 0", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  const { lines } = fresh(work, { extra: { PATH: tmp("ad-empty-") } });
  assert.deepEqual(lines, ["Fresh: git was not found, so nothing was done."]);
});

// Catches: a wrong call read as success.
test("an unknown option is a wrong call: exit 2 and the usage", () => {
  const r = ad(["fresh", "--bogus"], { cwd: tmp(), home: tmp() });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--bogus/u);
});

// A branch feat with a commit of its own, one behind, and a pre-merge-commit hook with `body`.
const mergeWithHook = (body: string) => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const own = commitFile(work, "src/b.ts", "b\n");
  advance(origin, 1);
  const hook = write(
    nodePath.join(work, ".git", "hooks", "pre-merge-commit"),
    `#!/bin/sh\n${body}\nexit 1\n`
  );
  chmodSync(hook, 0o755);
  return { work, own };
};

// Catches: a merge that a hook of the repository stopped, left half done or reported as merged.
test("FB5: a merge stopped by a hook of the repository is undone and reported", () => {
  const { work, own } = mergeWithHook("");
  const before = tree(work);
  const { last } = fresh(work);
  assert.equal(head(work), own);
  assert.equal(isMerging(work), false);
  assert.deepEqual(tree(work), before);
  assert.equal(
    last,
    "Fresh: feat, was 1 behind origin/main: left as it was (the merge stopped and was undone)."
  );
});

// Catches: a merge that could not be undone, reported as if nothing were left behind.
test("FB5: a merge that can't be undone says so and names the command for it", () => {
  const { work } = mergeWithHook(
    'touch "$(git rev-parse --git-dir)/index.lock"'
  );
  const { last } = fresh(work);
  assert.match(
    last,
    /^Fresh: feat, was 1 behind origin\/main: left as it was \(the merge stopped and could not be undone \(.+\); run git merge --abort\)\.$/u
  );
});

// Catches: a branch with no commit yet that crashes the count.
test("a branch with no commit yet: the count fails, it says so and moves nothing", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "--orphan", "empty");
  const { last } = fresh(work);
  assert.match(
    last,
    /^Fresh: could not count against origin\/main \(.+\); nothing was moved\.$/u
  );
  assert.equal(git(work, "branch", "--show-current").trim(), "empty");
});

// Catches: a crash with no place for the plugin's files, which would stop the skill that runs it.
test("with no HOME it exits 0 and says it could not run", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  const r = ad(["fresh"], { cwd: work });
  assert.equal(r.status, 0, r.stderr);
  assert.match(
    r.stdout,
    /^Fresh: could not run \(HOME is not set.*\); nothing was moved\.\n$/u
  );
});
