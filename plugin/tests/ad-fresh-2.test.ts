// Tests for `ad.ts fresh`, part 2 of ad-fresh.test.ts: the edge cases and failures of the spec "Fresh
// branch at start", and what review found. Split from it by moving whole tests.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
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
import { ad, git, tmp, write } from "./helpers.ts";

// --- the rest: current, count, edge cases, failures ---

// Catches: a branch that is current reported as moved, or a needless merge.
test("a branch that is current says so and moves nothing", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const own = commitFile(work, "src/b.ts", "b\n");
  const { last } = fresh(work);
  assert.equal(head(work), own);
  assert.equal(last, `Fresh: "feat" is current with "origin/main".`);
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
  assert.equal(last, `Fresh: "feat" is 2 behind and 1 ahead of "origin/main".`);
});

// Catches: a count that refuses while a merge is in progress: reading is always allowed.
test("--count counts during a merge in progress too, and leaves the merge", () => {
  const { work } = conflicted();
  assert.notEqual(gitStatus(work, "merge", "origin/main"), 0);
  const { last } = fresh(work, { args: ["--count"] });
  assert.equal(isMerging(work), true);
  assert.equal(last, `Fresh: "feat" is 1 behind and 1 ahead of "origin/main".`);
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
    `Fresh: HEAD, was 1 behind "origin/main": left as it was (HEAD is detached, so no branch moves).`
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
  assert.equal(
    last,
    `Fresh: "main", was 1 behind "origin/main": fast-forwarded.`
  );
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
    `Fresh: "main", was 1 behind "origin/main": fast-forwarded.`,
  ]);
  assert.equal(
    last,
    `Fresh: "main", was 1 behind "origin/main": fast-forwarded.`
  );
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
  assert.equal(
    last,
    `Fresh: "feat", was 1 behind "origin/trunk": fast-forwarded.`
  );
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
  assert.equal(
    last,
    `Fresh: "main", was 1 behind "origin/main": fast-forwarded.`
  );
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
    `Fresh: "feat", was 1 behind "origin/main": left as it was (the merge stopped and was undone).`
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
    /^Fresh: "feat", was 1 behind "origin\/main": left as it was \(the merge stopped and could not be undone \(.+\); run git merge --abort\)\.$/u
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
    /^Fresh: could not count against "origin\/main" \(.+\); nothing was moved\.$/u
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
    /^Fresh: could not run \("HOME is not set.*\); nothing was moved\.\n$/u
  );
});

// --- found in review (pull request 56) ---

// An ignored file in the work tree at the path that origin's next commit adds.
const ignoredInTheWay = (work: string, origin: string) => {
  write(nodePath.join(work, ".git", "info", "exclude"), "local.env\n");
  write(nodePath.join(work, "local.env"), "SECRET=mine\n");
  advance(origin, 1, () => "local.env");
};

// Catches: a fast-forward that overwrites an ignored file, which git does by default.
test("FB4: an ignored file that a fast-forward would overwrite stays, and nothing moves", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  ignoredInTheWay(work, origin);
  const before = head(work);
  const { last } = fresh(work);
  assert.equal(head(work), before);
  assert.equal(
    readFileSync(nodePath.join(work, "local.env"), "utf-8"),
    "SECRET=mine\n"
  );
  assert.match(
    last,
    /^Fresh: "main", was 1 behind "origin\/main": left as it was \(.*local\.env.*\)\.$/u
  );
});

// Catches: a merge that overwrites an ignored file.
test("FB4: an ignored file that a merge would overwrite stays, and nothing moves", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const own = commitFile(work, "src/b.ts", "b\n");
  ignoredInTheWay(work, origin);
  const { last } = fresh(work);
  assert.equal(head(work), own);
  assert.equal(isMerging(work), false);
  assert.equal(
    readFileSync(nodePath.join(work, "local.env"), "utf-8"),
    "SECRET=mine\n"
  );
  assert.match(
    last,
    /^Fresh: "feat", was 1 behind "origin\/main": left as it was \(.*local\.env.*\)\.$/u
  );
});

