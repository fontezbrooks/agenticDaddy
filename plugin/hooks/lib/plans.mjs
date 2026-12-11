// Reads plan files (plugin spec 6.4). Phase 2's `ad.mjs plan` builds on this module:
// planLine() is the one place the plan line is made, so `ad.mjs plan status` can replace
// its body without touching the load rule.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './state.mjs';

export function plansDir(project) {
  return join(root(), 'plans', project);
}

const expandHome = (path) => (path.startsWith('~/') ? join(process.env.HOME, path.slice(2)) : path);

// { file, status, worktree, done, total, mtime } or null when the file is not a plan.
export function readPlan(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const lines = text.split('\n');
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (end < 0) return null;
  const front = lines.slice(1, end);
  const status = front.find((line) => line.startsWith('status:'))?.slice(7).trim() ?? '';
  // ponytail: the worktree path ends at the first whitespace, as the spec's one-line format implies.
  const worktree = expandHome(front.find((line) => line.startsWith('worktree:'))?.match(/^worktree:\s*(\S+)/)?.[1] ?? '');
  const body = lines.slice(end + 1);
  const done = body.filter((line) => /^- \[x\] /i.test(line)).length;
  const total = done + body.filter((line) => line.startsWith('- [ ] ')).length;
  return { file, status, worktree, done, total, mtime: statSync(file).mtimeMs };
}

// This worktree's plans, newest first.
export function plansFor(project, worktree) {
  let names;
  try {
    names = readdirSync(plansDir(project)).filter((name) => name.endsWith('.md'));
  } catch {
    return [];
  }
  return names
    .map((name) => readPlan(join(plansDir(project), name)))
    .filter((plan) => plan && plan.worktree === worktree)
    .sort((a, b) => b.mtime - a.mtime || b.file.localeCompare(a.file));
}

// The active plan: the one the state names, else the newest draft or approved plan here.
export function activePlan(state, project, worktree) {
  const named = state.activePlan ? readPlan(state.activePlan) : null;
  return named ?? plansFor(project, worktree).find((plan) => plan.status === 'draft' || plan.status === 'approved') ?? null;
}

export function planLine(plan) {
  return plan ? `Plan: ${plan.file} (status: ${plan.status}, ${plan.done}/${plan.total} tasks done)` : 'Plan: none';
}
