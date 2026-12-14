// Tests for `ad.mjs note` (plugin spec 6.5, 6.8). Phase 2 plan T4.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, basename } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { ad, body, task, plansDir, dispatch, fixture, gitRepo, tmp, readState, writeState, SESSION } from './helpers.mjs';

const repo = gitRepo();
const project = basename(repo);
const TIME = '\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z';

const note = (home, args, extra = {}) => ad(['note', ...args], { home, cwd: repo, extra });
function plan(home) {
  const r = ad(['plan', 'new', '--size', 'small'], { home, cwd: repo, input: body([task(1)]) });
  assert.equal(r.status, 0, r.stderr);
  return join(plansDir(home, project), readdirSync(plansDir(home, project))[0]);
}

// Catches: a ruling that reaches the state and not the plan, so it is gone in the next session.
test('a ruling appears in the state and under Rulings: in the plan', () => {
  const home = tmp();
  const file = plan(home);
  const text = 'Kept the old flag name. Why: three callers use it. Cost if wrong: one rename.';
  assert.equal(note(home, ['--ruling', text]).status, 0);
  assert.equal(note(home, ['--ruling', 'Second ruling.']).status, 0);
  assert.deepEqual(readState(home).rulings, [text, 'Second ruling.']);
  assert.match(readFileSync(file, 'utf8'), new RegExp(`\\nRulings:\\n- ${TIME} Kept the old flag name\\. Why: three callers use it\\. Cost if wrong: one rename\\.\\n- ${TIME} Second ruling\\.\\n$`));
  assert.deepEqual(readState(home).notes, []);
});

test('a ruling with no plan goes to the state only and exits 0', () => {
  const home = tmp();
  assert.equal(note(home, ['--ruling', 'No plan here.']).status, 0);
  assert.deepEqual(readState(home).rulings, ['No plan here.']);
});

test('with no session id a ruling still goes into the plan, and a plain note exits 1', () => {
  const home = tmp();
  const file = plan(home);
  const none = { CLAUDE_CODE_SESSION_ID: '' };
  assert.equal(note(home, ['--ruling', 'Written with no session.'], none).status, 0);
  assert.match(readFileSync(file, 'utf8'), /Written with no session\.\n$/);
  const r = note(home, ['a plain note'], none);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no session/i);
});

test('a note appears in the output of load after compaction', () => {
  const home = tmp();
  note(home, ['the staging tenant is tenant-b']);
  const r = dispatch('SessionStart', { ...fixture('SessionStart/startup.json'), session_id: SESSION, cwd: repo, source: 'compact' }, home);
  assert.ok(r.stdout.includes('Notes:\n- the staging tenant is tenant-b\n'), r.stdout);
});

test('tried: is added by --tried', () => {
  const home = tmp();
  note(home, ['--tried', 'restarting the daemon, no change']);
  assert.deepEqual(readState(home).notes, ['tried: restarting the daemon, no change']);
});

// Catches: notes growing without limit, so every compaction reprints all of them.
test('the 31st note drops the oldest, and the 51st ruling drops the oldest', () => {
  const home = tmp();
  writeState(home, { notes: Array.from({ length: 30 }, (_, i) => `note ${i + 1}`), rulings: Array.from({ length: 50 }, (_, i) => `ruling ${i + 1}`) });
  note(home, ['note 31']);
  note(home, ['--ruling', 'ruling 51']);
  const s = readState(home);
  assert.deepEqual([s.notes.length, s.notes[0], s.notes[29]], [30, 'note 2', 'note 31']);
  assert.deepEqual([s.rulings.length, s.rulings[0], s.rulings[49]], [50, 'ruling 2', 'ruling 51']);
});

test('a token in a note or a ruling is masked, in the state and in the plan', () => {
  const home = tmp();
  const file = plan(home);
  note(home, ['use ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 to push']);
  note(home, ['--ruling', 'the key is ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789']);
  const s = readState(home);
  assert.deepEqual([s.notes, s.rulings], [['use [masked] to push'], ['the key is [masked]']]);
  assert.equal(readFileSync(file, 'utf8').includes('ghp_'), false);
});

test('a note with a newline is stored as one line, and a long one is cut at 300 characters', () => {
  const home = tmp();
  const file = plan(home);
  note(home, ['first line\nsecond line']);
  note(home, ['--ruling', `line one\n- [ ] T9 not a task\n${'x'.repeat(400)}`]);
  const s = readState(home);
  assert.equal(s.notes[0], 'first line second line');
  assert.equal(s.rulings[0].length, 300);
  assert.equal(/\n- \[ \] T9/.test(readFileSync(file, 'utf8')), false, 'a ruling cannot add a task line to the plan');
});