// Catches: a fetch whose refspec leaves origin/main as it was, so a branch behind is called current.
test("FB1: a fetch mapping that leaves out the default branch still brings origin/main up to date", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(
    work,
    "config",
    "remote.origin.fetch",
    "+refs/heads/feat:refs/remotes/origin/feat"
  );
  const tip = advance(origin, 1);
  const { last } = fresh(work);
  assert.equal(head(work), tip);
  assert.equal(
    last,
    `Fresh: "main", was 1 behind "origin/main": fast-forwarded.`
  );
  assert.equal(git(work, "rev-parse", "origin/main").trim(), tip);
});

// Catches: merge options of the person's config that leave the merge unfinished while it says merged.
test("FB2: a branch whose mergeOptions say --no-commit or --squash still gets a merge commit", () => {
  for (const options of ["--no-commit", "--squash"]) {
    const origin = makeOrigin();
    const work = clone(origin);
    git(work, "switch", "-q", "-c", "feat");
    git(work, "config", "branch.feat.mergeOptions", options);
    const own = commitFile(work, "src/b.ts", "b\n");
    const tip = advance(origin, 1);
    const { last } = fresh(work);
    assert.equal(
      last,
      `Fresh: "feat", was 1 behind "origin/main": merged.`,
      options
    );
    assert.equal(git(work, "rev-parse", "HEAD^1").trim(), own, options);
    assert.equal(git(work, "rev-parse", "HEAD^2").trim(), tip, options);
    assert.equal(isMerging(work), false, options);
    assert.equal(git(work, "status", "--porcelain").trim(), "", options);
  }
});

// Catches: a list of files in the way that grows with every file, or one that names none.
test("FB4: of many untracked files in the way, five are named and the rest counted", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  for (let i = 0; i < 7; i += 1) {
    write(nodePath.join(work, "up", `${i}.txt`), "mine\n");
  }
  advance(origin, 7);
  const before = head(work);
  const { last } = fresh(work);
  assert.equal(head(work), before);
  assert.equal(
    last,
    `Fresh: "main", was 7 behind "origin/main": left as it was (untracked files are in the way: "up/0.txt", "up/1.txt", "up/2.txt", "up/3.txt", "up/4.txt" and 2 more).`
  );
});

// Catches: a move started while index.lock is there. On git 2.43 a merge that meets it leaves
// MERGE_HEAD behind, and merge --abort fails on the same lock (found on 3bbfb0f by Codex review).
// Also in a linked worktree, whose lock is in its own git folder.
test("FB5: while index.lock is there, neither a fast-forward nor a merge is made, and the lock is named and kept", () => {
  for (const [isOwn, isLinked] of [
    [false, false],
    [true, false],
    [true, true],
  ]) {
    const origin = makeOrigin();
    const main = clone(origin);
    const work = isLinked ? nodePath.join(tmp("ad-linked-"), "wt") : main;
    if (isLinked) {
      git(main, "worktree", "add", "-q", "-b", "feat", work);
    } else {
      git(work, "switch", "-q", "-c", "feat");
    }
    if (isOwn) {
      commitFile(work, "src/b.ts", "b\n");
    }
    advance(origin, 1);
    const lock = isLinked
      ? nodePath.join(main, ".git", "worktrees", "wt", "index.lock")
      : ".git/index.lock";
    write(nodePath.resolve(work, lock), "");
    const before = { head: head(work), tree: tree(work) };
    const { last } = fresh(work);
    assert.deepEqual({ head: head(work), tree: tree(work) }, before);
    assert.equal(
      gitStatus(work, "rev-parse", "-q", "--verify", "MERGE_HEAD"),
      1
    );
    assert.equal(git(work, "status", "--porcelain"), "");
    assert.equal(existsSync(nodePath.resolve(work, lock)), true);
    assert.equal(
      last,
      `Fresh: "feat", was 1 behind "origin/main": left as it was (another git may be at work here: ${JSON.stringify(lock)} is there; remove it only when no git is running).`
    );
  }
});

