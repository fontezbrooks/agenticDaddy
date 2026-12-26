#!/usr/bin/env node
// The lens worker (RSI design 5.7):
//   node lens-worker.ts '{"session": "<id>", "worktree": "<dir>", "lenses": ["<lens>", ...]}'
// The rule triggers starts it detached, only when both switches of design 3.8 let the lens loop
// write, and is gone before it does anything. For each lens it names, under that lens's lock, it
// reverts a kept proposal that failed its probation, or drafts and gates one proposal for a due
// lens (bin/commands/lens-act.ts). Every paid run holds and ends its line in learn.log.
// It can't block anything: it prints nothing, always exits 0, and leaves no lock behind.
import path from "node:path";

import { mayWrite, profile } from "./lib/flags.ts";
import { releaseLock, takeLock } from "./lib/learn-state.ts";
import { LOOP, SPEC_LENSES } from "./lib/lens-loop.ts";
import { at } from "./lib/read.ts";
import { root } from "./lib/state.ts";

interface Job {
  readonly session: unknown;
  readonly worktree: string;
  readonly lenses: readonly string[];
}

const jobOf = (raw: string | undefined): Job | null => {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? "");
  } catch {
    return null;
  }
  const worktree = at(value, "worktree");
  const lenses = at(value, "lenses");
  if (typeof worktree !== "string" || !Array.isArray(lenses)) {
    return null;
  }
  return {
    session: at(value, "session"),
    worktree,
    lenses: SPEC_LENSES.filter((lens) => lenses.includes(lens)),
  };
};

const main = async (): Promise<void> => {
  const { env } = process;
  const job = jobOf(process.argv[2]);
  if (!job || !mayWrite(LOOP, profile(env), env)) {
    return;
  }
  const { actOnLens } = await import("../bin/commands/lens-act.ts");
  for (const lens of job.lenses) {
    const lock = path.join(root(env), "panel", lens, "loop.lock");
    if (!takeLock(lock)) {
      continue;
    }
    try {
      // oxlint-disable-next-line no-await-in-loop -- one lens after the other, each under its lock
      await actOnLens(lens, {
        env,
        session: job.session,
        worktree: job.worktree,
      });
    } catch {
      // one lens that fails stops no other
    } finally {
      releaseLock(lock);
    }
  }
};

await main().catch(() => null);
process.exit(0);
