// Tests for hooks/lib/index-map.ts (spec "Index on first run", F5): the hook finds the map's path with
// no process, and it must be the path `ad.ts index` prints, which git computes.
import assert from "node:assert/strict";
import { rmSync, symlinkSync } from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import {
  baseCommit,
  blobHash,
  defaultBranch,
  mapPlace,
} from "../hooks/lib/index-map.ts";
import { git, gitRepo, must, tmp, write } from "./helpers.ts";
import { look } from "./skills-run.ts";

// The path the hook computes, for HOME `home`.
const hookPath = (cwd: string, home: string): string | null =>
  mapPlace(cwd, { HOME: home })?.map ?? null;

// What git itself prints for the bytes of `text`, with no newline after them.
const hashByGit = (text: string): string => {
  const dir = tmp();
  write(nodePath.join(dir, "t"), text);
  return git(dir, "hash-object", "t").trim();
};

// Catches: a hash of other bytes than git's: a newline added, or the length counted in letters.
test("F5: the blob hash is what git hash-object prints, with spaces and non-ASCII letters", () => {
  for (const text of [
    "/tmp/a/.git",
    "/Users/x/my repo/.git",
    "/home/zoë/çödé/.git",
  ]) {
    assert.equal(blobHash(text), hashByGit(text), text);
  }
});

// Catches: a path the hook computes that is not the one the look prints, so the hook never sees a map.
test("F5: the hook's path is the look's path: plain, with spaces and non-ASCII letters, a subfolder and a linked worktree", () => {
  const home = tmp();
  const plain = gitRepo();
  const odd = gitRepo(nodePath.join(tmp(), "my répo ü"));
  const worktree = nodePath.join(tmp("ad-wt-"), "feature x");
  git(plain, "worktree", "add", "-q", "-b", "feature", worktree);
  for (const cwd of [plain, odd, nodePath.join(plain, "src"), worktree]) {
    const seen = must(look(cwd, home).path, `the look's path in ${cwd}`);
    assert.equal(hookPath(cwd, home), seen, cwd);
  }
  assert.equal(hookPath(worktree, home), hookPath(plain, home));
});

// Catches: one map for two repositories that only share a folder name.
test("F5: two repositories with the same folder name have two paths", () => {
  const home = tmp();
  const first = gitRepo(nodePath.join(tmp(), "repo"));
  const second = gitRepo(nodePath.join(tmp(), "repo"));
  assert.notEqual(hookPath(first, home), hookPath(second, home));
  assert.match(
    must(hookPath(first, home), "a path"),
    /\/repo-[0-9a-f]{8}\.md$/u
  );
});

// Catches: a first-run text where there is nothing to map.
test("no place outside a repository, and in one with no commit", () => {
  const empty = tmp();
  git(empty, "init", "-q", ".");
  assert.equal(mapPlace(tmp(), { HOME: tmp() }), null);
  assert.equal(mapPlace(empty, { HOME: tmp() }), null);
});

// Catches: a commit missed when git keeps its refs packed, or when HEAD names a commit itself.
test("the commit is found in packed-refs and on a detached HEAD; an unknown ref store gives no place", () => {
  const packed = gitRepo();
  git(packed, "pack-refs", "--all", "--prune");
  assert.notEqual(mapPlace(packed, { HOME: tmp() }), null);
  const detached = gitRepo();
  git(detached, "checkout", "-q", "--detach");
  assert.notEqual(mapPlace(detached, { HOME: tmp() }), null);
  const unknown = gitRepo();
  rmSync(nodePath.join(unknown, ".git", "refs", "heads", "main"));
  write(nodePath.join(unknown, ".git", "HEAD"), "ref: refs/heads/.invalid\n");
  assert.equal(mapPlace(unknown, { HOME: tmp() }), null);
});

// Catches: a due mark that names the worktree's own commit where origin's default branch was meant.
test("the base commit is origin's default branch as this clone saw it, else HEAD", () => {
  const repo = gitRepo();
  const first = git(repo, "rev-parse", "HEAD").trim();
  const place = must(mapPlace(repo, { HOME: tmp() }), "a place");
  assert.equal(baseCommit(place), first);
  assert.equal(defaultBranch(place), "main");
  git(repo, "update-ref", "refs/remotes/origin/trunk", first);
  git(
    repo,
    "symbolic-ref",
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/trunk"
  );
  write(nodePath.join(repo, "b.txt"), "b\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "local");
  assert.equal(defaultBranch(place), "trunk");
  assert.equal(baseCommit(place), first);
});

// Catches: the path of a repository reached through a link, which git resolves and the hook would not.
test("F5: a repository reached through a symbolic link has the look's path", () => {
  const home = tmp();
  const repo = gitRepo();
  const link = nodePath.join(tmp(), "linked");
  symlinkSync(repo, link);
  const seen = must(look(link, home).path, "the look's path");
  assert.equal(hookPath(link, home), seen);
});

// Catches: a SHA-1 hash where git hashes with SHA-256, so the hook and the look name two files.
// Found on 388c8ba by Codex.
test("F5: in a SHA-256 repository the hook's path is the look's path", () => {
  const home = tmp();
  const repo = tmp("ad-sha256-");
  git(repo, "init", "-q", "--object-format=sha256", "-b", "main", ".");
  write(nodePath.join(repo, "a.txt"), "a\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "init");
  const seen = must(look(repo, home).path, "the look's path");
  assert.equal(hookPath(repo, home), seen);
});