// Catches: a tag or a branch named origin/main that git takes before the remote-tracking branch, so
// a branch that is behind is called current, counted wrong, or moved to the old commit. Found on
// d6738f7 by Codex review.
test("a tag or a local branch named origin/main does not stand in for the remote-tracking branch", () => {
  for (const kind of ["tag", "branch"]) {
    const origin = makeOrigin();
    const work = clone(origin);
    git(work, kind, "origin/main");
    const tip = advance(origin, 1);
    assert.equal(
      fresh(work, { args: ["--count"] }).last,
      `Fresh: "main" is 1 behind and 0 ahead of "origin/main".`,
      kind
    );
    assert.equal(
      fresh(work).last,
      `Fresh: "main", was 1 behind "origin/main": fast-forwarded.`,
      kind
    );
    assert.equal(head(work), tip, kind);
  }
});

// An ignored file "local" in the work tree, where origin's next commit adds the folder local/.
const ignoredAtParent = (work: string, origin: string) => {
  write(nodePath.join(work, ".git", "info", "exclude"), "local\n");
  write(nodePath.join(work, "local"), "mine\n");
  advance(origin, 1, () => "local/up.txt");
};

// Catches: an in-the-way check that looks only at the exact path origin adds, so git deletes an
// ignored file at a parent path to make the folder. Found on f438dde by Codex review.
test("FB4: an ignored file at a parent path of an incoming file stays, for a merge and a fast-forward", () => {
  for (const isMerge of [true, false]) {
    const origin = makeOrigin();
    const work = clone(origin);
    const label = isMerge ? "feat" : "main";
    if (isMerge) {
      git(work, "switch", "-q", "-c", "feat");
      commitFile(work, "src/b.ts", "b\n");
    }
    ignoredAtParent(work, origin);
    const before = head(work);
    const { last } = fresh(work);
    assert.equal(head(work), before, label);
    assert.equal(isMerging(work), false, label);
    assert.equal(
      readFileSync(nodePath.join(work, "local"), "utf-8"),
      "mine\n",
      label
    );
    assert.equal(
      last,
      `Fresh: "${label}", was 1 behind "origin/main": left as it was (untracked files are in the way: "local").`,
      label
    );
  }
});

// Catches: a parent path refused although HEAD tracks it, where git itself makes the file a folder.
test("FB1: a tracked file at a parent path that origin turns into a folder is still fast-forwarded", () => {
  const origin = makeOrigin();
  const seed = clone(origin);
  commitFile(seed, "local", "tracked\n");
  git(seed, "push", "-q", "origin", "main");
  const work = clone(origin);
  const other = clone(origin);
  git(other, "rm", "-q", "local");
  const tip = commitFile(other, "local/up.txt", "up\n");
  git(other, "push", "-q", "origin", "main");
  const { last } = fresh(work);
  assert.equal(head(work), tip);
  assert.equal(
    last,
    `Fresh: "main", was 1 behind "origin/main": fast-forwarded.`
  );
});

// Catches: origin/HEAD read with --short, which gives remotes/origin/trunk when a tag origin/trunk
// exists, so the command falls back to main. Found on f438dde by Codex review.
test("a tag named origin/trunk does not hide that origin/HEAD names trunk", () => {
  const origin = makeOrigin();
  const seed = clone(origin);
  git(seed, "push", "-q", "origin", "main:trunk");
  git(origin, "symbolic-ref", "HEAD", "refs/heads/trunk");
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  git(work, "tag", "origin/trunk");
  const other = clone(origin);
  const tip = commitFile(other, "t.txt", "t\n");
  git(other, "push", "-q", "origin", "trunk");
  const { lines } = fresh(work);
  assert.equal(head(work), tip);
  assert.deepEqual(lines, [
    `Fresh: "feat", was 1 behind "origin/trunk": fast-forwarded.`,
  ]);
});

// Catches: an in-the-way check that looks at origin's paths only, while git's merge puts origin's
// old/b into new/, the folder this branch renamed old/ to, and writes over an ignored new/b there.
// Found on edccb9a by Codex review.
test("FB4: an ignored file where the merge puts an incoming file of a renamed folder stays", () => {
  const origin = makeOrigin();
  const seed = clone(origin);
  commitFile(seed, "old/a.txt", "a\n");
  git(seed, "push", "-q", "origin", "main");
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  git(work, "mv", "old", "new");
  git(work, "commit", "-qm", "rename old to new");
  const own = head(work);
  advance(origin, 1, () => "old/b.txt");
  write(nodePath.join(work, ".git", "info", "exclude"), "new/b.txt\n");
  write(nodePath.join(work, "new", "b.txt"), "mine\n");
  const { last } = fresh(work);
  assert.equal(head(work), own);
  assert.equal(isMerging(work), false);
  assert.equal(
    readFileSync(nodePath.join(work, "new", "b.txt"), "utf-8"),
    "mine\n"
  );
  assert.equal(
    last,
    `Fresh: "feat", was 1 behind "origin/main": left as it was (untracked files are in the way: "new/b.txt").`
  );
});

