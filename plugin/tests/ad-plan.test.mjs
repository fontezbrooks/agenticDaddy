// Tests for `ad.mjs plan new | status | abandon` (plugin spec 6.2, 6.4, 11). Phase 2 plan T2.
// Every test runs the real CLI in a temporary repo with its own HOME.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, basename } from 'node:path';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { parseHeader } from '../hooks/lib/record.mjs';
import { ad, body, task, plansDir, dispatch, fixture, git, gitRepo, tmp, write, readState, writeState, SESSION } from './helpers.mjs';

const repo = gitRepo();
const project = basename(repo);
const TRANSCRIPT = join(import.meta.dirname, 'fixtures', 'transcript', 'session.jsonl');

const files = (home, proj = project) => (existsSync(plansDir(home, proj)) ? readdirSync(plansDir(home, proj)).sort() : []);
const newPlan = (home, tasks, { size = 'standard', cwd = repo, extra = {}, title, more = [] } = {}) =>
  ad(['plan', 'new', '--size', size, ...more], { home, cwd, input: body(tasks, title), extra });
const only = (home) => {
  const names = files(home);
  assert.equal(names.length, 1, names.join(', '));
  return join(plansDir(home, project), names[0]);
};
const frontOf = (file) => readFileSync(file, 'utf8').split('\n').slice(0, 8);

// A plan whose tasks were all ticked `ageMs` ago, written by hand: no command back-dates a Done line.
function finished(home, name, ageMs) {
  const at = new Date(Date.now() - ageMs).toISOString();
  const tasks = [1, 2].map((n) => task(n).replace('- [ ]', '- [x]') + `  Done: ${at} exit 0 ok\n`);
  return write(join(plansDir(home, project), name), `---\nstatus: done\napproved: ${at}, by: size\nsize: small\nworktree: ${repo}\nbranch: main\ndesign: none\n---\n${body(tasks, 'Finished work')}`);
}

// --- plan new ---

test('a valid small plan is written as approved, by: size', () => {
  const home = tmp();
  const r = newPlan(home, [task(1), task(2)], { size: 'small' });
  assert.equal(r.status, 0, r.stderr);
  const file = only(home);
  const front = frontOf(file);
  assert.equal(front[1], 'status: approved');
  assert.match(front[2], /^approved: \d{4}-\d\d-\d\dT[\d:.]+Z, by: size$/);
  assert.deepEqual(front.slice(3), ['size: small', `worktree: ${repo}`, 'branch: main', 'design: none', '---']);
  assert.ok(r.stdout.includes(file) && /approved, by: size/.test(r.stdout), r.stdout);
  assert.match(readFileSync(file, 'utf8'), /\nRulings:\n$/);
});

