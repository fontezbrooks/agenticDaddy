// What every ad.mjs command needs to know about where it runs: its arguments, the
// worktree, the session and its state, and which plan it means.
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { read, update, gitInfo, project, currentSessionId } from '../../hooks/lib/state.mjs';
import { readPlan, activePlan } from '../../hooks/lib/plans.mjs';
import { mask } from '../../hooks/lib/mask.mjs';

export const EXIT = { ok: 0, refused: 1, usage: 2 };

// A wrong call. ad.mjs prints the message and exits 2.
export class UsageError extends Error {}

// Says why on standard error, one line per reason, and returns the refusal exit code.
export function refuse(...reasons) {
  console.error(reasons.join('\n'));
  return EXIT.refused;
}

export function context(args, options = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args, options: { session: { type: 'string' }, plan: { type: 'string' }, ...options }, allowPositionals: true });
  } catch (error) {
    throw new UsageError(error.message);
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
}

// The plan a command means: --plan, else the one the state names, else the newest draft
// or approved plan for this worktree. Null when there is none.
export function findPlan(ctx) {
  if (ctx.values.plan) return readPlan(resolve(ctx.values.plan));
  return activePlan(ctx.state ?? {}, ctx.project, ctx.worktree);
}

export function setActivePlan(ctx, file) {
  if (ctx.session) update(ctx.session, (s) => ({ ...s, activePlan: file }));
}

// Standard input as text. Empty when it is a terminal: a command never waits for typing.
export function stdin() {
  if (process.stdin.isTTY) return '';
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

// Text that goes into a plan or the state: masked, one line, cut to `limit`.
export function oneLine(text, limit) {
  return mask(String(text ?? '')).replace(/\s*[\r\n]+\s*/g, ' ').trim().slice(0, limit);
}
