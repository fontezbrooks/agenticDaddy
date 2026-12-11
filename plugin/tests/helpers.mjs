// Test utilities. Every test gets its own HOME so nothing real is touched.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, realpathSync, existsSync } from 'node:fs';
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

export function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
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

// A clean environment: only what a hook process needs, plus what the test sets.
export function env(home, extra = {}) {
  return { HOME: home, PATH: process.env.PATH, CLAUDE_CODE_ENTRYPOINT: 'cli', ...extra };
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
