// Per-session state, shared by every rule and by bin/ad.mjs. Also the small facts
// rules need about where they are: the git repo, the project name, the session kind.
// Nothing here starts a process.
import { readFileSync, writeFileSync, renameSync, mkdirSync, statSync, appendFileSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
const KINDS = new Set(['attended', 'bot', 'headless']);

export const isSessionId = (id) => typeof id === 'string' && SESSION_ID.test(id);

const DEFAULTS = Object.freeze({
  changed: [], // files edited this session, outside Markdown and text. The verify rule reads it.
  edited: [], // every file an edit tool wrote this session, in a git repo. `ad.mjs changed` reads it.
  unverified: false, // an edit happened and no check has passed since
  lastCheck: null, // { command, exit }
  checks: [], // every check run this session, newest last
  verbs: [], // typed /ad: commands: { verb, args, at }
  notes: [],
  rulings: [],
  summary: '',
  kind: null, // attended | bot | headless
  setup: null, // { profile, off }: the switches this session's hooks run with. Only a hook sees the plugin options, and `ad.mjs doctor` reads them here.
  activePlan: null,
  taskGrant: null, // when a person typed /ad:task this turn. It approves one standard plan (plugin spec 6.9).
  taskTurn: null, // the prompt_id of the turn the last /ad: command was typed in. The grant ends with that turn (rules/verb.mjs).
  ended: false, // the session ended, and was not resumed
  turn: null, // the prompt_id of the last prompt. An Orca event with the same one came during that turn (rules/who.mjs).
  isAutomation: false, // Orca or an automation started the last turn, and no person wrote in it, so nobody reads this session (rules/who.mjs)
  isBrainstorming: false, // a person typed /ad:brainstorm, and it goes on (rules/verb.mjs)
  isEnhancerSent: false, // the conversation holds the prompt enhancer's instructions (rules/enhance.mjs)
  isEnhancing: false, // the last prompt went to the enhancer, and its enhanced prompt was not shown yet
  isCarriedOn: false, // the enhancer carried this turn on past a stop, and verify has not blocked since
});

export function root(env = process.env) {
  return join(env.HOME, '.claude', 'agenticdaddy');
}

function statePath(sessionId) {
  if (!isSessionId(sessionId)) throw new Error('invalid session id');
  return join(root(), 'state', `${sessionId}.json`);
}

export function read(sessionId) {
  const path = statePath(sessionId);
  try {
    return { ...DEFAULTS, ...JSON.parse(readFileSync(path, 'utf8')) };
  } catch {
    return { ...DEFAULTS };
  }
}

// ponytail: read-modify-write with no lock. Two tool calls finishing at the same instant
// can lose one update. Add a lock file if parallel edits ever drop a changed path.
export function update(sessionId, fn) {
  const path = statePath(sessionId);
  const next = fn(read(sessionId));
  writeAtomic(path, JSON.stringify(next, null, 1));
  return next;
}

export function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, path);
}

// One JSON line per would-deny or would-block, for the observe profile (hooks spec 7).
export function observe(entry) {
  const path = join(root(), 'observe.jsonl');
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
}

// { root, project, branch } for the repo that holds `dir`, or null outside a repo.
// A linked worktree reports its own root and branch, and the main repo's name as the
// project, so every worktree of one repo shares its records, plans and memory.
export function gitInfo(dir) {
  const found = findGit(dir);
  return found && { root: found.root, project: basename(dirname(found.commonDir)), branch: branchOf(found.gitDir) };
}

// The git folder all worktrees of this repo share (refs for remotes live there), or null.
export function commonGitDir(dir) {
  return findGit(dir)?.commonDir ?? null;
}

// Walks up from `dir` to the repo. gitDir is this worktree's own git folder; commonDir is the main one.
function findGit(dir) {
  if (typeof dir !== 'string' || dir === '') return null;
  for (let at = resolve(dir); ; at = dirname(at)) {
    const dotGit = join(at, '.git');
    const stat = statSync(dotGit, { throwIfNoEntry: false });
    if (stat?.isDirectory()) return { root: at, gitDir: dotGit, commonDir: dotGit };
    if (stat?.isFile()) {
      // "gitdir: /main/.git/worktrees/<name>"
      const gitDir = resolve(at, readFileSync(dotGit, 'utf8').replace(/^gitdir:\s*/, '').trim());
      const linked = gitDir.match(/^(.*[\\/]\.git)[\\/]worktrees[\\/][^\\/]+$/);
      return { root: at, gitDir, commonDir: linked ? linked[1] : gitDir };
    }
    if (dirname(at) === at) return null;
  }
}

