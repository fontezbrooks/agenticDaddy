import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { read, update, kind, gitInfo, project, currentSessionId } from '../hooks/lib/state.mjs';
import { tmp, gitRepo, git, write, writeState } from './helpers.mjs';

function withHome(fn) {
  const before = process.env.HOME;
  const home = tmp();
  process.env.HOME = home;
  try { return fn(home); } finally { process.env.HOME = before; }
}

// Catches: a crafted session id writing outside the state folder.
test('refuses a session id with a slash or ..', () => withHome((home) => {
  for (const id of ['../../x', 'a/b', '..', '', 'a\\b']) {
    assert.throws(() => update(id, (s) => s), /session id/);
    assert.throws(() => read(id), /session id/);
  }
  assert.equal(existsSync(join(home, 'x.json')), false);
}));

// Catches: one rule's write erasing a field another rule set.
test('update keeps fields it did not touch', () => withHome(() => {
  update('s1', (s) => ({ ...s, changed: ['/r/a.ts'], unverified: true }));
  update('s1', (s) => ({ ...s, notes: ['n1'] }));
  const s = read('s1');
  assert.deepEqual([s.changed, s.unverified, s.notes], [['/r/a.ts'], true, ['n1']]);
}));

// Catches: a rule crashing on a session's first event.
test('a missing file reads as defaults', () => withHome(() => {
  const s = read('never-written');
  assert.deepEqual([s.changed, s.unverified, s.lastCheck, s.verbs, s.notes, s.activePlan], [[], false, null, [], [], null]);
}));

// Catches: a half-written state file after a crash (the write must go through a rename).
test('update leaves no temporary file behind', () => withHome((home) => {
  update('s1', (s) => ({ ...s, notes: ['a'] }));
  assert.deepEqual(readdirSync(join(home, '.claude', 'agenticdaddy', 'state')), ['s1.json']);
}));

// Catches: a person at the keyboard being told nobody is there, or the reverse.
test('kind is attended for entrypoint cli with no ORCA variables', () => {
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: 'cli' }), 'attended');
});

test('kind is headless for claude -p outside Orca', () => {
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), 'headless');
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' }), 'headless');
  assert.equal(kind({}), 'headless');
});

// The values are the ones this Mac's Orca worker session carried (plan, Rulings, question 4).
test('kind is bot for a dispatched Orca worker', () => {
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: 'orca', ORCA_AGENT_SESSION_ID: 'x', ORCA_TERMINAL_HANDLE: 'structworker_4b041d69' }), 'bot');
});

test('kind is attended for an Orca session that is not a worker', () => {
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: 'orca', ORCA_AGENT_SESSION_ID: 'x', ORCA_TERMINAL_HANDLE: 'term_1' }), 'attended');
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: 'cli', ORCA_TERMINAL_HANDLE: 'term_1' }), 'attended');
});

// Catches: a one-shot run taken for a person because the terminal it was typed in belongs to Orca.
test('claude -p in an Orca terminal is headless', () => {
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: 'sdk-cli', ORCA_TERMINAL_HANDLE: 'term_1' }), 'headless');
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: 'sdk-cli', ORCA_TERMINAL_HANDLE: 'structworker_1' }), 'bot');
});

// Catches: a wrong guess with no way to correct it.
test('AGENTICDADDY_KIND overrides detection, and a bad value is ignored', () => {
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: 'cli', AGENTICDADDY_KIND: 'bot' }), 'bot');
  assert.equal(kind({ CLAUDE_CODE_ENTRYPOINT: 'cli', AGENTICDADDY_KIND: 'robot' }), 'attended');
});

// Catches: each worktree of one repo getting its own records folder, so load finds nothing.
test('a linked worktree has the main repo\'s project name and its own root and branch', () => {
  const base = tmp();
  const repo = gitRepo(join(base, 'mainrepo'));
  const wt = join(base, 'wt-feature');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/x', wt);
  assert.deepEqual(gitInfo(join(repo, 'src')), { root: repo, project: 'mainrepo', branch: 'main' });
  assert.deepEqual(gitInfo(wt), { root: wt, project: 'mainrepo', branch: 'feat/x' });
  assert.equal(project(wt), 'mainrepo');
});

test('outside a git repo there is no git info and the project is the folder name', () => {
  const dir = join(tmp(), 'notes-folder');
  write(join(dir, 'x.txt'), 'x');
  assert.equal(gitInfo(dir), null);
  assert.equal(project(dir), 'notes-folder');
});

// Catches: ad.mjs writing state under the wrong session, or under "undefined".
test('the CLI session id comes from --session, then CLAUDE_CODE_SESSION_ID, then CLAUDE_SESSION_ID', () => {
  assert.equal(currentSessionId({ CLAUDE_CODE_SESSION_ID: 'code', CLAUDE_SESSION_ID: 'old' }, ['--session', 'flag']), 'flag');
  assert.equal(currentSessionId({ CLAUDE_CODE_SESSION_ID: 'code', CLAUDE_SESSION_ID: 'old' }, []), 'code');
  assert.equal(currentSessionId({ CLAUDE_SESSION_ID: 'old' }, []), 'old');
  assert.equal(currentSessionId({}, []), null);
});

// Phase 3, T2. Catches: a session that was running when the plugin was updated crashing ad.mjs changed on a missing list.
test('a state file written before this change reads with edited as an empty list', () => withHome((home) => {
  writeState(home, { changed: ['/r/a.ts'], unverified: true, notes: ['n1'] }, 'old-session');
  const s = read('old-session');
  assert.deepEqual([s.edited, s.changed, s.notes], [[], ['/r/a.ts'], ['n1']]);
}));
