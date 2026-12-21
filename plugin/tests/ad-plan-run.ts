// The settings and helpers that ad-plan.test.ts and ad-plan-2.test.ts share. Moved here, as they were,
// when the tests were split in two.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";

import { ad, body, plansDir, gitRepo, must } from "./helpers.ts";
import type { Vars } from "./helpers.ts";

export const repo = gitRepo();

export const project = path.basename(repo);

export const TRANSCRIPT = path.join(
  import.meta.dirname,
  "fixtures",
  "transcript",
  "session.jsonl"
);

export const files = (home: string, proj = project) =>
  existsSync(plansDir(home, proj))
    ? readdirSync(plansDir(home, proj)).toSorted()
    : [];

export interface PlanOptions {
  size?: string;
  cwd?: string;
  extra?: Vars;
  title?: string;
  more?: readonly string[];
}

export const newPlan = (
  home: string,
  tasks: readonly string[],
  {
    size = "standard",
    cwd = repo,
    extra = {},
    title,
    more = [],
  }: PlanOptions = {}
) =>
  ad(["plan", "new", "--size", size, ...more], {
    home,
    cwd,
    input: body(tasks, title),
    extra,
  });

export const only = (home: string) => {
  const names = files(home);
  assert.equal(names.length, 1, names.join(", "));
  return path.join(plansDir(home, project), must(names[0], "names[0]"));
};

export const frontOf = (file: string) =>
  readFileSync(file, "utf-8").split("\n").slice(0, 8);

// --- plan status ---

export interface StatusOptions {
  cwd?: string;
  extra?: Vars;
  more?: readonly string[];
}

export const status = (
  home: string,
  { cwd = repo, extra = {}, more = [] }: StatusOptions = {}
) => ad(["plan", "status", ...more], { home, cwd, extra });
