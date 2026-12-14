// Tests for the verb rule (UserPromptExpansion) and the save rule (Stop async, SessionEnd). Plan T10, T16.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, basename } from 'node:path';
import { readFileSync, readdirSync, existsSync, utimesSync, renameSync } from 'node:fs';
import { parseHeader } from '../hooks/lib/record.mjs';
import { ad, body, task, plansDir, dispatch, fixture, gitRepo, tmp, write, readState, writeState, SESSION } from './helpers.mjs';

const expansion = fixture('verb/user-prompt-expansion.json');
const stopEvent = fixture('Stop/stop.json');
const endEvent = fixture('SessionEnd/end.json');
const TRANSCRIPT = join(import.meta.dirname, 'fixtures', 'transcript', 'session.jsonl');
const repo = gitRepo();
const project = basename(repo);

// --- verb ---

function typed(home, verb, args = '', cwd = repo, extra = {}) {
  const input = { ...expansion, session_id: SESSION, cwd, command_name: `ad:${verb}`, command_args: args, prompt: `/ad:${verb} ${args}` };
  const r = dispatch('UserPromptExpansion', { ...input, ...extra }, home);
  assert.deepEqual([r.status, r.stdout], [0, '']);
}

// A plan written by hand in the plugin spec 6.4 format.
function plan(home, name, { status = 'draft', worktree = repo, ageSeconds = 0, proj = project } = {}) {
  const text = `---\nstatus: ${status}\napproved:${status === 'approved' ? ' 2026-12-01T00:00:00.000Z, by: size' : ''}\nsize: standard\nworktree: ${worktree}   branch: feat/x   design: none\n---\n# ${name}\nGoal: test.\n\n- [ ] T1 one\n  status: draft is only text here\n\nRulings:\n`;
  const file = write(join(home, '.claude', 'agenticdaddy', 'plans', proj, `${name}.md`), text);
  const when = new Date(Date.now() - ageSeconds * 1000);
  utimesSync(file, when, when);
  return { file, text };
}

test('a typed /ad:task logs the verb and arguments', () => {
  const home = tmp();
  typed(home, 'task', 'execute "fix the login flake"');
  typed(home, 'git', 'x'.repeat(300));
  const verbs = readState(home).verbs;
  assert.deepEqual(verbs.map((v) => [v.verb, v.args.length]), [['task', 29], ['git', 200]]);
  assert.equal(verbs[0].args, 'execute "fix the login flake"');
});

// Catches: another plugin's or a built-in command being logged, or stamping a plan.
test('a command that is not the plugin\'s own is ignored', () => {
  const home = tmp();
  plan(home, 'p1');
  typed(home, 'implement', '', repo, { command_name: 'sc:implement' });
  typed(home, 'implement', '', repo, { command_name: 'implement' });
  assert.equal(readState(home), null);
});

// A draft written by the real CLI: `ad.mjs plan new`, standard size, attended. `daysOld` moves the date in its file name back.
function draft(home, { daysOld = 0, title = 'Add slugify' } = {}) {
  const r = ad(['plan', 'new', '--size', 'standard'], { home, cwd: repo, input: body([task(1), task(2)], title), extra: { CLAUDE_CODE_SESSION_ID: 'planner' } });
  assert.equal(r.status, 0, r.stderr);
  const dir = plansDir(home, project);
  const name = readdirSync(dir).find((n) => readFileSync(join(dir, n), 'utf8').includes(`# ${title}\n`));
  const date = new Date(Date.now() - daysOld * 86400000).toISOString().slice(0, 10);
  const file = join(dir, name.replace(/^\d{4}-\d\d-\d\d/, date));
  renameSync(join(dir, name), file);
  return { file, text: readFileSync(file, 'utf8') };
}

test('a bare /ad:implement stamps a draft that plan new wrote, by: typed', () => {
  const home = tmp();
  const { file, text } = draft(home);
  assert.deepEqual(text.split('\n').slice(1, 3), ['status: draft', 'approved:']);
  typed(home, 'implement');
  const lines = readFileSync(file, 'utf8').split('\n');
  assert.equal(lines[1], 'status: approved');
  assert.match(lines[2], /^approved: \d{4}-\d\d-\d\dT[\d:.]+Z, by: typed$/);
  const before = text.split('\n');
  assert.deepEqual(lines.filter((_, i) => i !== 1 && i !== 2), before.filter((_, i) => i !== 1 && i !== 2), 'only those two lines change');
  assert.equal(readState(home).activePlan, file);
  // The plan is now one that ad.mjs done accepts.
  assert.equal(ad(['done', 'T1'], { home, cwd: repo }).status, 0);
});

// Open question 1. Catches: "/ad:implement fix the login bug" approving an unrelated plan that was waiting.
test('/ad:implement with words after it stamps nothing and logs the verb', () => {
  const home = tmp();
  const { file, text } = draft(home);
  typed(home, 'implement', 'fix the flaky checkout test');
  typed(home, 'implement', ' x ');
  assert.equal(readFileSync(file, 'utf8'), text);
  const s = readState(home);
  assert.deepEqual(s.verbs.map((v) => [v.verb, v.args]), [['implement', 'fix the flaky checkout test'], ['implement', ' x ']]);
  assert.equal(s.activePlan, null);
});

