// ad.mjs changed [--stage [<path>...]] (plugin spec 6.10): what this session's edit tools
// changed in this worktree, and the one way /ad:git stages. It lists only what git still
// reports as changed, so a file that was committed or edited back is not offered again.
// Without --stage it exits 0 whenever it can print: the git skill opens with its output.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { projectDesignDir } from '../../hooks/rules/edits.mjs';
import { context, refuse, UsageError, EXIT } from './context.mjs';

const CAP = 4000;
const NONE = 'Changed: none';
const UNVERIFIED = 'Unverified: files changed and no check has passed since.';

// The path with its folder's symlinks resolved, so /tmp/x and /private/tmp/x are one file.
// The file itself may be gone (a deleted file is still a change), so only the folder is resolved.
function real(path) {
  try {
    return join(realpathSync(dirname(path)), basename(path));
  } catch {
    return path;
  }
}

function realDir(dir) {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

// `path` relative to the worktree, or null when it is outside it.
function inside(worktree, path) {
  const rel = relative(worktree, real(path));
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? null : rel;
}

// What git reports as changed: Map of path -> { index, tree, from }. With -z a path is
// printed as it is, and a rename is two fields: the new path, then the old one.
function gitStatus(worktree) {
  const r = spawnSync('git', ['status', '--porcelain', '-z', '--untracked-files=all'], { cwd: worktree, encoding: 'utf8' });
  const entries = new Map();
  if (r.status !== 0) return entries;
  const fields = r.stdout.split('\0');
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (field.length < 4) continue;
    const [index, tree] = field;
    const renamed = index === 'R' || index === 'C' || tree === 'R' || tree === 'C';
    entries.set(field.slice(3), { index, tree, from: renamed ? fields[++i] : null });
  }
  return entries;
}

function describe({ index, tree, from }) {
  if (from) return `renamed from ${from}`;
  if (index === '?' || index === 'A') return 'new';
  if (index === 'D' || tree === 'D') return 'deleted';
  return 'modified';
}

const isUntracked = (entry) => entry.index === '?';
const isStaged = (entry) => entry.index !== ' ' && entry.index !== '?';
const hasUnstaged = (entry) => entry.tree !== ' ';

// The groups, each a sorted list of paths relative to the worktree.
function groups(ctx, status) {
  const worktree = realDir(ctx.worktree);
  const edited = new Set((ctx.state?.edited ?? []).map((path) => inside(worktree, path)).filter(Boolean));
  const designDir = `${projectDesignDir(ctx.worktree)}/`;
  const all = [...status.keys()].sort();
  // A file the session edited and then moved with `git mv` is reported under its new path.
  const fromSession = (path) => edited.has(path) || edited.has(status.get(path).from);
  const isDesign = (path) => isUntracked(status.get(path)) && path.startsWith(designDir);
  return {
    session: all.filter((path) => fromSession(path) && !isDesign(path)),
    design: all.filter((path) => fromSession(path) && isDesign(path)),
    other: all.filter((path) => !fromSession(path) && hasUnstaged(status.get(path))),
    staged: all.filter((path) => !fromSession(path) && isStaged(status.get(path))),
  };
}

// The lines cut to the cap, with a count of what was left out.
function capped(lines) {
  if (lines.join('\n').length + 1 <= CAP) return lines.join('\n');
  const cutLine = (n) => `[cut: ${n} more lines. Run git status for the rest.]`;
  const room = CAP - cutLine(lines.length).length - 2;
  let kept = 0;
  for (let length = 0; kept < lines.length && length + lines[kept].length + 1 <= room; kept++) length += lines[kept].length + 1;
  return [...lines.slice(0, kept), cutLine(lines.length - kept)].join('\n');
}

function show(ctx, status) {
  const g = groups(ctx, status);
  const group = (title, paths, render = (path) => path) => (paths.length ? [title, ...paths.map((path) => `- ${render(path)}`)] : []);
  const checks = ctx.state?.checks ?? [];
  console.log(capped([
    ...(g.session.length ? group('Changed this session:', g.session, (path) => `${path} (${describe(status.get(path))})`) : [NONE]),
    ...group('Design docs written this session, not staged unless named:', g.design),
    ...group('Also changed in this worktree, not by this session\'s edit tools:', g.other, (path) => `${path} (${describe(status.get(path))})`),
    ...group('Already staged before this command:', g.staged),
    ...(checks.length ? ['Checks this session:', ...checks.map((check) => `- \`${check.command}\` exit ${check.exit}`)] : []),
    ...(ctx.state?.unverified ? [UNVERIFIED] : []),
  ]));
  return EXIT.ok;
}

function stage(ctx, status) {
  if (!ctx.git) return refuse('This is not a git repo. Nothing was staged.');
  const g = groups(ctx, status);
  const worktree = realDir(ctx.worktree);
  const named = [];
  for (const name of ctx.positionals) {
    const path = inside(worktree, resolve(name));
    if (path === null) return refuse(`${name} is outside this worktree. Nothing was staged.`);
    if (!status.has(path)) return refuse(`${name} is not a path git reports as changed. Nothing was staged.`);
    named.push(path);
  }
  const paths = [...new Set([...g.session, ...named])].sort();
  if (paths.length === 0) return refuse('Nothing to stage: this session\'s edit tools changed no file that git reports, and no path was named.');
  // Each path is its own argument and is read as a literal path: git would otherwise read
  // "file*.txt" as a pattern and stage every file that matches it.
  const r = spawnSync('git', ['--literal-pathspecs', 'add', '--', ...paths], { cwd: ctx.worktree, encoding: 'utf8' });
  if (r.status !== 0) return refuse(`git add failed: ${(r.stderr || r.error?.message || '').trim()}`);
  const left = (list, why) => list.filter((path) => !paths.includes(path)).map((path) => `- ${path} (${why})`);
  const out = [
    ...left(g.design, 'a design doc: staged only when named'),
    ...left(g.other, 'not changed by this session\'s edit tools'),
  ];
  console.log(capped(['Staged:', ...paths.map((path) => `- ${path}`), ...(out.length ? ['Left out:', ...out] : [])]));
  return EXIT.ok;
}

export default function changed(_name, args) {
  const ctx = context(args, { stage: { type: 'boolean' } });
  if (!ctx.values.stage && ctx.positionals.length) throw new UsageError('Usage: ad.mjs changed [--stage [<path>...]]');
  const status = ctx.git ? gitStatus(ctx.worktree) : new Map();
  return ctx.values.stage ? stage(ctx, status) : show(ctx, status);
}