// Catches: a standard plan created as approved while a person is there, which lets the model run its own plan.
test('a valid standard plan in an attended session is written as draft with an empty approved line', () => {
  const home = tmp();
  const r = newPlan(home, [task(1), task(2), task(3), task(4)]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(frontOf(only(home)).slice(1, 4), ['status: draft', 'approved:', 'size: standard']);
  assert.match(r.stdout, /draft/);
  assert.match(r.stdout, /\/ad:implement/);
});

test('a large plan in an attended session is a draft too, with the design path it was given', () => {
  const home = tmp();
  newPlan(home, [task(1)], { size: 'large', more: ['--design', 'docs/design/x.md'] });
  const front = frontOf(only(home));
  assert.deepEqual([front[1], front[3], front[6]], ['status: draft', 'size: large', 'design: docs/design/x.md']);
});

test('a standard plan in a bot or headless session is approved, by: unattended', () => {
  const bot = tmp();
  writeState(bot, { kind: 'bot' });
  newPlan(bot, [task(1)]);
  assert.match(frontOf(only(bot))[2], /^approved: \S+, by: unattended$/);
  assert.equal(frontOf(only(bot))[1], 'status: approved');
  // No state yet: the kind comes from the environment the command runs in.
  const headless = tmp();
  newPlan(headless, [task(1)], { extra: { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' } });
  assert.match(frontOf(only(headless))[2], /by: unattended$/);
});

// Catches: the model approving its own plan by putting a variable in front of the command.
test('the kind the load rule recorded wins over the command\'s environment', () => {
  const home = tmp();
  writeState(home, { kind: 'attended' });
  newPlan(home, [task(1)], { extra: { AGENTICDADDY_KIND: 'bot' } });
  assert.deepEqual(frontOf(only(home)).slice(1, 3), ['status: draft', 'approved:']);
});

// Catches: a plan the format check rejected being written anyway.
test('an invalid plan writes no file and exits 1 with the problem on standard error', () => {
  const home = tmp();
  const r = newPlan(home, [task(1), task(2, { test: 'new', catches: '' })]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^T2\b.*Catches/m);
  assert.equal(r.stdout, '');
  assert.deepEqual(files(home), []);
  assert.equal(readState(home), null);
});

test('--size small with 4 tasks exits 1 and writes nothing', () => {
  const home = tmp();
  const r = newPlan(home, [task(1), task(2), task(3), task(4)], { size: 'small' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /small.*3 tasks/);
  assert.deepEqual(files(home), []);
});

// Phase 7. Catches: a person approving a plan whose check is refused only when the work is under way.
test('a plan whose check guard would deny is not written, and every such task is named', () => {
  const home = tmp();
  const r = newPlan(home, [task(1, { check: 'git reset --hard' }), task(2), task(3, { check: 'npm test && rm -rf /' })]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^T1: agenticDaddy guard: git reset would delete uncommitted changes/m);
  assert.match(r.stderr, /^T3: agenticDaddy guard: rm -rf on \/ would delete/m);
  assert.equal(/^T2\b/m.test(r.stderr), false);
  assert.deepEqual(files(home), []);
});

// Catches: a rule that refuses the checks plans are made of.
test('checks that only look are written: a test run, a reset without --hard, a scratch folder removed', () => {
  const checks = ['node --test test/a.test.js', 'test -s reports/run.png', 'git diff --exit-code', 'rm -rf /tmp/ad-out && mkdir /tmp/ad-out'];
  for (const check of checks) assert.equal(newPlan(tmp(), [task(1, { check })]).status, 0, check);
});

// Catches: front matter sent by the model (status: approved) being kept.
test('a body that brings its own front matter is refused', () => {
  const home = tmp();
  const r = ad(['plan', 'new', '--size', 'standard'], { home, cwd: repo, input: `---\nstatus: approved\napproved: now, by: typed\n---\n${body([task(1)])}` });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /front matter/);
  assert.deepEqual(files(home), []);
});

// Catches: evidence that only red and done may write (a tick, a Red: or Done: line) arriving in a new plan's body.
test('a body with a ticked task, a Red line or a Done line is refused', () => {
  const home = tmp();
  const bodies = {
    ticked: body([task(1).replace('- [ ]', '- [x]')]),
    red: body([task(1, { test: 'new', catches: 'an empty slug' }) + '  Red: supplied in body\n']),
    done: body([task(1) + '  Done: 2026-12-14T10:00:00.000Z exit 0 ok\n']),
  };
  for (const [name, input] of Object.entries(bodies)) {
    const r = ad(['plan', 'new', '--size', 'small'], { home, cwd: repo, input });
    assert.equal(r.status, 1, name);
    assert.match(r.stderr, /^T1\b.*(ticked|Red:|Done:)/m, name);
  }
  assert.deepEqual(files(home), []);
});

test('a missing or unknown --size, or a missing subcommand, is a usage error', () => {
  const home = tmp();
  for (const args of [['plan', 'new'], ['plan', 'new', '--size', 'tiny'], ['plan'], ['plan', 'approve'], ['plan', 'new', '--size', 'small', '--approve']]) {
    const r = ad(args, { home, cwd: repo, input: body([task(1)]) });
    assert.equal(r.status, 2, args.join(' '));
  }
  assert.deepEqual(files(home), []);
});

// Catches: a plan showing up as an untracked file in someone's repo.
test('the file lands in plans/<project>/ under HOME and nothing appears in the repo', () => {
  const home = tmp();
  const own = gitRepo();
  newPlan(home, [task(1)], { cwd: join(own, 'src') });
  const names = files(home, basename(own));
  assert.equal(names.length, 1);
  assert.match(names[0], /^\d{4}-\d\d-\d\d-add-slugify\.md$/);
  assert.equal(git(own, 'status', '--porcelain'), '');
  assert.equal(readFileSync(join(plansDir(home, basename(own)), names[0]), 'utf8').split('\n')[4], `worktree: ${own}`);
});

// Catches: two plans with the same title overwriting each other.
test('a second plan with the same title gets a different file name', () => {
  const home = tmp();
  newPlan(home, [task(1, { title: 'first version' })], { size: 'small' });
  newPlan(home, [task(1, { title: 'second version' })], { size: 'small' });
  const names = files(home);
  assert.equal(names.length, 2);
  const text = (suffix) => readFileSync(join(plansDir(home, project), names.find((name) => name.endsWith(suffix))), 'utf8');
  assert.ok(text('-add-slugify.md').includes('first version'));
  assert.ok(text('-add-slugify-2.md').includes('second version'));
});

// Catches: a bare /ad:implement approving a draft the person has forgotten (plan decision 6).
test('an older draft for this worktree becomes abandoned, and a draft for another worktree does not', () => {
  const home = tmp();
  const other = gitRepo(join(tmp(), project)); // same project name, another worktree path
  newPlan(home, [task(1)], { title: 'Old idea' });
  newPlan(home, [task(1)], { title: 'Elsewhere', cwd: other });
  newPlan(home, [task(1)], { title: 'New idea' });
  const status = Object.fromEntries(files(home).map((name) => [name.replace(/^\d{4}-\d\d-\d\d-|\.md$/g, ''), readFileSync(join(plansDir(home, project), name), 'utf8').split('\n')[1]]));
  assert.deepEqual(status, { 'old-idea': 'status: abandoned', elsewhere: 'status: draft', 'new-idea': 'status: draft' });
});

test('plan new sets activePlan in the state', () => {
  const home = tmp();
  newPlan(home, [task(1)]);
  assert.equal(readState(home).activePlan, only(home));
});

// --- plan status ---

const status = (home, { cwd = repo, extra = {}, more = [] } = {}) => ad(['plan', 'status', ...more], { home, cwd, extra });

test('plan status on a plan with T1 ticked names T2 as next, in full', () => {
  const home = tmp();
  newPlan(home, [task(1), task(2, { title: 'wire it up', change: 'call slugify from the router.', check: 'node --test test/router.test.js' }), task(3), task(4)]);
  const file = only(home);
  write(file, readFileSync(file, 'utf8').replace('- [ ] T1', '- [x] T1'));
  const r = status(home);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n');
  assert.equal(lines[0], `Plan: ${file} (status: draft, 1/4 tasks done, next: T2 wire it up)`);
  assert.ok(r.stdout.includes('# Add slugify\nGoal: a goal.\nConstraints: none.'));
  assert.ok(r.stdout.includes('- [x] T1 task 1\n- [ ] T2 wire it up\n- [ ] T3 task 3\n- [ ] T4 task 4'));
  assert.ok(r.stdout.includes('Next task:\n- [ ] T2 wire it up\n  Files: src/f2.js\n  Change: call slugify from the router.\n  Test: none   Catches: n/a\n  Check: node --test test/router.test.js   Expected: exit 0\n  Review focus: nothing\n'));
  assert.equal(r.stdout.includes('Change: do the thing.'), false, 'only the next task is printed in full');
});

// The implement skill opens with this command's output. A non-zero exit would replace the skill's text with an error (spike S3).
test('plan status with no plan prints Plan: none and exits 0', () => {
  const r = status(tmp());
  assert.deepEqual([r.status, r.stdout], [0, 'Plan: none\n']);
});

test('plan status on a draft, attended, ends with the waiting line', () => {
  const home = tmp();
  newPlan(home, [task(1)]);
  assert.ok(status(home).stdout.endsWith('\nWaiting for approval: the person types /ad:implement.\n'));
  // An approved plan has no waiting line.
  const small = tmp();
  newPlan(small, [task(1)], { size: 'small' });
  assert.equal(/Waiting for approval/.test(status(small).stdout), false);
  assert.match(status(small).stdout, /^Approved: \S+, by: size$/m);
});

// Open question 2: a draft that waited more than 7 days is shown as stale.
test('plan status on a draft more than 7 days old says it is stale and names /ad:plan', () => {
  const home = tmp();
  const old = new Date(Date.now() - 9 * 86400000).toISOString().slice(0, 10);
  write(join(plansDir(home, project), `${old}-old.md`), `---\nstatus: draft\napproved:\nsize: standard\nworktree: ${repo}\nbranch: main\ndesign: none\n---\n${body([task(1)])}`);
  const out = status(home).stdout;
  assert.match(out, /more than 7 days old/);
  assert.match(out, /\/ad:plan/);
  assert.equal(/Waiting for approval/.test(out), false);
});

test('plan status shows the rulings, and stays under 4,000 characters with the waiting line kept', () => {
  const home = tmp();
  newPlan(home, Array.from({ length: 30 }, (_, i) => task(i + 1, { title: `task ${i + 1} ${'t'.repeat(150)}` })));
  const file = only(home);
  write(file, readFileSync(file, 'utf8') + '- 2026-12-14T10:00:00.000Z keep the old flag\n');
  const out = status(home).stdout;
  assert.ok(out.length <= 4000, `${out.length}`);
  assert.ok(out.endsWith('\nWaiting for approval: the person types /ad:implement.\n'));
  const short = tmp();
  newPlan(short, [task(1)]);
  write(only(short), readFileSync(only(short), 'utf8') + '- 2026-12-14T10:00:00.000Z keep the old flag\n');
  assert.ok(status(short).stdout.includes('Rulings:\n- 2026-12-14T10:00:00.000Z keep the old flag\n'));
});

test('plan status sets activePlan when the state has none, and leaves one that is set', () => {
  const home = tmp();
  newPlan(home, [task(1)], { extra: { CLAUDE_CODE_SESSION_ID: 'writer' } });
  assert.equal(readState(home), null);
  status(home);
  assert.equal(readState(home).activePlan, only(home));
  writeState(home, { activePlan: '/somewhere/else.md' });
  status(home, { more: ['--plan', only(home)] });
  assert.equal(readState(home).activePlan, '/somewhere/else.md');
});

// /ad:verify often runs in a fresh session right after the last task was ticked.
test('plan status in a fresh session finds a plan finished an hour ago, prints it as done and sets activePlan', () => {
  const home = tmp();
  finished(home, '2026-12-01-older.md', 3 * 3600000);
  const file = finished(home, '2026-12-02-newer.md', 3600000);
  const r = status(home);
  assert.equal(r.stdout.split('\n')[0], `Plan: ${file} (status: done, 2/2 tasks done)`);
  assert.equal(readState(home).activePlan, file);
});

test('plan status does not pick a plan finished two days ago', () => {
  const home = tmp();
  finished(home, '2026-12-01-old.md', 2 * 86400000);
  assert.equal(status(home).stdout, 'Plan: none\n');
  assert.equal(readState(home), null);
});

test('after that plan status, a Stop event writes a record whose header names the plan and its N/N progress', () => {
  const home = tmp();
  const file = finished(home, '2026-12-02-newer.md', 3600000);
  status(home);
  const r = dispatch(['Stop', 'save'], { ...fixture('Stop/stop.json'), session_id: SESSION, cwd: repo, transcript_path: TRANSCRIPT }, home);
  assert.deepEqual([r.status, r.stdout], [0, '']);
  const dir = join(home, '.claude', 'agenticdaddy', 'sessions', project);
  const header = parseHeader(readFileSync(join(dir, readdirSync(dir).find((n) => n.endsWith('.md'))), 'utf8'));
  assert.deepEqual([header.plan, header.progress], [file, '2/2']);
});

// --- plan abandon ---

test('plan abandon sets status: abandoned, and the plan is no longer the open one', () => {
  const home = tmp();
  newPlan(home, [task(1)]);
  const file = only(home);
  const r = ad(['plan', 'abandon'], { home, cwd: repo });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(file, 'utf8').split('\n')[1], 'status: abandoned');
  assert.equal(readState(home).activePlan, null);
  assert.equal(status(home).stdout, 'Plan: none\n');
});

test('plan abandon on a done plan exits 1 and changes nothing', () => {
  const home = tmp();
  const file = finished(home, '2026-12-02-x.md', 60000);
  const before = readFileSync(file, 'utf8');
  const r = ad(['plan', 'abandon', '--plan', file], { home, cwd: repo });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /done/);
  assert.equal(readFileSync(file, 'utf8'), before);
});

test('plan abandon with no plan exits 1', () => {
  assert.equal(ad(['plan', 'abandon'], { home: tmp(), cwd: repo }).status, 1);
});

// --- phase 3, T5: a typed /ad:task approves one standard plan ---
// Each test drives the real verb hook (a person typed the command), the real CLI and the real save hook.

const expansion = fixture('verb/user-prompt-expansion.json');
function typed(home, verb, args = '') {
  const r = dispatch('UserPromptExpansion', { ...expansion, session_id: SESSION, cwd: repo, command_name: `ad:${verb}`, command_args: args, prompt: `/ad:${verb} ${args}` }, home);
  assert.deepEqual([r.status, r.stdout], [0, '']);
}
function stopTurn(home) {
  const r = dispatch(['Stop', 'save'], { ...fixture('Stop/stop.json'), session_id: SESSION, cwd: repo, transcript_path: TRANSCRIPT }, home);
  assert.deepEqual([r.status, r.stdout], [0, '']);
}
// The status and approved lines of the plan with this title.
function approvalOf(home, title) {
  const dir = plansDir(home, project);
  const name = readdirSync(dir).find((n) => readFileSync(join(dir, n), 'utf8').includes(`# ${title}\n`));
  return readFileSync(join(dir, name), 'utf8').split('\n').slice(1, 3);
}
const BY_TASK = /^approved: \d{4}-\d\d-\d\dT[\d:.]+Z, by: task$/;
const DRAFT = ['status: draft', 'approved:'];

test('after a typed /ad:task, a standard plan in an attended session is approved, by: task', () => {
  const home = tmp();
  typed(home, 'task', 'execute "add a truncate helper"');
  const r = newPlan(home, [task(1), task(2), task(3), task(4)], { title: 'Truncate' });
  assert.equal(r.status, 0, r.stderr);
  const [status, approved] = approvalOf(home, 'Truncate');
  assert.equal(status, 'status: approved');
  assert.match(approved, BY_TASK);
  assert.match(r.stdout, /Status: approved, by: task\./);
  // The plan is one that ad.mjs done accepts.
  assert.equal(ad(['done', 'T1'], { home, cwd: repo }).status, 0);
});

// Catches: one typed /ad:task approving a second plan.
test('the second standard plan after the same typed /ad:task is a draft', () => {
  const home = tmp();
  typed(home, 'task', 'one job');
  newPlan(home, [task(1), task(2)], { title: 'First' });
  newPlan(home, [task(1), task(2)], { title: 'Second' });
  assert.match(approvalOf(home, 'First')[1], BY_TASK);
  assert.deepEqual(approvalOf(home, 'Second'), DRAFT);
});

test('a typed /ad:plan after /ad:task removes the grant, and the plan is a draft', () => {
  const home = tmp();
  typed(home, 'task', 'one job');
  typed(home, 'plan', 'something else');
  newPlan(home, [task(1), task(2)], { title: 'Later' });
  assert.deepEqual(approvalOf(home, 'Later'), DRAFT);
});

// Catches: a plan the model wrote on a later turn approved by an /ad:task typed turns ago.
test('a Stop event removes the grant, and the next standard plan is a draft', () => {
  const home = tmp();
  typed(home, 'task', 'one job');
  stopTurn(home);
  newPlan(home, [task(1), task(2)], { title: 'Next turn' });
  assert.deepEqual(approvalOf(home, 'Next turn'), DRAFT);
});

// Catches: a large plan run without the stop the spec asks for (plugin spec 6.9).
test('a large plan after a typed /ad:task is a draft, and the grant is not used up', () => {
  const home = tmp();
  typed(home, 'task', 'a big job');
  newPlan(home, [task(1), task(2)], { size: 'large', title: 'Big' });
  assert.deepEqual(approvalOf(home, 'Big'), DRAFT);
  newPlan(home, [task(1), task(2)], { title: 'Standard after' });
  assert.match(approvalOf(home, 'Standard after')[1], BY_TASK);
});

// This is the model starting the task skill itself: no UserPromptExpansion event, so no grant.
test('with no typed verb at all, a standard plan is a draft', () => {
  const home = tmp();
  dispatch('SessionStart', { ...fixture('SessionStart/startup.json'), session_id: SESSION, cwd: repo }, home);
  newPlan(home, [task(1), task(2)], { title: 'Untyped' });
  assert.deepEqual(approvalOf(home, 'Untyped'), DRAFT);
});

test('a small plan after a typed /ad:task is approved by: size and leaves the grant set', () => {
  const home = tmp();
  typed(home, 'task', 'one job');
  newPlan(home, [task(1)], { size: 'small', title: 'Small one' });
  assert.match(approvalOf(home, 'Small one')[1], /, by: size$/);
  assert.equal(typeof readState(home).taskGrant, 'string');
});

// The order is size, then session kind, then the grant.
test('in a bot session a typed /ad:task changes nothing: the plan is approved by: unattended', () => {
  const home = tmp();
  typed(home, 'task', 'one job');
  newPlan(home, [task(1), task(2)], { title: 'Bot job', extra: { AGENTICDADDY_KIND: 'bot' } });
  assert.match(approvalOf(home, 'Bot job')[1], /, by: unattended$/);
});

// Catches: a rejected plan body using the grant up, so the corrected body comes back a draft.
test('a plan new that is refused leaves the grant for the corrected body', () => {
  const home = tmp();
  typed(home, 'task', 'one job');
  assert.equal(newPlan(home, [task(1, { check: '' }), task(2)], { title: 'Fixed' }).status, 1);
  newPlan(home, [task(1), task(2)], { title: 'Fixed' });
  assert.match(approvalOf(home, 'Fixed')[1], BY_TASK);
});

// --- phase 7: a large plan waits for a person, also when nobody is there (plugin spec 6.9) ---

const asBot = { extra: { AGENTICDADDY_KIND: 'bot' } };
const BOT_LARGE = { ...asBot, size: 'large', title: 'Big job' };

// Catches: a new subsystem built overnight on a plan that approved itself.
test('a large plan in a bot or headless session is a draft, and the output says to stop and how a person goes on', () => {
  for (const kind of ['bot', 'headless']) {
    const home = tmp();
    const r = newPlan(home, [task(1), task(2)], { ...BOT_LARGE, extra: { AGENTICDADDY_KIND: kind } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(approvalOf(home, 'Big job'), DRAFT, kind);
    assert.match(r.stdout, /Status: draft\. A large plan waits for a person, and nobody is here\. Stop now\./);
    assert.match(r.stdout, /ad\.mjs note "stopped: /);
    assert.match(r.stdout, /the person types \/ad:implement/);
    for (const command of ['red', 'done']) assert.equal(ad([command, 'T1'], { home, cwd: repo, ...asBot }).status, 1, command);
  }
});

test('a small or a standard plan with nobody there is approved as before', () => {
  for (const [size, by] of [['small', 'size'], ['standard', 'unattended']]) {
    const home = tmp();
    newPlan(home, [task(1)], { ...asBot, size, title: 'Job' });
    assert.match(approvalOf(home, 'Job')[1], new RegExp(`, by: ${by}$`));
  }
});

// Catches: a plan that waits for a person who never hears of it.
test('the person\'s next session in that worktree prints the draft, and a typed /ad:implement approves it', () => {
  const home = tmp();
  newPlan(home, [task(1), task(2)], { extra: { AGENTICDADDY_KIND: 'bot', CLAUDE_CODE_SESSION_ID: 'night-run' }, size: 'large', title: 'Big job' });
  const file = only(home);
  const start = dispatch('SessionStart', { ...fixture('SessionStart/startup.json'), session_id: SESSION, cwd: repo }, home);
  assert.ok(start.stdout.includes(`Plan: ${file} (status: draft, 0/2 tasks done, next: T1 task 1)`), start.stdout);
  typed(home, 'implement');
  assert.match(approvalOf(home, 'Big job')[1], /, by: typed$/);
});

// Catches: the next night's small job throwing away the plan that waits for a person.
test('an approved plan written with nobody there leaves a waiting draft alone, and a new draft retires it', () => {
  const home = tmp();
  newPlan(home, [task(1)], BOT_LARGE);
  newPlan(home, [task(1)], { ...asBot, size: 'small', title: 'Small job' });
  newPlan(home, [task(1)], { ...asBot, title: 'Standard job' });
  assert.deepEqual(approvalOf(home, 'Big job'), DRAFT);
  newPlan(home, [task(1)], { ...BOT_LARGE, title: 'Bigger job' });
  assert.equal(approvalOf(home, 'Big job')[0], 'status: abandoned');
  assert.deepEqual(approvalOf(home, 'Bigger job'), DRAFT);
});

// The person is there and sees which plan goes: as before.
test('with a person there a small plan still retires the older draft', () => {
  const home = tmp();
  newPlan(home, [task(1)], { title: 'Old idea' });
  newPlan(home, [task(1)], { size: 'small', title: 'Small one' });
  assert.equal(approvalOf(home, 'Old idea')[0], 'status: abandoned');
});

test('plan status on a draft with nobody there says who approves it', () => {
  const home = tmp();
  newPlan(home, [task(1)], BOT_LARGE);
  assert.match(status(home, asBot).stdout, /nobody is here to approve it\. ad\.mjs done will refuse it\. A person approves it by typing \/ad:implement in this worktree\.\n$/);
});

// Catches: another agent, or a cron job, approving the large plan by sending the command a person types.
test('/ad:implement in a bot or headless session does not approve a large draft, and does approve a standard one', () => {
  for (const kind of ['bot', 'headless']) {
    const home = tmp();
    newPlan(home, [task(1)], { size: 'large', title: 'Big job' });
    writeState(home, { ...readState(home), kind });
    typed(home, 'implement');
    assert.deepEqual(approvalOf(home, 'Big job'), DRAFT, kind);
  }
  const home = tmp();
  newPlan(home, [task(1)], { title: 'Standard job' });
  writeState(home, { ...readState(home), kind: 'headless' });
  typed(home, 'implement');
  assert.match(approvalOf(home, 'Standard job')[1], /, by: typed$/);
});