const ON_BRANCH = 'ref: refs/heads/';

function headOf(gitDir) {
  try {
    return readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
  } catch {
    return '';
  }
}

function branchOf(gitDir) {
  const head = headOf(gitDir);
  return head.startsWith(ON_BRANCH) ? head.slice(ON_BRANCH.length) : head.slice(0, 12);
}

// The branch `dir` is on, or null on a detached HEAD and outside a repo.
export function branchName(dir) {
  const found = findGit(dir);
  return found && headOf(found.gitDir).startsWith(ON_BRANCH) ? branchOf(found.gitDir) : null;
}

export function project(cwd) {
  return gitInfo(cwd)?.project ?? basename(resolve(cwd));
}

// The apps that are no terminal, by the entrypoint each gives its sessions: the VS Code extension,
// and the Code tab of the desktop app, with a Claude account and on a third-party provider (-3p).
// From the extension's and the app's own code, and Claude Code's list of `app.entrypoint` values
// (code.claude.com/docs/en/monitoring-usage). The JetBrains plugin types `claude` in the IDE's
// terminal, so its sessions are `cli`.
const APPS = new Set(['claude-vscode', 'claude-desktop', 'claude-desktop-3p']);

// Is a person typing in this session of an app? Not when the desktop app started it on a schedule.
// And not in a `claude -p` or SDK run started from inside an app's session: it inherits the app's
// entrypoint, and only CLAUDE_CODE_SESSION_ATTENDED tells it apart.
// That variable is not in the docs. Measured in hooks on Claude Code 2.1.337 and 2.1.347: 1 in the
// app's own session, 0 in a run started from it. It is 1 in a scheduled run too, and 0 with Orca's
// entrypoint, so here it is only a veto: 0 means nobody, anything else changes nothing. If it goes
// away, the app's own sessions stay attended, and a run started from inside one counts as attended.
const isTypedInApp = (env) => env.CLAUDE_CODE_HOST_SCHEDULED_RUN !== '1' && env.CLAUDE_CODE_SESSION_ATTENDED !== '0';

// Who is on the other end of this session.
//   attended  a person is typing: the terminal CLI, an Orca chat or terminal, the desktop app, or
//             the VS Code extension.
//   bot       an Orca worker, started by another agent. Nobody answers questions.
//   headless  a run with no person: claude -p, the SDK, a cron job, the desktop app's schedule.
// Measured on this Mac (plan, Rulings): a worker has ORCA_TERMINAL_HANDLE=structworker_...,
// claude -p has CLAUDE_CODE_ENTRYPOINT=sdk-cli, the terminal CLI has entrypoint cli.
// AGENTICDADDY_KIND overrides the guess.
export function kind(env = process.env) {
  if (KINDS.has(env.AGENTICDADDY_KIND)) return env.AGENTICDADDY_KIND;
  const handle = env.ORCA_TERMINAL_HANDLE ?? '';
  if (handle.startsWith('structworker_')) return 'bot';
  if (env.CLAUDE_CODE_ENTRYPOINT === 'sdk-cli') return 'headless'; // claude -p, in an Orca terminal too
  // Before Orca: an app opened from an Orca terminal keeps that terminal's handle.
  if (APPS.has(env.CLAUDE_CODE_ENTRYPOINT)) return isTypedInApp(env) ? 'attended' : 'headless';
  if (handle !== '' || env.ORCA_AGENT_SESSION_ID) return 'attended';
  return env.CLAUDE_CODE_ENTRYPOINT === 'cli' ? 'attended' : 'headless';
}

// The same for a session that has a state, and the one every rule and command asks. The kind the
// load rule recorded comes first, so a variable put in front of a command changes nothing. An Orca
// automation has the environment of a chat: there the last prompt decides (rules/who.mjs).
export function sessionKind(state, env = process.env) {
  const recorded = state?.kind ?? kind(env);
  return recorded === 'attended' && state?.isAutomation ? 'bot' : recorded;
}

// The session a CLI call belongs to. A hook gets session_id on standard input; a command
// the model runs through Bash gets it from the environment Claude Code sets.
export function currentSessionId(env = process.env, argv = []) {
  const flag = argv.indexOf('--session');
  const id = (flag >= 0 ? argv[flag + 1] : null) ?? env.CLAUDE_CODE_SESSION_ID ?? env.CLAUDE_SESSION_ID ?? null;
  return typeof id === 'string' && SESSION_ID.test(id) ? id : null;
}
