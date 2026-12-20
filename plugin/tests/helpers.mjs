// Test utilities. Every test gets its own HOME so nothing real is touched.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, realpathSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

export const PLUGIN = join(import.meta.dirname, '..');
export const DISPATCH = join(PLUGIN, 'hooks', 'dispatch.mjs');
export const SESSION = 'test-session-1';

export function tmp(prefix = 'ad-') {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

export function fixture(name) {
  return JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8'));
}

export function write(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

// No maintenance: a commit starts it in the background, and its lock file comes and goes inside .git
// while a test compares that folder.
export function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

export function gitRepo(dir = tmp('ad-repo-')) {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main', '.');
  write(join(dir, 'src', 'a.ts'), 'export const a = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'init');
  return realpathSync(dir);
}

// Stands in for `claude` in every test: it exits 97 and calls nothing. A test that wants a
// reply names its own stub. No test can reach the real program by forgetting a setting.
export const NO_CLAUDE = join(import.meta.dirname, 'fixtures', 'claude-stubs', 'exit-97.mjs');

// A clean environment: only what a hook process needs, plus what the test sets. With coverage on,
// Node collects a child's coverage through NODE_V8_COVERAGE, so it goes on to the child too.
export function env(home, extra = {}) {
  const coverage = process.env.NODE_V8_COVERAGE ? { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE } : {};
  return { HOME: home, PATH: process.env.PATH, CLAUDE_CODE_ENTRYPOINT: 'cli', AGENTICDADDY_CLAUDE: NO_CLAUDE, ...coverage, ...extra };
}

export function dispatch(args, input, home, extra = {}) {
  const r = spawnSync(process.execPath, [DISPATCH, ...[].concat(args)], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    env: env(home, extra),
    encoding: 'utf8',
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

export function statePath(home, session = SESSION) {
  return join(home, '.claude', 'agenticdaddy', 'state', `${session}.json`);
}

export function readState(home, session = SESSION) {
  const p = statePath(home, session);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}

export function writeState(home, state, session = SESSION) {
  write(statePath(home, session), JSON.stringify(state));
}

// --- phase 2: the CLI and plan bodies ---

export const AD = join(PLUGIN, 'bin', 'ad.mjs');

// Runs ad.mjs the way the model's Bash tool does: a working folder, a session id in the environment.
export function ad(args, { home, cwd, input = '', extra = {} } = {}) {
  const r = spawnSync(process.execPath, [AD, ...args], { cwd, input, env: env(home, { CLAUDE_CODE_SESSION_ID: SESSION, ...extra }), encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

// One task in the plugin spec 6.4 format. Every field is filled, so a test changes only the one it is about.
export function task(n, o = {}) {
  const t = { title: `task ${n}`, files: `src/f${n}.js`, change: 'do the thing.', test: 'none', catches: 'n/a', check: 'true', expected: 'exit 0', focus: 'nothing', ...o };
  return `- [ ] T${n} ${t.title}\n  Files: ${t.files}\n  Change: ${t.change}\n  Test: ${t.test}   Catches: ${t.catches}\n  Check: ${t.check}   Expected: ${t.expected}\n  Review focus: ${t.focus}\n`;
}

// A plan body as a skill pipes it to `ad.mjs plan new`: no front matter.
export function body(tasks, title = 'Add slugify') {
  return `# ${title}\nGoal: a goal.\nConstraints: none.\n\n${tasks.join('\n')}\nRulings:\n`;
}

export function plansDir(home, project) {
  return join(home, '.claude', 'agenticdaddy', 'plans', project);
}

// --- phase 4: what is on disk ---

// The folder of an entry that readdirSync lists. Node has parentPath from 20.12 on, and the plugin runs on 20.11.
export const folderOf = (entry) => entry.parentPath ?? entry.path;

// Every folder and file under `dir`: a folder as "dir", a file as a hash of its bytes. Two
// snapshots are equal only when nothing was added, removed or changed.
export function snapshot(dir) {
  if (!existsSync(dir)) return {};
  return Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((entry) => [join(folderOf(entry), entry.name), entry.isDirectory() ? 'dir' : createHash('sha256').update(readFileSync(join(folderOf(entry), entry.name))).digest('hex')])
    .sort(([a], [b]) => (a < b ? -1 : 1)));
}
