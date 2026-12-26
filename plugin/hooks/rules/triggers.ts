// triggers (Stop, async): RSI increment 3. At the end of each turn it counts the ledger of the last
// 30 days for this project (lib/triggers.ts) and, for each trigger whose rule is met by evidence
// not logged before, writes one line to the observe log: the unit, the trigger and the counts it
// rests on (design 3.8). It runs in every profile, as the ledger is written in every profile.
// When the profile is not observe and the option loops names facts, it then hands the facts
// results to the check facts loop (bin/commands/proposal-facts.ts, RSI increment 4), a script that
// writes and gates one proposal. It calls no model.
// For the six lenses of the spec roster (RSI increment 8, design 5.7) it also writes one observe line
// a lens and month while the lens is due, and one for a kept lens proposal whose probation says
// revert (lib/lens-loop.ts). Behind both switches, with the option loops naming lens, it then
// starts the detached lens worker for those lenses (lens-worker.ts), at most once a lens and day;
// the worker pays for at most one draft of a lens in 30 days (lens-draft.ts).
// It prints nothing, and whatever goes wrong, it returns nothing and the dispatcher exits 0.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { mayWrite, profile } from "../lib/flags.ts";
import type { Env } from "../lib/flags.ts";
import { readLedgerSince } from "../lib/ledger.ts";
import { at, isRecord } from "../lib/read.ts";
import { gitInfo, observe, observePath, project } from "../lib/state.ts";
import { WINDOW_DAYS, fired } from "../lib/triggers.ts";
import type { Fired } from "../lib/triggers.ts";
import type { RuleRun } from "../lib/types.ts";
import { projectChecks } from "./edits.ts";

const DAY_MS = 86_400_000;
const RULE = "triggers";
const WORKER = path.join(import.meta.dirname, "..", "lens-worker.ts");

// The keys of the evidence the observe log holds already. A log that does not exist holds none;
// one that can't be read throws, and nothing is written.
const loggedKeys = (env: Env): Set<string> => {
  let text: string;
  try {
    text = readFileSync(observePath(env), "utf-8");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") {
      return new Set();
    }
    throw error;
  }
  const keys = new Set<string>();
  for (const line of text.split("\n")) {
    if (!line.includes(`"rule":"${RULE}"`)) {
      continue;
    }
    try {
      const key: unknown = at(JSON.parse(line), "key");
      if (typeof key === "string") {
        keys.add(key);
      }
    } catch {
      // a broken line names no evidence
    }
  }
  return keys;
};

// The check facts loop, loaded only when both switches let it write and a facts result is there.
const writeFacts = async (
  results: readonly Fired[],
  worktree: string,
  env: Env,
  session: unknown
): Promise<void> => {
  const facts = results.filter((r) => r.unit === "facts");
  if (facts.length === 0 || !mayWrite("facts", profile(env), env)) {
    return;
  }
  const loop = await import("../../bin/commands/proposal-facts.ts");
  await loop.writeFacts(facts, worktree, Date.now(), session);
};

type LensLoop = typeof import("../lib/lens-loop.ts");

// What the loop of one lens would do now, as an observe line with its key, or null: a kept proposal
// whose probation says revert comes first, then a due lens.
const lensEntry = (
  loop: LensLoop,
  lens: string,
  env: Env,
  now: number
): Record<string, unknown> | null => {
  const found = loop.probation(lens, env, now);
  if (found.kind === "revert") {
    return {
      would: "revert",
      unit: `lens:${lens}`,
      proposal: found.proposal.id,
      why: found.why,
      key: `lens-revert:${found.proposal.id}:${new Date(now).toISOString().slice(0, 7)}`,
    };
  }
  const state = loop.lensState(lens, env, now);
  return state.isDue
    ? {
        would: "propose",
        unit: `lens:${lens}`,
        trigger: "findings",
        key: loop.dueKey(state, now),
        counts: state.counts,
      }
    : null;
};

// The worker that acts for the lenses, detached, with no stream shared with this hook.
const startWorker = (job: Record<string, unknown>, env: Env): void => {
  const { session } = job;
  const child = spawn(process.execPath, [WORKER, JSON.stringify(job)], {
    detached: true,
    stdio: "ignore",
    env:
      typeof session === "string"
        ? { ...env, CLAUDE_CODE_SESSION_ID: session }
        : env,
  });
  child.on("error", () => null);
  child.unref();
};

// The lens loops: one observe line for each spec lens with a key the log does not hold. With both
// switches on, the worker then acts for those lenses (lens-worker.ts); else the line is all.
const lensLoops = async (
  env: Env,
  logged: Set<string>,
  job: { readonly session: unknown; readonly worktree: string }
): Promise<void> => {
  const loop = await import("../lib/lens-loop.ts");
  const now = Date.now();
  const isWriting = mayWrite(loop.LOOP, profile(env), env);
  const day = new Date(now).toISOString().slice(0, 10);
  const lenses: string[] = [];
  for (const lens of loop.SPEC_LENSES) {
    const entry = lensEntry(loop, lens, env, now);
    // a key seen with a switch off still starts the worker once the switches are on, and a worker
    // that was refused before it paid (no baseline, five waiting proposals) is tried again a day later
    const key = `${String(entry?.key)}${isWriting ? `:start:${day}` : ""}`;
    if (entry && !logged.has(key)) {
      logged.add(key);
      observe({ rule: RULE, ...entry, key, started: isWriting }, env);
      lenses.push(lens);
    }
  }
  if (isWriting && lenses.length > 0) {
    startWorker({ ...job, lenses }, env);
  }
};

const triggers: RuleRun = async (input, { env }) => {
  try {
    const cwd = at(input, "cwd");
    if (typeof cwd !== "string" || cwd === "" || !env.HOME) {
      return null;
    }
    const now = Date.now();
    const name = project(cwd);
    const worktree = gitInfo(cwd)?.root ?? cwd;
    const results = fired(readLedgerSince(now - WINDOW_DAYS * DAY_MS, env), {
      now,
      project: name,
      named: projectChecks(cwd),
      worktree,
      env,
    });
    const logged = loggedKeys(env);
    for (const { unit, trigger, stage, key, counts } of results) {
      if (!logged.has(key)) {
        logged.add(key);
        observe(
          {
            rule: RULE,
            would: "propose",
            unit,
            trigger,
            stage,
            project: name,
            key,
            counts,
          },
          env
        );
      }
    }
    await lensLoops(env, logged, {
      session: at(input, "session_id"),
      worktree,
    });
    await writeFacts(results, worktree, env, at(input, "session_id"));
  } catch {
    // a trigger never holds up a session
  }
  return null;
};

export default triggers;
