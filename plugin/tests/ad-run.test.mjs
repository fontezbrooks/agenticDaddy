// Tests for `ad.mjs red` and `ad.mjs done` (plugin spec 6.5, 6.7). Phase 2 plan T3.
// Each check is a real command, run by the real CLI in a temporary repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, basename } from 'node:path';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { ad, body, task, plansDir, dispatch, fixture, gitRepo, tmp, write, readState, writeState, SESSION } from './helpers.mjs';

const repo = gitRepo();
const project = basename(repo);
const TIME = '\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z';
const FAIL = 'node -e "console.log(\'not ok 1\'); process.exit(1)"';
const PASS = 'echo all good';

// Writes a plan with the real CLI. Small plans are approved on creation; a standard plan is a draft.
function plan(home, tasks, size = 'small') {
  const r = ad(['plan', 'new', '--size', size], { home, cwd: repo, input: body(tasks) });
  assert.equal(r.status, 0, r.stderr);
  const dir = plansDir(home, project);
  return join(dir, readdirSync(dir)[0]);
}
const run = (home, args, cwd = repo) => ad(args, { home, cwd });
const read = (file) => readFileSync(file, 'utf8');

// --- done ---

test('done ticks the box when the check exits 0, and writes a Done line under the task', () => {
  const home = tmp();
  const file = plan(home, [task(1, { check: PASS }), task(2)]);
  const r = run(home, ['done', 'T1']);
  assert.equal(r.status, 0, r.stderr);
  const text = read(file);
  assert.match(text, new RegExp(`^- \\[x\\] T1 task 1\\n(  .*\\n)*  Review focus: nothing\\n  Done: ${TIME} exit 0 all good\\n\\n- \\[ \\] T2 task 2\\n`, 'm'));
  assert.equal(text.split('\n')[1], 'status: approved', 'one task is still open');
});

// Catches: a box ticked when the check failed.
test('done leaves the plan byte-for-byte unchanged when the check exits 1, and exits 1', () => {
  const home = tmp();
  const file = plan(home, [task(1, { check: FAIL })]);
  const before = read(file);
  const r = run(home, ['done', 'T1']);
  assert.equal(r.status, 1);
  assert.equal(read(file), before);
  assert.match(r.stdout, /not ok 1/);
});

test('done exits with the check\'s own exit code', () => {
  const home = tmp();
  plan(home, [task(1, { check: 'exit 7' })]);
  assert.equal(run(home, ['done', 'T1']).status, 7);
});

// Catches: a box ticked on a plan nobody approved.
test('done and red on a draft plan exit 1 and do not run the check', () => {
  const home = tmp();
  const marker = join(tmp(), 'ran');
  const file = plan(home, [task(1, { check: `touch ${marker}` })], 'standard');
  const before = read(file);
  for (const command of ['done', 'red']) {
    const r = run(home, [command, 'T1']);
    assert.equal(r.status, 1, command);
    assert.match(r.stderr, /draft.*\/ad:implement/);
  }
  assert.equal(existsSync(marker), false);
  assert.equal(read(file), before);
});

// Catches: a new test ticked with no failing run on record (plugin spec 6.7).
test('done on a Test: new task with no Red line exits 1 and does not run the check', () => {
  const home = tmp();
  const marker = join(tmp(), 'ran');
  const file = plan(home, [task(1, { test: 'new', catches: 'an empty slug', check: `touch ${marker}` })]);
  const before = read(file);
  const r = run(home, ['done', 'T1']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ad\.mjs red T1/);
  assert.equal(existsSync(marker), false);
  assert.equal(read(file), before);
});

test('done on an already ticked task exits 1 and does not run the check again', () => {
  const home = tmp();
  const counter = join(tmp(), 'runs');
  const file = plan(home, [task(1, { check: `echo run >> ${counter}` }), task(2)]);
  assert.equal(run(home, ['done', 'T1']).status, 0);
  const before = read(file);
  assert.equal(run(home, ['done', 'T1']).status, 1);
  assert.equal(readFileSync(counter, 'utf8'), 'run\n');
  assert.equal(read(file), before);
});

test('done on the last task sets status: done, in any order', () => {
  const home = tmp();
  const file = plan(home, [task(1), task(2)]);
  assert.equal(run(home, ['done', 'T2']).status, 0);
  assert.match(read(file), /^- \[ \] T1 task 1$/m, 'T1 is not ticked by ticking T2');
  assert.equal(read(file).split('\n')[1], 'status: approved');
  assert.equal(run(home, ['done', 'T1']).status, 0);
  assert.equal(read(file).split('\n')[1], 'status: done');
});

test('done with exit 0 clears unverified in the state and stores the check', () => {
  const home = tmp();
  plan(home, [task(1, { check: PASS })]);
  writeState(home, { ...readState(home), changed: [join(repo, 'src', 'a.ts')], unverified: true });
  run(home, ['done', 'T1']);
  const s = readState(home);
  assert.deepEqual([s.unverified, s.lastCheck, s.checks], [false, { command: PASS, exit: 0 }, [{ command: PASS, exit: 0 }]]);
});

