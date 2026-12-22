// The limit of five open proposals (design 3.4) under proposal new run at once: the check of the
// limit and the write are one step under a lock, so two runs can't both see four and both write (PR 70,
// left for increment 2).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, existsSync, openSync, utimesSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { AD, SESSION, env, tmp, write } from "./helpers.ts";
import {
  WRITING,
  draft,
  learnedSkill,
  place,
  proposal,
  proposalFiles,
  proposalsDir,
} from "./proposal-run.ts";
import type { Place } from "./proposal-run.ts";

const RUNS = 8;

// One `ad.ts proposal new` as its own process, started now and not waited for. Its standard input is
// a file, as a heredoc is: a pipe that is not written yet reads as empty to readFileSync.
const started = async (
  at: Place,
  input: string
): Promise<{ status: number | null; stderr: string }> => {
  const fd = openSync(write(path.join(tmp(), "draft.json"), input), "r");
  const child = spawn(process.execPath, [AD, "proposal", "new"], {
    cwd: at.cwd,
    env: env(at.home, { CLAUDE_CODE_SESSION_ID: SESSION, ...WRITING }),
    stdio: [fd, "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const [status] = await once(child, "close");
  closeSync(fd);
  return { status: typeof status === "number" ? status : null, stderr };
};

const lockOf = (at: Place): string =>
  path.join(proposalsDir(at.home), ".new.lock");

const round = async (n: number): Promise<void> => {
  const at = place();
  const runs = await Promise.all(
    Array.from({ length: RUNS }, (_, i) => {
      const target = `learned-race-${n}-${i}`;
      return started(at, draft({ target, after: learnedSkill(target) }));
    })
  );
  assert.equal(
    proposalFiles(at.home).filter((f) => f.endsWith(".md")).length,
    5,
    JSON.stringify(runs)
  );
  assert.equal(runs.filter((r) => r.status === 0).length, 5);
  for (const r of runs.filter((one) => one.status !== 0)) {
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Five proposals wait/u);
  }
  assert.equal(existsSync(lockOf(at)), false);
};

// Catches: a limit check that is not one step with the write, so runs at once pass the limit of five.
test("eight proposal new at once write five proposals and refuse three", async () => {
  await Promise.all([round(0), round(1), round(2)]);
});

// Catches: a lock left by a run that died, which would stop every proposal from then on.
test("a lock older than 30 seconds is taken over, and removed after the write", () => {
  const at = place();
  const lock = write(lockOf(at), "99999\n");
  const old = new Date(Date.now() - 60_000);
  utimesSync(lock, old, old);
  const r = proposal(["new"], at, draft());
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(lock), false);
});

// Catches: a run that writes past a lock another run holds, or waits for it with no end.
test("a lock another run holds refuses after five seconds, and nothing is written", () => {
  const at = place();
  write(lockOf(at), "99999\n");
  const r = proposal(["new"], at, draft());
  assert.equal(r.status, 1);
  assert.match(r.stderr, /held the lock for 5 seconds\. Nothing was written/u);
  assert.deepEqual(proposalFiles(at.home), [".new.lock"]);
});