// Catches: symbolic-ref --short HEAD, which gives heads/main beside a tag named main, so the default
// branch with commits of its own is merged into. Found on edccb9a by Codex review.
test("FB7: a tag named main does not hide that HEAD is on the default branch", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "tag", "main");
  const own = commitFile(work, "src/b.ts", "b\n");
  advance(origin, 1);
  const { last } = fresh(work);
  assert.equal(head(work), own);
  assert.equal(
    last,
    `Fresh: "main", was 1 behind "origin/main": left as it was ("main" has commits of its own, and the default branch is never merged into).`
  );
});

// Catches: a merge started although git could not say where its files land (a git older than 2.38
// has no merge-tree --write-tree), so an ignored file there could be written over.
test("FB5: when git can't work out the merge first, nothing moves and git's reason is given", () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const own = commitFile(work, "src/b.ts", "b\n");
  advance(origin, 1);
  const bin = tmp("ad-oldgit-");
  const real = git(work, "--exec-path").trim();
  chmodSync(
    write(
      nodePath.join(bin, "git"),
      `#!/bin/sh\nfor a in "$@"; do [ "$a" = merge-tree ] && { echo "fatal: no --write-tree here" >&2; exit 128; }; done\nexec '${real}/git' "$@"\n`
    ),
    0o755
  );
  const { last } = fresh(work, {
    extra: { PATH: `${bin}${nodePath.delimiter}${process.env.PATH ?? ""}` },
  });
  assert.equal(head(work), own);
  assert.equal(
    last,
    `Fresh: "feat", was 1 behind "origin/main": left as it was (git could not work out the merge first: git said "fatal: no --write-tree here").`
  );
});

// A branch feat that renamed old/ to new/, origin adding old/b.txt, and an ignored old/b.txt here.
const renamedWithIgnoredOld = () => {
  const origin = makeOrigin();
  const seed = clone(origin);
  commitFile(seed, "old/a.txt", "a\n");
  git(seed, "push", "-q", "origin", "main");
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  git(work, "mv", "old", "new");
  git(work, "commit", "-qm", "rename old to new");
  advance(origin, 1, () => "old/b.txt");
  write(nodePath.join(work, ".git", "info", "exclude"), "old/\n");
  write(nodePath.join(work, "old", "b.txt"), "mine\n");
  return work;
};

// Catches: a merge with a strategy git config chooses (resolve follows no rename), which puts
// origin's file elsewhere than merge-tree said and writes over an ignored file there. Found on
// d25f162 by Codex review.
test("FB4: a merge strategy set in git config holds the merge back, and the ignored file stays", () => {
  for (const [key, value, shown] of [
    ["branch.feat.mergeOptions", "-s resolve", `"branch.feat.mergeOptions"`],
    [
      "branch.feat.mergeOptions",
      "--no-ff -Xno-renames",
      `"branch.feat.mergeOptions"`,
    ],
    ["branch.feat.mergeOptions", "'-s' resolve", `"branch.feat.mergeOptions"`],
    ["pull.twohead", "resolve", `"pull.twohead"`],
  ] as const) {
    const work = renamedWithIgnoredOld();
    git(work, "config", key, value);
    const own = head(work);
    const { last } = fresh(work);
    assert.equal(head(work), own, value);
    assert.equal(
      readFileSync(nodePath.join(work, "old", "b.txt"), "utf-8"),
      "mine\n",
      value
    );
    assert.equal(
      last,
      `Fresh: "feat", was 1 behind "origin/main": left as it was (git config chooses how to merge in ${shown}, and where that puts each file can't be checked first).`,
      value
    );
  }
});