test('/ad:implement followed only by spaces is the bare command', () => {
  const home = tmp();
  const { file } = draft(home);
  typed(home, 'implement', '  ');
  assert.equal(readFileSync(file, 'utf8').split('\n')[1], 'status: approved');
});

// Open question 2. Catches: a bare /ad:implement approving a plan from three weeks ago.
test('a draft older than 7 days is not stamped, and one 7 days old is', () => {
  const stale = tmp();
  const old = draft(stale, { daysOld: 8 });
  typed(stale, 'implement');
  assert.equal(readFileSync(old.file, 'utf8'), old.text);
  assert.deepEqual(readState(stale).verbs.map((v) => v.verb), ['implement']);
  assert.equal(readState(stale).activePlan, null);

  const fresh = tmp();
  const week = draft(fresh, { daysOld: 7 });
  typed(fresh, 'implement');
  assert.equal(readFileSync(week.file, 'utf8').split('\n')[1], 'status: approved');
});

// Catches: a ruling added to an old draft making it look new again.
test('a stale draft stays stale after a ruling is written into it', () => {
  const home = tmp();
  const old = draft(home, { daysOld: 20 });
  assert.equal(ad(['note', '--ruling', 'still thinking', '--plan', old.file], { home, cwd: repo }).status, 0);
  typed(home, 'implement');
  assert.equal(readFileSync(old.file, 'utf8').split('\n')[1], 'status: draft');
});

test('a draft with no approved line gets one', () => {
  const home = tmp();
  const file = write(join(plansDir(home, project), 'handmade.md'), `---\nstatus: draft\nsize: standard\nworktree: ${repo}\nbranch: main\ndesign: none\n---\n${body([task(1)])}`);
  typed(home, 'implement');
  const lines = readFileSync(file, 'utf8').split('\n');
  assert.equal(lines[1], 'status: approved');
  assert.match(lines[2], /^approved: \S+, by: typed$/);
  assert.deepEqual(lines.slice(3, 8), ['size: standard', `worktree: ${repo}`, 'branch: main', 'design: none', '---']);
});

test('/ad:implement stamps the newest draft for this worktree', () => {
  const home = tmp();
  const older = plan(home, 'older', { ageSeconds: 3600 });
  const newest = plan(home, 'newest', { ageSeconds: 60 });
  typed(home, 'implement');
  const lines = readFileSync(newest.file, 'utf8').split('\n');
  assert.equal(lines[1], 'status: approved');
  assert.match(lines[2], /^approved: \d{4}-\d\d-\d\dT[\d:.]+Z, by: typed$/);
  // Only those two lines change.
  const before = newest.text.split('\n');
  assert.deepEqual(lines.filter((_, i) => i !== 1 && i !== 2), before.filter((_, i) => i !== 1 && i !== 2));
  // Catches: approving the wrong plan.
  assert.equal(readFileSync(older.file, 'utf8'), older.text, 'an older draft stays draft');
  assert.equal(readState(home).activePlan, newest.file);
  assert.deepEqual(readState(home).verbs.map((v) => v.verb), ['implement']);
});

test('a draft for another worktree is untouched', () => {
  const home = tmp();
  const other = plan(home, 'other', { worktree: '/Users/dev/elsewhere' });
  typed(home, 'implement');
  assert.equal(readFileSync(other.file, 'utf8'), other.text);
});

test('an approved plan is untouched', () => {
  const home = tmp();
  const done = plan(home, 'done', { status: 'approved' });
  typed(home, 'implement');
  assert.equal(readFileSync(done.file, 'utf8'), done.text);
});

test('no draft: the verb is logged and no plan file changes', () => {
  const home = tmp();
  typed(home, 'implement');
  assert.deepEqual(readState(home).verbs.map((v) => [v.verb, v.args]), [['implement', '']]);
  assert.equal(existsSync(join(home, '.claude', 'agenticdaddy', 'plans')), false);
});

test('a verb other than implement stamps nothing', () => {
  const home = tmp();
  const p = plan(home, 'p1');
  typed(home, 'plan', 'something');
  assert.equal(readFileSync(p.file, 'utf8'), p.text);
});

// --- save ---

function sessionsDir(home, proj = project) {
  return join(home, '.claude', 'agenticdaddy', 'sessions', proj);
}
function save(home, { event = 'Stop', extra = {}, input = {}, transcript = TRANSCRIPT } = {}) {
  const base = event === 'Stop' ? stopEvent : endEvent;
  const r = dispatch(event === 'Stop' ? ['Stop', 'save'] : 'SessionEnd', { ...base, session_id: SESSION, cwd: repo, transcript_path: transcript, ...input }, home, extra);
  assert.deepEqual([r.status, r.stdout], [0, '']);
  const dir = sessionsDir(home);
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.md')) : [];
}

