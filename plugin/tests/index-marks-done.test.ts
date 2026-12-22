// Tests for the due mark a major task leaves (spec "Index on first run", F9, Q6): the last `ad.ts done`
// of a standard or large plan, in a worktree on the default branch, marks the map due. A feature
// branch or a small plan leaves none.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import { mapPlace } from "../hooks/lib/index-map.ts";
import { setFront } from "../hooks/lib/plans.ts";
import {
  ad,
  body,
  git,
  gitRepo,
  must,
  plansDir,
  task,
  tmp,
  write,
} from "./helpers.ts";

const TODAY = new Date().toISOString().slice(0, 10);
const unattended = { AGENTICDADDY_KIND: "bot" };

// A plan of `size` with `count` tasks in `cwd`, approved, every task ticked with ad.ts done.
// Returns the mark before the last tick and after it.
const doAll = (cwd: string, size: string, count: number) => {
  const home = tmp();
  const tasks = Array.from({ length: count }, (_, i) => task(i + 1));
  const made = ad(["plan", "new", "--size", size], {
    home,
    cwd,
    input: body(tasks),
    extra: unattended,
  });
  assert.equal(made.status, 0, made.stderr);
  const dir = plansDir(home, nodePath.basename(cwd));
  const file = nodePath.join(dir, must(readdirSync(dir)[0], "the plan"));
  writeFileSync(
    file,
    setFront(readFileSync(file, "utf-8"), { status: "approved" })
  );
  const { due } = must(mapPlace(cwd, { HOME: home }), "a place");
  const marks: (string | null)[] = [];
  for (let n = 1; n <= count; n += 1) {
    const r = ad(["done", `T${n}`], { home, cwd, extra: unattended });
    assert.equal(r.status, 0, r.stderr);
    marks.push(existsSync(due) ? readFileSync(due, "utf-8") : null);
  }
  return { beforeLast: marks.at(-2) ?? null, after: marks.at(-1) ?? null };
};

// Catches: a major task on the default branch that leaves no mark, or one marked before its last task.
test("F9: the last done of a standard plan and of a large one on main writes the mark", () => {
  for (const size of ["standard", "large"]) {
    const cwd = gitRepo();
    const head = git(cwd, "rev-parse", "HEAD").trim();
    const { beforeLast, after } = doAll(cwd, size, 4);
    assert.equal(beforeLast, null, size);
    assert.equal(after, `${TODAY} ${head} a ${size} plan was done\n`, size);
  }
});

// Catches: a map made from code that is not in main yet (Q6), or a remap for a small job.
test("F9: a standard plan on a feature branch and a small plan on main write no mark", () => {
  const feature = gitRepo();
  git(feature, "checkout", "-q", "-b", "feature");
  assert.equal(doAll(feature, "standard", 4).after, null);
  assert.equal(doAll(gitRepo(), "small", 2).after, null);
});

// Catches: a done that fails, or loses its tick, because the mark can't be written.
test("F9: when the mark can't be written, the last task is still ticked, done exits 0 and says why", () => {
  const cwd = gitRepo();
  const home = tmp();
  const tasks = [1, 2, 3, 4].map((n) => task(n));
  ad(["plan", "new", "--size", "standard"], {
    home,
    cwd,
    input: body(tasks),
    extra: unattended,
  });
  writeFileSync(
    nodePath.join(home, ".claude", "agenticdaddy", "index"),
    "a file, not a folder\n"
  );
  for (const n of [1, 2, 3]) {
    ad(["done", `T${n}`], { home, cwd, extra: unattended });
  }
  const r = ad(["done", "T4"], { home, cwd, extra: unattended });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Every task is ticked/u);
  assert.match(r.stderr, /^No due mark for the map: /mu);
});

// Catches: a mark that names origin's older commit, so a worktree without the finished work clears it.
// Found on 26b55ad by Codex.
test("F9: the mark of a major task names the worktree's HEAD, also when main is ahead of origin/main", () => {
  const cwd = gitRepo();
  const first = git(cwd, "rev-parse", "HEAD").trim();
  git(cwd, "update-ref", "refs/remotes/origin/main", first);
  git(
    cwd,
    "symbolic-ref",
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/main"
  );
  write(nodePath.join(cwd, "b.txt"), "b\n");
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", "ahead");
  const head = git(cwd, "rev-parse", "HEAD").trim();
  const { after } = doAll(cwd, "standard", 4);
  assert.equal(after, `${TODAY} ${head} a standard plan was done\n`);
});