test('done with exit 1 stores the failed check, so the verify hook blocks the stop', () => {
  const home = tmp();
  plan(home, [task(1, { check: FAIL })]);
  writeState(home, { ...readState(home), changed: [join(repo, 'src', 'a.ts')], unverified: false });
  run(home, ['done', 'T1']);
  assert.deepEqual(readState(home).lastCheck, { command: FAIL, exit: 1 });
  const stop = dispatch(['Stop', 'verify'], { ...fixture('Stop/stop.json'), session_id: SESSION, cwd: repo }, home);
  assert.match(JSON.parse(stop.stdout).reason, /The last check failed/);
});

test('the check runs in the plan\'s worktree, not in the folder ad.mjs was called from', () => {
  const home = tmp();
  const file = plan(home, [task(1, { check: 'pwd' })]);
  const r = run(home, ['done', 'T1', '--plan', file], tmp());
  assert.equal(r.status, 0, r.stderr);
  assert.match(read(file), new RegExp(`^  Done: ${TIME} exit 0 ${repo}$`, 'm'));
});

test('a token in the check\'s last line is masked in the plan, and the line is cut at 200 characters', () => {
  const home = tmp();
  // The token comes from a file, so the only place it could reach the plan is the check's output.
  const secret = write(join(tmp(), 'out.txt'), 'token ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789\n');
  const file = plan(home, [task(1, { check: `cat ${secret}` }), task(2, { check: `node -e "console.log('z'.repeat(500))"` })]);
  run(home, ['done', 'T1']);
  run(home, ['done', 'T2']);
  const text = read(file);
  assert.equal(text.includes('ghp_'), false);
  assert.match(text, /exit 0 token \[masked\]$/m);
  assert.match(text, /exit 0 z{200}$/m);
});

test('the check\'s standard output and standard error are both printed', () => {
  const home = tmp();
  plan(home, [task(1, { check: 'echo to-out; echo to-err >&2' })]);
  const r = run(home, ['done', 'T1']);
  assert.match(r.stdout + r.stderr, /to-out[\s\S]*to-err/);
});

// --- red ---

test('red records a Red line when the check exits 1, and leaves the box unticked', () => {
  const home = tmp();
  const file = plan(home, [task(1, { test: 'new', catches: 'an empty slug', check: FAIL })]);
  const r = run(home, ['red', 'T1']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(read(file), new RegExp(`^- \\[ \\] T1 task 1\\n(  .*\\n)*  Review focus: nothing\\n  Red: ${TIME} exit 1 not ok 1\\n`, 'm'));
  assert.equal(readState(home).lastCheck, null, 'a failing run that was asked for is not a failed check');
});

// Catches: red accepting a test that already passes, so it proves nothing.
test('red exits 1 and records nothing when the check exits 0', () => {
  const home = tmp();
  const file = plan(home, [task(1, { test: 'new', catches: 'an empty slug', check: PASS })]);
  const before = read(file);
  const r = run(home, ['red', 'T1']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /passes before the change/);
  assert.equal(read(file), before);
});

test('red then done on a Test: new task ticks it', () => {
  const home = tmp();
  const flag = join(tmp(), 'fixed');
  const file = plan(home, [task(1, { test: 'new', catches: 'an empty slug', check: `test -f ${flag}` })]);
  assert.equal(run(home, ['red', 'T1']).status, 0);
  write(flag, '');
  assert.equal(run(home, ['done', 'T1']).status, 0);
  const text = read(file);
  assert.match(text, new RegExp(`^- \\[x\\] T1 task 1\\n(  .*\\n)*  Red: ${TIME} exit 1\\n  Done: ${TIME} exit 0\\n`, 'm'));
  assert.equal(text.split('\n')[1], 'status: done');
});

test('a second red replaces the first Red line', () => {
  const home = tmp();
  const message = join(tmp(), 'message');
  const file = plan(home, [task(1, { test: 'new', catches: 'an empty slug', check: `cat ${message}; exit 1` })]);
  write(message, 'first failure\n');
  run(home, ['red', 'T1']);
  write(message, 'second failure\n');
  run(home, ['red', 'T1']);
  const reds = read(file).split('\n').filter((line) => line.startsWith('  Red:'));
  assert.equal(reds.length, 1);
  assert.match(reds[0], /exit 1 second failure$/);
});

// --- both ---

test('an unknown task or no plan exits 1, and a missing task id exits 2', () => {
  const home = tmp();
  assert.equal(run(home, ['done', 'T1']).status, 1, 'no plan');
  plan(home, [task(1)]);
  for (const command of ['done', 'red']) {
    const r = run(home, [command, 'T9']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /T9/);
    assert.equal(run(home, [command]).status, 2);
  }
});