test('a Stop event writes a record with the transcript\'s first prompt and the state\'s changed files', () => {
  const home = tmp();
  writeState(home, { changed: [join(repo, 'src', 'a.ts')], checks: [{ command: 'npm test', exit: 0 }], verbs: [{ verb: 'task', args: 'go' }] });
  const files = save(home);
  // The fixture transcript's first record is stamped 2026-12-10 or 11 (UTC); the name carries that date.
  assert.equal(files.length, 1);
  assert.match(files[0], new RegExp(`^\\d{4}-\\d\\d-\\d\\d-${SESSION}\\.md$`));
  const text = readFileSync(join(sessionsDir(home), files[0]), 'utf8');
  const h = parseHeader(text);
  assert.deepEqual([h.session, h.kind, h.project, h.worktree, h.branch], [SESSION, 'attended', project, repo, 'main']);
  for (const want of ['Do exactly these steps, in order', join(repo, 'src', 'a.ts'), '`npm test` exit 0', '/ad:task go', stopEvent.last_assistant_message]) {
    assert.ok(text.includes(want), `missing: ${want}`);
  }
});

// Catches: a new file per turn instead of one per session.
test('a second Stop in the same session overwrites the same file', () => {
  const home = tmp();
  const first = save(home);
  const second = save(home, { input: { last_assistant_message: 'second turn answer' } });
  assert.deepEqual(second, first);
  assert.ok(readFileSync(join(sessionsDir(home), second[0]), 'utf8').includes('second turn answer'));
});

test('SessionEnd writes the record too, with the transcript\'s last message', () => {
  const home = tmp();
  const files = save(home, { event: 'SessionEnd' });
  assert.equal(files.length, 1);
  assert.ok(readFileSync(join(sessionsDir(home), files[0]), 'utf8').includes('pong frommodel'));
});

function oldRecord(home, kind, daysOld) {
  const date = new Date(Date.now() - daysOld * 86400000).toISOString().slice(0, 10);
  return write(join(sessionsDir(home), `${date}-old-${kind}-${daysOld}.md`), `---\nsession: old-${kind}\nkind: ${kind}\nproject: ${project}\n---\n# old\n`);
}

// Catches: retention deleting attended records, which would empty search.
test('a headless record 31 days old is removed; attended and bot records 31 days old are kept', () => {
  const home = tmp();
  const gone = oldRecord(home, 'headless', 31);
  const kept = [oldRecord(home, 'attended', 31), oldRecord(home, 'bot', 31), oldRecord(home, 'headless', 29)];
  save(home);
  assert.equal(existsSync(gone), false);
  for (const file of kept) assert.equal(existsSync(file), true, basename(file));
});

test('the session kind comes from the environment the hook runs in', () => {
  const home = tmp();
  const files = save(home, { extra: { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' } });
  assert.equal(parseHeader(readFileSync(join(sessionsDir(home), files[0]), 'utf8')).kind, 'headless');
});

test('verify\'s stop note appears in the record', () => {
  const home = tmp();
  writeState(home, { changed: [join(repo, 'src', 'a.ts')], unverified: true });
  dispatch(['Stop', 'verify'], { ...stopEvent, session_id: SESSION, cwd: repo, stop_hook_active: true }, home);
  const files = save(home);
  assert.match(readFileSync(join(sessionsDir(home), files[0]), 'utf8'), /stopped with unchecked edits/);
});

test('the plan path and its progress are in the header', () => {
  const home = tmp();
  const file = write(join(home, 'plan.md'), '---\nstatus: approved\n---\n- [x] T1 a\n- [ ] T2 b\n- [x] T3 c\n');
  writeState(home, { activePlan: file });
  const files = save(home);
  const h = parseHeader(readFileSync(join(sessionsDir(home), files[0]), 'utf8'));
  assert.deepEqual([h.plan, h.progress], [file, '2/3']);
});

test('a token in a typed prompt is masked on disk', () => {
  const home = tmp();
  const transcript = write(join(home, 't.jsonl'), JSON.stringify({ type: 'user', timestamp: '2026-12-10T10:00:00.000Z', message: { role: 'user', content: 'use ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 to push' } }) + '\n');
  const files = save(home, { transcript });
  const text = readFileSync(join(sessionsDir(home), files[0]), 'utf8');
  assert.equal(text.includes('ghp_'), false);
  assert.ok(text.includes('use [masked] to push'));
  assert.equal(files[0], `2026-12-10-${SESSION}.md`);
});

test('malformed input exits 0 with no output and writes nothing', () => {
  const home = tmp();
  for (const args of [['Stop', 'save'], 'SessionEnd']) {
    const r = dispatch(args, '{bad', home);
    assert.deepEqual([r.status, r.stdout], [0, '']);
  }
  assert.equal(existsSync(join(home, '.claude')), false);
});

test('save still runs in the minimal profile', () => {
  const home = tmp();
  assert.equal(save(home, { extra: { AGENTICDADDY_PROFILE: 'minimal' } }).length, 1);
});
