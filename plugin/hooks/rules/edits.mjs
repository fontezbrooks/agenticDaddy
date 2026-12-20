// edits (PostToolUse, PostToolUseFailure): record what changed and whether a check ran
// (hooks spec 5.3). No output, nothing blocked.
// A Bash command that exits 0 arrives as PostToolUse. One that exits non-zero arrives as
// PostToolUseFailure with error "Exit code N" (spike S4).
import { readFileSync } from 'node:fs';
import { join, dirname, normalize, isAbsolute } from 'node:path';
import { update, gitInfo } from '../lib/state.mjs';
import { recordCheck } from '../lib/checks.mjs';
import { parts, segments, words, withoutHeredocs } from '../lib/shell.ts';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const NO_CHECK_NEEDED = /\.(md|txt)$/i;
const CHECK = /\b(tests?|vitest|jest|pytest|tsc|lint|eslint)\b|--test\b/;
// ponytail: a first word that never runs a check, so "cat test.txt" is not a check.
// Replace with a list of known runners if a false pass ever shows up.
const NOT_A_RUNNER = new Set(['test', '[', '[[', 'ls', 'cat', 'echo', 'printf', 'git', 'gh', 'mkdir', 'cd', 'rm', 'cp', 'mv', 'touch', 'grep', 'rg', 'find', 'head', 'tail', 'sed', 'awk', 'wc', 'open', 'code', 'which', 'export']);

// .agenticdaddy.json at the repo root, or {} when there is none or it can't be read.
function projectConfig(cwd) {
  const root = gitInfo(cwd)?.root;
  if (!root) return {};
  try {
    return JSON.parse(readFileSync(join(root, '.agenticdaddy.json'), 'utf8')) ?? {};
  } catch {
    return {};
  }
}

export function projectChecks(cwd) {
  const { checks } = projectConfig(cwd);
  return Array.isArray(checks) ? checks.filter((c) => typeof c === 'string' && c !== '') : [];
}

const DESIGN_DIR = 'docs/design';

// Where /ad:design writes (plugin spec 6.3), relative to the repo root: `designDir`, else
// docs/design. A value that is absolute or leaves the repo is ignored.
export function projectDesignDir(cwd) {
  const { designDir } = projectConfig(cwd);
  if (typeof designDir !== 'string') return DESIGN_DIR;
  const dir = normalize(designDir).replace(/[\\/]+$/, '');
  return dir === '' || dir === '.' || isAbsolute(dir) || dir.split(/[\\/]/).includes('..') ? DESIGN_DIR : dir;
}

// "npm install eslint" names a check tool but runs none.
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'pip', 'pip3', 'uv', 'brew', 'cargo', 'go', 'gem', 'apt', 'apt-get']);
const INSTALL_WORDS = new Set(['install', 'i', 'add', 'remove', 'rm', 'uninstall', 'update', 'upgrade', 'ci', 'get']);

// ad.mjs runs a task's check itself and records the result (lib/checks.mjs). Its own exit
// code is not the check's: `ad.mjs red` exits 0 when the check failed.
const runsAd = (all) => all.some((word) => /(^|\/)ad\.mjs$/.test(word));

function isCheckSegment(text) {
  const all = words(text);
  const [first, second] = all;
  if (runsAd(all)) return false;
  if (first === '!') return false; // negated: exit 0 means the check failed
  if (NOT_A_RUNNER.has(first) || (PACKAGE_MANAGERS.has(first) && INSTALL_WORDS.has(second))) return false;
  return CHECK.test(text);
}

// A segment that is a check: by its words, or because it holds one of the project's own check commands.
const isCheckPart = (text, own) => isCheckSegment(text) || (!runsAd(words(text)) && own.some((pattern) => text.includes(pattern)));

function isCheck(command, cwd) {
  return projectChecks(cwd).some((pattern) => command.includes(pattern)) || segments(command).some(isCheckSegment);
}

// Does exit 0 for the whole command prove the check passed? Only when the check must have
// run and its failure must have failed the command:
//   - it is not right after ||, where the shell may skip it ("true || npm test")
//   - it is joined to everything after it by &&. After ; || | or a newline a later command
//     sets the exit code, so "npm test; echo done" and "npm test | tail" prove nothing.
function successProvesCheck(command, cwd) {
  const all = parts(command);
  const own = projectChecks(cwd);
  const mustRun = (i) => i === 0 || all[i - 1].separator !== '||';
  const failsThrough = (i) => all.slice(i).every((part) => part.separator === '&&' || part.separator === '');
  return all.some((part, i) => isCheckPart(part.text, own) && mustRun(i) && failsThrough(i));
}

function recordEdit(input) {
  const path = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (typeof path !== 'string' || !gitInfo(dirname(path))) return;
  const add = (list) => (list.includes(path) ? list : [...list, path]);
  // Markdown and text go into `edited` only, so a docs-only session still stops freely.
  const needsCheck = !NO_CHECK_NEEDED.test(path);
  update(input.session_id, (s) => ({
    ...s,
    edited: add(s.edited),
    changed: needsCheck ? add(s.changed) : s.changed,
    unverified: needsCheck ? true : s.unverified,
    isBrainstorming: false, // the change is being made, so the thinking is over (rules/verb.mjs)
  }));
}

function recordBash(input, failed) {
  if (typeof input.tool_input?.command !== 'string' || input.is_interrupt) return;
  const command = withoutHeredocs(input.tool_input.command);
  if (!isCheck(command, input.cwd)) return;
  // A background launch reports that the command started, not how it ended.
  if (input.tool_input.run_in_background || input.tool_response?.backgroundTaskId) return;
  if (!failed && !successProvesCheck(command, input.cwd)) return;
  const exit = failed ? Number(String(input.error).match(/Exit code (\d+)/)?.[1] ?? 1) : 0;
  recordCheck(input.session_id, command, exit);
}

export default function edits(input, { event }) {
  if (EDIT_TOOLS.has(input.tool_name)) recordEdit(input);
  else if (input.tool_name === 'Bash') recordBash(input, event === 'PostToolUseFailure');
  return null;
}
