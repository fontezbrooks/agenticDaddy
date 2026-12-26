// triggers (Stop, async): RSI increment 3. At the end of each turn it counts the ledger of the last
// 30 days for this project (lib/triggers.ts) and, for each trigger whose rule is met by evidence
// not logged before, writes one line to the observe log: the unit, the trigger and the counts it
// rests on (design 3.8). It runs in every profile, as the ledger is written in every profile.
// When the profile is not observe and the option loops names facts, it then hands the facts
// results to the check facts loop (bin/commands/proposal-facts.ts, RSI increment 4), a script that
// writes and gates one proposal. It calls no model.
// For the six lenses of the spec roster (RSI increment 8, design 5.7) it also writes one observe line
// a lens and month while the lens is due (lib/lens-loop.ts).
// It prints nothing, and whatever goes wrong, it returns nothing and the dispatcher exits 0.
import { readFileSync } from "node:fs";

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

// The lens loops: one observe line for each due spec lens whose key the log does not hold.
const lensLoops = async (env: Env, logged: Set<string>): Promise<void> => {
  const loop = await import("../lib/lens-loop.ts");
  const now = Date.now();
  for (const lens of loop.SPEC_LENSES) {
    const state = loop.lensState(lens, env, now);
    const key = loop.dueKey(state, now);
    if (state.isDue && !logged.has(key)) {
      logged.add(key);
      observe(
        {
          rule: RULE,
          would: "propose",
          unit: `lens:${lens}`,
          trigger: "findings",
          key,
          counts: state.counts,
        },
        env
      );
    }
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
    await lensLoops(env, logged);
    await writeFacts(results, worktree, env, at(input, "session_id"));
  } catch {
    // a trigger never holds up a session
  }
  return null;
};

export default triggers;
