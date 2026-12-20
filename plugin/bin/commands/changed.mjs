// ad.mjs changed [--stage [<path>...]] (plugin spec 6.10): what this session's edit tools
// changed in this worktree, and the one way /ad:git stages. It lists only what git still
// reports as changed, so a file that was committed or edited back is not offered again.
// Without --stage it exits 0 whenever it can print: the git skill opens with its output.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { maskCommand } from '../../hooks/lib/mask.mjs';
import { projectDesignDir } from '../../hooks/rules/edits.mjs';
import { memory } from '../../memory/index.mjs';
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

// The folder this project's own memories are in, relative to the worktree, or null when it is
// outside it. In a repo with a .serena folder the handoff and the notes are files in the repo.
// They show in `git status` (phase 4, question 1), and this command never lists or stages one.
async function memoryFolder(worktree) {
  try {
    return inside(worktree, (await memory({ cwd: worktree })).ownDirs.project);
  } catch {
    return null;
  }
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
  // A memory file is in no group that can be staged. One a person staged is still named under
  // "Already staged": a commit would take it, and the git skill has to say so.
  const fromSession = (path) => !ctx.isMemory(path) && (edited.has(path) || edited.has(status.get(path).from));
  const isDesign = (path) => isUntracked(status.get(path)) && path.startsWith(designDir);
  return {
    session: all.filter((path) => fromSession(path) && !isDesign(path)),
    design: all.filter((path) => fromSession(path) && isDesign(path)),
    other: all.filter((path) => !ctx.isMemory(path) && !fromSession(path) && hasUnstaged(status.get(path))),
    // Every path in the index, the session's own included: a commit takes what the person
    // staged in a file before the session edited it.
    staged: all.filter((path) => isStaged(status.get(path))),
  };
}

const KEPT_PER_GROUP = 5;

// One group of the output: its title and its entries. Null when it has no entries.
const group = (title, entries) => (entries.length ? { title, entries } : null);

// The groups as text, cut to the cap with a count of what was left out. Every title, the
// first entries of every group and the closing lines are always printed: the git skill
// acts on "Already staged" and "Unverified", and git status can't stand in for either.
// ponytail: with very long paths the kept lines alone can pass the cap. Cut the paths then.
function capped(groups, closing = []) {
  const lines = [
    ...groups.filter(Boolean).flatMap(({ title, entries }) => [
      { text: title, keep: true },
      ...entries.map((entry, i) => ({ text: `- ${entry}`, keep: i < KEPT_PER_GROUP })),
    ]),
    ...closing.map((text) => ({ text, keep: true })),
  ];
  const whole = lines.map((line) => line.text).join('\n');
  if (whole.length + 1 <= CAP) return whole;
  const cutLine = (n) => `[cut: ${n} more lines. Run git status for the rest.]`;
  let room = CAP - cutLine(lines.length).length - 2 - lines.filter((line) => line.keep).reduce((sum, line) => sum + line.text.length + 1, 0);
  let full = false;
  const kept = lines.filter((line) => {
    if (line.keep) return true;
    full ||= line.text.length + 1 > room;
    if (!full) room -= line.text.length + 1;
    return !full;
  });
  return [...kept.map((line) => line.text), cutLine(lines.length - kept.length)].join('\n');
}

function show(ctx, status) {
  const g = groups(ctx, status);
  const described = (paths) => paths.map((path) => `${path} (${describe(status.get(path))})`);
  const checks = ctx.state?.checks ?? [];
  console.log(capped([
    g.session.length ? group('Changed this session:', described(g.session)) : { title: NONE, entries: [] },
    group('Design docs written this session, not staged unless named:', g.design),
    group('Also changed in this worktree, not by this session\'s edit tools:', described(g.other)),
    group('Already staged before this command:', g.staged.map((path) => (g.session.includes(path) ? `${path} (also changed this session)` : path))),
    group('Checks this session:', checks.map((check) => `\`${maskCommand(check.command)}\` exit ${check.exit}`)),
  ], ctx.state?.unverified ? [UNVERIFIED] : []));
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
    if (ctx.isMemory(path)) return refuse(`${name} is an agenticDaddy memory file. This command never stages one. Nothing was staged.`);
    if (!status.has(path)) return refuse(`${name} is not a path git reports as changed. Nothing was staged.`);
    named.push(path);
  }
  const paths = [...new Set([...g.session, ...named])].sort();
  if (paths.length === 0) return refuse('Nothing to stage: this session\'s edit tools changed no file that git reports, and no path was named.');
  // Each path is its own argument and is read as a literal path: git would otherwise read
  // "file*.txt" as a pattern and stage every file that matches it.
  const r = spawnSync('git', ['--literal-pathspecs', 'add', '--', ...paths], { cwd: ctx.worktree, encoding: 'utf8' });
  if (r.status !== 0) return refuse(`git add failed: ${(r.stderr || r.error?.message || '').trim()}`);
  const left = (list, why) => list.filter((path) => !paths.includes(path)).map((path) => `${path} (${why})`);
  console.log(capped([
    group('Staged:', paths),
    group('Left out:', [...left(g.design, 'a design doc: staged only when named'), ...left(g.other, 'not changed by this session\'s edit tools')]),
  ]));
  return EXIT.ok;
}

export default async function changed(_name, args) {
  const ctx = context(args, { stage: { type: 'boolean' } });
  if (!ctx.values.stage && ctx.positionals.length) throw new UsageError('Usage: ad.mjs changed [--stage [<path>...]]');
  const own = ctx.git ? await memoryFolder(realDir(ctx.worktree)) : null;
  const isMemory = (path) => own !== null && path.startsWith(`${own}/`);
  // A memory file that is not staged is left out here, so `--stage <path>` can't name one either.
  const status = new Map([...(ctx.git ? gitStatus(ctx.worktree) : [])].filter(([path, entry]) => !isMemory(path) || isStaged(entry)));
  return ctx.values.stage ? stage({ ...ctx, isMemory }, status) : show({ ...ctx, isMemory }, status);
}