test('note with no text exits 2 and stores nothing', () => {
  const home = tmp();
  for (const args of [[], [''], ['   '], ['--ruling'], ['--tried', '']]) assert.equal(note(home, args).status, 2, JSON.stringify(args));
  assert.equal(readState(home), null);
});

// The verify hook also writes to notes. A run of its stop notes must not push out a real note.
test('repeated stops with unchecked edits leave one verify note, and real notes stay', () => {
  const home = tmp();
  note(home, ['a real note']);
  writeState(home, { ...readState(home), changed: [join(repo, 'src', 'a.ts')], unverified: true });
  for (let i = 0; i < 40; i++) dispatch(['Stop', 'verify'], { ...fixture('Stop/stop.json'), session_id: SESSION, cwd: repo, stop_hook_active: true }, home);
  const notes = readState(home).notes;
  assert.deepEqual(notes, ['a real note', 'verify: the turn stopped with unchecked edits (1 file(s)).']);
});

// --- phase 3, T4: note --list ---

// Catches: a plain note printed as something that was tried.
test('--list --tried prints only the tried notes, oldest first', () => {
  const home = tmp();
  note(home, ['--tried', 'the cache is stale -> no, same failure with it off']);
  note(home, ['the staging tenant is tenant-b']);
  note(home, ['--tried', 'fix: bump the timeout -> failed: still times out']);
  const r = note(home, ['--list', '--tried']);
  assert.deepEqual([r.status, r.stdout], [0, 'Tried:\n- the cache is stale -> no, same failure with it off\n- fix: bump the timeout -> failed: still times out\n']);
});

test('--list prints every note', () => {
  const home = tmp();
  note(home, ['--tried', 'restarting the daemon, no change']);
  note(home, ['the staging tenant is tenant-b']);
  const r = note(home, ['--list']);
  assert.deepEqual([r.status, r.stdout], [0, 'Notes:\n- tried: restarting the daemon, no change\n- the staging tenant is tenant-b\n']);
});

// Catches: troubleshoot opening with "Shell command failed" in a session that has no notes yet. The skill injects this command.
test('--list --tried with no notes prints Tried: none and exits 0', () => {
  const home = tmp();
  assert.deepEqual([note(home, ['--list', '--tried']).status, note(home, ['--list', '--tried']).stdout], [0, 'Tried: none\n']);
  note(home, ['a plain note']);
  assert.equal(note(home, ['--list', '--tried']).stdout, 'Tried: none\n');
  assert.equal(note(tmp(), ['--list']).stdout, 'Notes: none\n');
});

test('--list with no session id prints Notes: none and exits 0', () => {
  const none = { CLAUDE_CODE_SESSION_ID: '' };
  const r = note(tmp(), ['--list'], none);
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, 'Notes: none\n', '']);
  assert.deepEqual([note(tmp(), ['--list', '--tried'], none).status, note(tmp(), ['--list', '--tried'], none).stdout], [0, 'Tried: none\n']);
});

test('--list with text, or with --ruling, exits 2 and stores nothing', () => {
  const home = tmp();
  for (const args of [['--list', 'some text'], ['--list', '--tried', 'x'], ['--list', '--ruling'], ['--list', '--ruling', 'x']]) {
    const r = note(home, args);
    assert.deepEqual([r.status, r.stdout], [2, ''], JSON.stringify(args));
  }
  assert.equal(readState(home), null);
});

test('the verify rule\'s stop note is not printed by --list --tried', () => {
  const home = tmp();
  note(home, ['--tried', 'one thing']);
  writeState(home, { ...readState(home), changed: [join(repo, 'src', 'a.ts')], unverified: true });
  dispatch(['Stop', 'verify'], { ...fixture('Stop/stop.json'), session_id: SESSION, cwd: repo, stop_hook_active: true }, home);
  assert.equal(readState(home).notes.length, 2);
  assert.equal(note(home, ['--list', '--tried']).stdout, 'Tried:\n- one thing\n');
});

// Catches: reading the list writing a state file for a session that had none.
test('--list writes nothing', () => {
  const home = tmp();
  note(home, ['--list']);
  note(home, ['--list', '--tried']);
  assert.equal(readState(home), null);
});
