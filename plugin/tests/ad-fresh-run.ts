// The settings and helpers that ad-fresh.test.ts and ad-fresh-2.test.ts share. Moved here, as they
// were, when the tests were split in two to keep each file under 800 lines.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import nodePath from "node:path";

import { ad, git, must, snapshot, tmp, write } from "./helpers.ts";
import type { Run } from "./helpers.ts";

export const FIRST = "export const a = 1;\n";

export const commitFile = (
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
export const clone = (origin: string, dir = tmp("ad-work-")): string => {
  git(dir, "clone", "-q", `file://${origin}`, ".");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "user.email", "t@example.com");
  return dir;
};

// A bare repository whose main holds one commit, and whose HEAD names main.
export const makeOrigin = (): string => {
  const origin = tmp("ad-origin-");
  git(origin, "init", "-q", "--bare", "-b", "main");
  const seed = clone(origin, tmp("ad-seed-"));
  commitFile(seed, "src/a.ts", FIRST, "init");
  git(seed, "push", "-q", "origin", "main");
  return origin;
};

// Somebody else pushes `count` commits to origin's main. Returns the new tip.
export const advance = (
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

export const head = (dir: string): string =>
  git(dir, "rev-parse", "HEAD").trim();

// The work tree without the git folder: equal only when no file was added, removed or changed.
export const tree = (dir: string): Record<string, string> =>
  Object.fromEntries(
    Object.entries(snapshot(dir)).filter(
      ([file]) => !file.split(nodePath.sep).includes(".git")
    )
  );

export interface Fresh {
  readonly run: Run;
  readonly lines: readonly string[];
  readonly last: string;
}

// Runs `ad.ts fresh` and checks the promise every run keeps: exit 0, the last line starts with Fresh:.
export const fresh = (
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

export const isMerging = (dir: string): boolean =>
  existsSync(nodePath.join(dir, ".git", "MERGE_HEAD"));

// A plain spawn of git that may fail, for the setups that stop on a conflict.
export const gitStatus = (cwd: string, ...args: string[]): number | null =>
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
export const conflicted = () => {
  const origin = makeOrigin();
  const work = clone(origin);
  git(work, "switch", "-q", "-c", "feat");
  const own = commitFile(work, "src/a.ts", "export const a = 'mine';\n");
  advance(origin, 1, () => "src/a.ts");
  git(work, "fetch", "-q", "origin");
  return { origin, work, own };
};
