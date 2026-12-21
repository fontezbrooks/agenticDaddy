// What every ad.mjs command needs to know about where it runs: its arguments, the
// worktree, the session and its state, and which plan it means.
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { ParseArgsOptionsConfig } from "node:util";

import { mask } from "../../hooks/lib/mask.ts";
import { readPlan, activePlan } from "../../hooks/lib/plans.ts";
import type { PlanSummary } from "../../hooks/lib/plans.ts";
import { textAt } from "../../hooks/lib/read.ts";
import type { UnknownRecord } from "../../hooks/lib/read.ts";
import {
  read,
  update,
  gitInfo,
  project,
  currentSessionId,
} from "../../hooks/lib/state.ts";
import type { GitInfo, SessionState } from "../../hooks/lib/state.ts";

export const EXIT = { ok: 0, refused: 1, usage: 2 } as const;

// What a command returns: the exit code, or a promise of it.
export type ExitCode = number | Promise<number>;

// A wrong call. ad.mjs prints the message and exits 2.
// oxlint-disable-next-line unicorn/custom-error-definition -- its name stays "Error", as before
export class UsageError extends Error {}

export interface CommandContext {
  // what parseArgs found, read with `at` and `textAt` of hooks/lib/read.ts
  readonly values: UnknownRecord;
  readonly positionals: readonly string[];
  readonly git: GitInfo | null;
  readonly worktree: string;
  readonly project: string;
  readonly session: string | null;
  readonly state: SessionState | null;
}

// Says why on standard error, one line per reason, and returns the refusal exit code.
export const refuse = (...reasons: readonly string[]): number => {
  console.error(reasons.join("\n"));
  return EXIT.refused;
};

export const context = (
  args: string[],
  options: ParseArgsOptionsConfig = {}
): CommandContext => {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        session: { type: "string" },
        plan: { type: "string" },
        ...options,
      },
      allowPositionals: true,
    });
  } catch (error) {
    throw new UsageError(
      error instanceof Error ? error.message : String(error)
    );
  }
  const cwd = process.cwd();
  const git = gitInfo(cwd);
  const session = currentSessionId(process.env, args);
  return {
    values: parsed.values,
    positionals: parsed.positionals,
    git,
    worktree: git?.root ?? cwd,
    project: project(cwd),
    session,
    state: session ? read(session) : null,
  };
};

// The plan a command means: --plan, else the one the state names, else the newest draft
// or approved plan for this worktree. Null when there is none.
export const findPlan = (ctx: CommandContext): PlanSummary | null => {
  const named = textAt(ctx.values, "plan");
  if (named) {
    return readPlan(path.resolve(named));
  }
  return activePlan(
    ctx.state ?? { activePlan: null },
    ctx.project,
    ctx.worktree
  );
};

export const setActivePlan = (
  ctx: CommandContext,
  file: string | null
): void => {
  if (ctx.session) {
    update(ctx.session, (s) => ({ ...s, activePlan: file }));
  }
};

// Standard input as text. Empty when it is a terminal: a command never waits for typing.
export const stdin = (): string => {
  if (process.stdin.isTTY) {
    return "";
  }
  try {
    return readFileSync(0, "utf-8");
  } catch {
    return "";
  }
};

// Text that goes into a plan or the state: masked, one line, cut to `limit`.
export const oneLine = (text: unknown, limit: number): string =>
  mask(String(text ?? ""))
    .replaceAll(/\s*[\r\n]+\s*/gu, " ")
    .trim()
    .slice(0, limit);
