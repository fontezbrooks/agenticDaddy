// The triggers of stages 5 to 7 as a reason to learn (RSI increment 5, design 4 stages 5 to 8). The
// learn rule starts the worker at a Stop for one, and the worker treats its run as triggered: what
// it drafts waits for the person as a proposal, a new skill too (decision 1 = C).
// Only the session's own ledger lines count: a learned skill is drawn from one stretch of one
// session (design 3.5, check 3). One piece of evidence starts one run: its key is kept in the
// session's learn state. Such runs share the month's limit and get at most $5 of it (decision 3).
import {
  allProposals,
  isOpen,
  MAX_OPEN,
} from "../../bin/commands/proposal-file.ts";
import { mayWrite, profile } from "./flags.ts";
import type { Env } from "./flags.ts";
import {
  held,
  logLines,
  readLog,
  RUN_USD,
  spentThisMonth,
  STARTED,
} from "./learn-state.ts";
import type { LogEntry } from "./learn-state.ts";
import { isReason, readLedgerSince } from "./ledger.ts";
import type { Reason } from "./ledger.ts";
import type { SignalName } from "./signals.ts";
import { gitInfo, project } from "./state.ts";
import { WINDOW_DAYS, fired } from "./triggers.ts";
import type { Fired } from "./triggers.ts";

const DAY_MS = 86_400_000;
// decision 3: the new loops together get at most $5 a month of the learning limit
export const LOOP_USD = 5;
// what a triggered run's log line says
export const LOOP = "skill";
// the loops whose runs share the $5: the skill loop and the lens loop (RSI design 3.10)
const NEW_LOOPS: ReadonlySet<unknown> = new Set([LOOP, "lens"]);
const isNewLoop = (entry: LogEntry): boolean => NEW_LOOPS.has(entry.loop);

const PAST_SHARE = `the next triggered run could pass its share of $${LOOP_USD.toFixed(2)} a month`;

// The share in the order of the log, as startRun() holds the month: what the ended runs of the new
// loops cost, what their runs still going above this run's line hold, and this run. Read after
// startRun(run, session, env, <loop>) wrote this run's line. Why the run may not go on, or "".
export const pastShare = (run: string, env: Env = process.env): string => {
  const lines = logLines(env);
  const own = lines.findIndex((entry) => entry.run === run);
  if (own === -1) {
    return "the log could not be read back";
  }
  const ofLoop = lines.filter(isNewLoop);
  const ahead = lines.slice(0, own).filter(isNewLoop);
  const spent = spentThisMonth(
    env,
    ofLoop.filter((entry) => entry.result !== STARTED)
  );
  return spent + held(ahead, lines) + RUN_USD > LOOP_USD ? PAST_SHARE : "";
};

// Why no run may start for a trigger now, or "".
export const reasonNotToTrigger = (env: Env = process.env): string => {
  if (!mayWrite(LOOP, profile(env), env)) {
    return "the skill loop is off";
  }
  if (allProposals(env).filter(isOpen).length >= MAX_OPEN) {
    return `${MAX_OPEN} proposals wait for the person`;
  }
  const spent = spentThisMonth(env, readLog(env).filter(isNewLoop));
  return spent + RUN_USD > LOOP_USD ? PAST_SHARE : "";
};

// The skill triggers that fired on this session's ledger lines of the project of `cwd`, whose key
// is not among `used`.
export const dueTriggers = (
  session: string,
  cwd: string,
  used: readonly string[],
  env: Env = process.env,
  now = Date.now()
): Fired[] => {
  const lines = readLedgerSince(now - WINDOW_DAYS * DAY_MS, env).filter(
    (line) => line.session === session
  );
  return fired(lines, {
    now,
    project: project(cwd),
    named: [],
    worktree: gitInfo(cwd)?.root ?? cwd,
    env,
  }).filter((f) => f.unit === "skill" && !used.includes(f.key));
};

// What started a run, for its ledger line: the first trigger, else the first signal.
export const reasonOf = (
  due: readonly Fired[],
  seen: readonly SignalName[]
): Reason | undefined => [due[0]?.trigger, seen[0]].find(isReason);
