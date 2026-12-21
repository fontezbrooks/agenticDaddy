// The settings and helpers that ad-run.test.ts and ad-run-2.test.ts share. Moved here, as they were,
// when the tests were split in two.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { ad, body, plansDir, gitRepo, must } from "./helpers.ts";

export const repo = gitRepo();

export const project = path.basename(repo);

// Writes a plan with the real CLI. Small plans are approved on creation; a standard plan is a draft.
export const plan = (
  home: string,
  tasks: readonly string[],
  size = "small"
) => {
  const r = ad(["plan", "new", "--size", size], {
    home,
    cwd: repo,
    input: body(tasks),
  });
  assert.equal(r.status, 0, r.stderr);
  const dir = plansDir(home, project);
  return path.join(dir, must(readdirSync(dir)[0], "readdirSync(dir)[0]"));
};

export const run = (home: string, args: readonly string[], cwd = repo) =>
  ad(args, { home, cwd });

export const read = (file: string) => readFileSync(file, "utf-8");
