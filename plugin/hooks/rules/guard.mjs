// guard (PreToolUse Bash): deny the commands in hooks spec 5.2, and nothing else.
// It denies, never asks: a headless session has nobody to ask. A denied command that is
// retried unchanged is denied again. The threat is a careless model, not an attacker,
// so this matches tokens and does not try to catch deliberate evasion.
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve, join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { isObserve } from '../lib/flags.ts';
import { gitInfo, commonGitDir, observe } from '../lib/state.mjs';
import { maskCommand } from '../lib/mask.mjs';
import { parts, words } from '../lib/shell.ts';

const ATTRIBUTION = [/co-authored-by:\s*claude/i, /generated with \[?claude code/i, /🤖/u];
const PROTECTED = ['main', 'master'];

const hasShortFlag = (args, letter) => args.some((a) => new RegExp(`^-[A-Za-z]*${letter}[A-Za-z]*$`).test(a));

// git [-c k=v] [-C path] <sub> ...   `dir` is where git will run: cwd, moved by each -C.
function gitCommand(tokens, cwd = '.') {
  const config = [];
  let dir = cwd;
  let i = 1;
  while (i < tokens.length && tokens[i].startsWith('-')) {
    if (tokens[i] === '-c') config.push(tokens[i + 1] ?? '');
    if (tokens[i] === '-C') dir = resolve(dir, tokens[i + 1] ?? '.');
    i += tokens[i] === '-c' || tokens[i] === '-C' ? 2 : 1;
  }
  return { config, dir, sub: tokens[i], args: tokens.slice(i + 1) };
}

const isGitCommit = (segment) => {
  const tokens = words(segment);
  return tokens[0] === 'git' && gitCommand(tokens).sub === 'commit';
};

// The one child process guard ever starts, and only for reset --hard, clean -f and checkout -- .
function hasChanges(cwd) {
  const r = spawnSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() !== '';
}

function defaultBranch(cwd, remote) {
  const gitDir = commonGitDir(cwd);
  if (!gitDir) return null;
  try {
    // ponytail: reads the loose ref only. If origin/HEAD is packed, main and master still protect.
    const head = readFileSync(join(gitDir, 'refs', 'remotes', remote, 'HEAD'), 'utf8').trim();
    const prefix = `ref: refs/remotes/${remote}/`;
    return head.startsWith(prefix) ? head.slice(prefix.length) : null;
  } catch {
    return null;
  }
}

// The remote branch `git push` with no refspec would update ("origin/main" -> "main"), or null.
function pushTarget(cwd, remote) {
  const r = spawnSync('git', ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{push}'], { cwd, encoding: 'utf8' });
  const name = r.status === 0 ? r.stdout.trim() : '';
  return name.startsWith(`${remote}/`) ? name.slice(remote.length + 1) : null;
}

function checkPush(args, cwd) {
  if (args.includes('--no-verify')) return 'git push --no-verify skips the pre-push hook. Push without it and fix what the hook reports.';
  const [remote = 'origin', ...refspecs] = args.filter((a) => !a.startsWith('-'));
  // --mirror forces by itself.
  const forced = args.some((a) => a === '--force' || a === '--mirror' || a.startsWith('--force-with-lease')) || hasShortFlag(args, 'f') || refspecs.some((r) => r.startsWith('+'));
  if (!forced) return null;
  if (args.includes('--all') || args.includes('--branches') || args.includes('--mirror')) return 'A forced push of every branch rewrites main. Push one feature branch by name instead.';
  const protectedNames = [...PROTECTED, defaultBranch(cwd, remote)].filter(Boolean);
  const current = gitInfo(cwd)?.branch ?? ''; // what a bare push, HEAD or @ pushes
  // Where a push with no refspec lands depends on git config (push.default, the tracked
  // branch), so ask git. One process, and only for a forced push with no refspec.
  const bareTarget = () => pushTarget(cwd, remote) ?? current;
  const targets = refspecs.length
    ? refspecs.map((r) => r.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '')).map((t) => (t === 'HEAD' || t === '@' ? current : t))
    : [bareTarget()];
  // A wildcard, or the matching refspec ":" (an empty destination), pushes many branches at once.
  if (refspecs.length && targets.some((t) => t.includes('*') || t === '')) return 'A forced push of many branches at once can rewrite main. Push to a feature branch by name instead.';
  const hit = targets.find((t) => protectedNames.includes(t));
  return hit ? `A forced push to ${hit} rewrites shared history. Push to a feature branch and open a PR, or push to ${hit} without force.` : null;
}

function checkCommit(args) {
  const takesValue = new Set(['-m', '-F', '-C', '-c', '--message', '--file', '--author', '--date']);
  const flags = args.filter((a, i) => !takesValue.has(args[i - 1]));
  if (flags.includes('--no-verify') || hasShortFlag(flags, 'n')) {
    return 'git commit --no-verify skips the commit hooks. Commit without it and fix what the hook reports.';
  }
  return null;
}

function checkGit(tokens, cwd, isDirty) {
  const { config, dir, sub, args } = gitCommand(tokens, cwd);
  if (config.some((c) => /^core\.hookspath=/i.test(c))) return 'Setting core.hooksPath turns the git hooks off. Run the command without it and fix what the hook reports.';
  if (sub === 'config' && args.some((a) => /^core\.hookspath$/i.test(a))) return 'Changing core.hooksPath turns the git hooks off. Leave it alone and fix what the hook reports.';
  if (sub === 'commit') return checkCommit(args);
  if (sub === 'push') return checkPush(args, dir);
  const destructive =
    (sub === 'reset' && args.includes('--hard')) ||
    (sub === 'clean' && (hasShortFlag(args, 'f') || args.includes('--force'))) ||
    (sub === 'checkout' && args.includes('--') && args[args.indexOf('--') + 1] === '.');
  if (destructive && isDirty(dir)) {
    return `git ${sub} would delete uncommitted changes in this work tree. Commit or stash them first (git stash -u), then run it again.`;
  }
  return null;
}

const isInside = (path, folder) => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

// `cwd` is where the delete runs. `project` is the session's project, which a cd does not change.
function checkRm(tokens, cwd, env, project) {
  const args = tokens.slice(1);
  const flags = args.filter((a) => a.startsWith('-'));
  const recursive = hasShortFlag(flags, 'r') || hasShortFlag(flags, 'R') || flags.includes('--recursive');
  const force = hasShortFlag(flags, 'f') || flags.includes('--force');
  if (!recursive || !force) return null;
  const home = env.HOME ?? '';
  const temp = [tmpdir(), env.TMPDIR, '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'].filter(Boolean).map((t) => resolve(t));
  for (const raw of args.filter((a) => !a.startsWith('-'))) {
    const expanded = raw.replace(/^~(?=$|\/)/, home).replace(/\$\{?HOME\}?/g, home);
    // ponytail: a path built from another variable or a glob can't be resolved here, so it passes.
    if (/[$*?`]/.test(expanded)) continue;
    const target = resolve(cwd, expanded);
    if (target === '/' || target === resolve(home)) return `rm -rf on ${raw} would delete far more than this project. Name the exact folder inside the project instead.`;
    const allowed = isInside(target, project) || temp.some((t) => isInside(target, t) && target !== t);
    if (/(^|\/)\.\.\/?$/.test(raw) || !allowed) {
      return `rm -rf on ${raw} is outside the project (${project}) and the temp folders. Delete only paths inside the project, or leave it for the person to remove.`;
    }
  }
  return null;
}

// Where a `cd` segment leaves the shell, or the same folder when the target can't be known.
function afterCd(tokens, dir, env) {
  const target = (tokens[1] ?? '~').replace(/^~(?=$|\/)/, env.HOME ?? '').replace(/\$\{?HOME\}?/g, env.HOME ?? '');
  if (/[$*?`]/.test(target) || target === '-' || target === '') return dir;
  const next = resolve(dir, target);
  // A cd that fails in the real shell leaves it where it was.
  return statSync(next, { throwIfNoEntry: false })?.isDirectory() ? next : dir;
}

// `isDirty` says whether a folder's work tree holds uncommitted changes.
export function reasonToDeny(command, cwd, env, isDirty = hasChanges) {
  const all = parts(command);
  let reason = null;
  if (ATTRIBUTION.some((p) => p.test(command)) && all.some((part) => isGitCommit(part.text))) {
    return 'The commit message carries AI attribution (Co-Authored-By: Claude, "Generated with Claude Code" or a robot trailer). Remove those lines and commit again.';
  }
  const project = gitInfo(cwd)?.root ?? cwd;
  // Every folder the shell could be in at this point. A cd replaces them only when it is
  // certain to have run before what follows: joined to it by && and not skippable after ||.
  // Otherwise the old folders stay in play and each command is checked in all of them.
  let dirs = [cwd];
  all.forEach((part, i) => {
    if (reason) return;
    const tokens = words(part.text);
    if (tokens[0] === 'cd') {
      const moved = dirs.map((dir) => afterCd(tokens, dir, env));
      const certain = part.separator === '&&' && all[i - 1]?.separator !== '||';
      dirs = [...new Set(certain ? moved : [...dirs, ...moved])];
      return;
    }
    for (const dir of dirs) {
      reason ??= tokens[0] === 'git' ? checkGit(tokens, dir, isDirty) : tokens[0] === 'rm' ? checkRm(tokens, dir, env, project) : null;
    }
  });
  return reason;
}

// The same rules for a command a plan makes ad.mjs run. The guard hook sees only "ad.mjs done T1",
// so without this a plan's check gets past it. A check runs after its task's change and before
// any commit, so the work tree counts as changed whatever it is right now. The switches for the
// hook don't count here: they would come from the environment of a command the model writes.
// Like guard, it reads the command line and not a script that line starts.
export function reasonToRefuseCheck(command, cwd, env) {
  const reason = reasonToDeny(command, cwd, env, () => true);
  return reason && `agenticDaddy guard: ${reason} A check only looks at the work. Write one that changes nothing it did not make.`;
}

export default function guard(input, { env }) {
  const command = input.tool_input?.command;
  if (typeof command !== 'string') throw new Error('no command'); // the dispatcher denies
  const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd();
  const reason = reasonToDeny(command, cwd, env);
  if (!reason) return null;
  const text = `agenticDaddy guard: ${reason} (A real exception: the person sets AGENTICDADDY_DISABLED=guard for that run.)`;
  if (isObserve(env)) {
    observe({ session: input.session_id ?? null, rule: 'guard', would: 'deny', reason: text, detail: maskCommand(command).slice(0, 200) });
    return null;
  }
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: text } };
}
