// edits (PostToolUse, PostToolUseFailure): record what changed and whether a check ran
// (hooks spec 5.3). No output, nothing blocked.
// A Bash command that exits 0 arrives as PostToolUse. One that exits non-zero arrives as
// PostToolUseFailure with error "Exit code N" (spike S4).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { update, gitInfo } from '../lib/state.mjs';
import { segments, words } from '../lib/shell.mjs';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const NO_CHECK_NEEDED = /\.(md|txt)$/i;
const CHECK = /\b(tests?|vitest|jest|pytest|tsc|lint|eslint)\b|--test\b/;
// ponytail: a first word that never runs a check, so "cat test.txt" is not a check.
// Replace with a list of known runners if a false pass ever shows up.
const NOT_A_RUNNER = new Set(['ls', 'cat', 'echo', 'printf', 'git', 'gh', 'mkdir', 'cd', 'rm', 'cp', 'mv', 'touch', 'grep', 'rg', 'find', 'head', 'tail', 'sed', 'awk', 'wc', 'open', 'code', 'which', 'export']);
const MAX_CHECKS = 20;

export function projectChecks(cwd) {
  const root = gitInfo(cwd)?.root;
  if (!root) return [];
  try {
    const checks = JSON.parse(readFileSync(join(root, '.agenticdaddy.json'), 'utf8')).checks;
    return Array.isArray(checks) ? checks.filter((c) => typeof c === 'string' && c !== '') : [];
  } catch {
    return [];
  }
}

function isCheck(command, cwd) {
  if (projectChecks(cwd).some((pattern) => command.includes(pattern))) return true;
  return segments(command).some((segment) => CHECK.test(segment) && !NOT_A_RUNNER.has(words(segment)[0]));
}

function recordEdit(input) {
  const path = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (typeof path !== 'string' || NO_CHECK_NEEDED.test(path) || !gitInfo(dirname(path))) return;
  update(input.session_id, (s) => ({ ...s, changed: s.changed.includes(path) ? s.changed : [...s.changed, path], unverified: true }));
}

function recordBash(input, failed) {
  const command = input.tool_input?.command;
  if (typeof command !== 'string' || input.is_interrupt || !isCheck(command, input.cwd)) return;
  const exit = failed ? Number(String(input.error).match(/Exit code (\d+)/)?.[1] ?? 1) : 0;
  const lastCheck = { command, exit };
  update(input.session_id, (s) => ({
    ...s,
    unverified: exit === 0 ? false : s.unverified,
    lastCheck,
    checks: [...s.checks, lastCheck].slice(-MAX_CHECKS),
  }));
}

export default function edits(input, { event }) {
  if (EDIT_TOOLS.has(input.tool_name)) recordEdit(input);
  else if (input.tool_name === 'Bash') recordBash(input, event === 'PostToolUseFailure');
  return null;
}
