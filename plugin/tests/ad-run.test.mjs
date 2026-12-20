// Tests for `ad.mjs red` and `ad.mjs done` (plugin spec 6.5, 6.7). Phase 2 plan T3.
// Each check is a real command, run by the real CLI in a temporary repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, basename } from 'node:path';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { ad, body, task, plansDir, dispatch, fixture, git, gitRepo, tmp, write, readState, writeState, SESSION } from './helpers.mjs';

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

// --- phase 7: a check passes guard's rules ---

// A repo with one uncommitted change, and a plan whose file got this check after plan new wrote it:
// plan new refuses such a check, so a hand-made file stands for one that came in another way.
function dirtyRepoWithCheck(home, check) {
  const own = gitRepo();
  const change = write(join(own, 'src', 'a.ts'), 'export const a = 2; // not committed\n');
  const file = write(join(plansDir(home, basename(own)), '2026-12-15-x.md'),
    `---\nstatus: approved\napproved: x, by: typed\nsize: small\nworktree: ${own}\nbranch: main\ndesign: none\n---\n${body([task(1, { check, test: 'new', catches: 'x' })])}`);
  return { own, change, file };
}

// Catches: a plan's check doing what guard stops everywhere else. On main this lost the change.
test('red and done refuse a check guard would deny, with guard\'s reason, and the uncommitted change survives', () => {
  for (const [check, reason] of [
    ['git reset --hard', /git reset would delete uncommitted changes/],
    ['node --test && git checkout -- .', /git checkout would delete uncommitted changes/],
    ['git clean -fd; true', /git clean would delete uncommitted changes/],
    ['rm -rf ~/', /rm -rf on ~\/ would delete far more/],
    ['git push --force origin main', /forced push to main/],
    ['git commit --no-verify -m x', /--no-verify/],
  ]) {
    const home = tmp();
    const { own, change, file } = dirtyRepoWithCheck(home, check);
    write(file, readFileSync(file, 'utf8').replace('  Review focus: nothing\n', '  Review focus: nothing\n  Red: 2026-12-15T10:00:00.000Z exit 1 x\n'));
    const before = read(file);
    for (const command of ['red', 'done']) {
      const r = run(home, [command, 'T1'], own);
      assert.equal(r.status, 1, `${command}: ${check}`);
      assert.match(r.stderr, reason);
      assert.match(r.stderr, /^T1: agenticDaddy guard: /m);
      assert.equal(r.stdout, '', 'nothing ran');
    }
    assert.equal(read(change), 'export const a = 2; // not committed\n');
    assert.equal(read(file), before);
  }
});

// Catches: a check let through because the work tree is clean right now, and then run after an edit in the same line.
test('a check that resets is refused in a clean work tree too', () => {
  const home = tmp();
  const { own } = dirtyRepoWithCheck(home, 'echo lost > src/a.ts && git reset --hard');
  git(own, 'checkout', '--', '.');
  const r = run(home, ['red', 'T1'], own);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /guard: git reset/);
});

// Catches: a variable in front of the command switching the rule off. The model writes that command.
test('AGENTICDADDY_DISABLED=guard in front of ad.mjs does not let the check through', () => {
  const home = tmp();
  const { own, change } = dirtyRepoWithCheck(home, 'git reset --hard');
  for (const extra of [{ AGENTICDADDY_DISABLED: 'guard' }, { AGENTICDADDY: 'off' }, { AGENTICDADDY_PROFILE: 'observe' }]) {
    assert.equal(ad(['red', 'T1'], { home, cwd: own, extra }).status, 1);
  }
  assert.match(read(change), /not committed/);
});

// --- phase 7: red counts only a test that ran and failed ---

// A repo with these files, and red run on a check in it. Returns the result, the plan's text and its text before.
function redOn(check, files = {}, catches = 'the dash between words going missing') {
  const home = tmp();
  const own = gitRepo();
  for (const [name, text] of Object.entries(files)) write(join(own, name), text);
  assert.equal(ad(['plan', 'new', '--size', 'small'], { home, cwd: own, input: body([task(1, { test: 'new', catches, check })]) }).status, 0);
  const dir = plansDir(home, basename(own));
  const file = join(dir, readdirSync(dir)[0]);
  const before = read(file);
  return { ...run(home, ['red', 'T1'], own), before, after: read(file) };
}
const refused = (r, why, what) => {
  assert.equal(r.status, 1, `${what}: ${r.stdout}${r.stderr}`);
  assert.match(r.stderr, why, what);
  assert.match(r.stderr, /nothing is recorded for T1/, what);
  assert.equal(r.after, r.before, what);
};
const SLUG = 'export const slug = (text) => text;\n';
const test1 = (line, text) => `import test from 'node:test';\nimport assert from 'node:assert/strict';\n${line}\n${text}\n`;
const ASSERTS = "test('slug puts a dash between words', () => assert.equal(slug('a b'), 'a-b'));";

// Catches: "command not found" kept as proof that a test failed first. Proven on main, pull request 15.
test('red refuses a command that is not found (127) and one that can\'t be run (126)', () => {
  refused(redOn('no-such-runner --test'), /was not found \(exit 127\).*no-such-runner/, '127');
  refused(redOn('sh tests/missing.sh'), /was not found \(exit 127\)|without running the test: sh: 0: cannot open/, 'a script that is not there'); // dash exits 2
  refused(redOn('./src/a.ts'), /can't be run \(exit 126\).*a\.ts/, '126');
  // The last command's exit code hides the first one's.
  refused(redOn('no-such-runner; exit 1'), /without running the test.*no-such-runner/, '127, then exit 1');
});

test('red refuses a node test that never ran: no such file, a module or an export that is not there, a file that does not parse', () => {
  const t = 'test/slug.test.mjs';
  for (const [what, check, files] of [
    ['no test file', `node --test ${t}`, {}],
    ['no script', 'node test/slug.mjs', {}],
    ['no module', `node --test ${t}`, { [t]: test1("import { slug } from '../src/slug.mjs';", ASSERTS) }],
    ['no export', `node --test ${t}`, { [t]: test1("import { slug } from '../src/slug.mjs';", ASSERTS), 'src/slug.mjs': 'export const other = 1;\n' }],
    ['does not parse', `node --test ${t}`, { [t]: test1("import { slug } from '../src/slug.mjs';", 'test("slug", () => {'), 'src/slug.mjs': SLUG }],
    // Node 20 and 22 print TAP when nobody watches: what the test file itself wrote stands behind "# ".
    ['no module, in TAP', `node --test --test-reporter=tap ${t}`, { [t]: test1("import { slug } from '../src/slug.mjs';", ASSERTS) }],
    ['no export, in TAP', `node --test --test-reporter=tap ${t}`, { [t]: test1("import { slug } from '../src/slug.mjs';", ASSERTS), 'src/slug.mjs': 'export const other = 1;\n' }],
    ['does not parse, in TAP', `node --test --test-reporter=tap ${t}`, { [t]: test1("import { slug } from '../src/slug.mjs';", 'test("slug", () => {'), 'src/slug.mjs': SLUG }],
    ['a package that is not there', 'node check.mjs', { 'check.mjs': "import 'package-that-is-gone';\n" }],
    ['a CommonJS module that is not there', 'node check.cjs', { 'check.cjs': "const { slug } = require('./src/slug.cjs');\nslug();\n" }],
    ['a script that does not parse', 'node check.mjs', { 'check.mjs': 'const a = ;\n' }],
    ['a CommonJS script that does not parse', 'node check.cjs', { 'check.cjs': 'const a = ;\n' }],
    ['no such npm script', 'npm run unit', { 'package.json': '{}' }],
  ]) {
    const r = redOn(check, files);
    refused(r, /exited \d+ without running the test: \S/, what);
    assert.match(r.stderr, /does not exist yet, add it empty first/, what);
  }
});

// Catches: the rule above refusing a real failing test, so that the model can't get past red.
test('red records a test that ran and failed, also when the code it tests could not find a module or parse a text', () => {
  const t = 'test/slug.test.mjs';
  const imports = "import { slug } from '../src/slug.mjs';";
  for (const [what, files] of [
    ['an assertion', { 'src/slug.mjs': SLUG }],
    ['a function that is not there yet', { 'src/slug.mjs': 'export const slug = undefined;\n' }],
    ['a module the code loads late', { 'src/slug.mjs': "export const slug = async () => { await import('./plugin-that-is-gone.mjs'); };\n", [t]: test1(imports, "test('slug loads its plugin', async () => { await slug('a'); });") }],
    ['a JSON text', { 'src/slug.mjs': 'export const slug = (text) => JSON.parse(text);\n' }],
  ]) {
    for (const check of [`node --test ${t}`, `node --test --test-reporter=tap ${t}`]) {
      const r = redOn(check, { [t]: test1(imports, ASSERTS), ...files });
      assert.equal(r.status, 0, `${what}: ${r.stderr}`);
      assert.match(r.after, /^  Red: \S+ exit 1 (?:✖|not ok 1 -) slug /m, what);
    }
  }
  // A script with no runner: an uncaught SyntaxError from the code under test is the failure it was written to show.
  const parser = "export function parse(text) {\n  throw new SyntaxError(`Unexpected ${text}`);\n}\n";
  for (const [what, script] of [
    ['JSON.parse', "JSON.parse('{');\n"],
    ['a parser of their own', "import { parse } from './src/parse.mjs';\nparse('valid input');\n"],
    ['new RegExp', "new RegExp('(');\n"],
    ['new Function', "new Function('}');\n"],
    ['vm.compileFunction', "import vm from 'node:vm';\nvm.compileFunction('}');\n"],
  ]) {
    const r = redOn('node check.mjs', { 'check.mjs': script, 'src/parse.mjs': parser });
    assert.equal(r.status, 0, `${what}: ${r.stderr}`);
    assert.match(r.after, /^  Red: \S+ exit 1 .*SyntaxError/m, what);
  }
  // The same for a module that the code looks for when it runs.
  const loaders = {
    'src/load.mjs': "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nexport const imported = () => import('./gone.mjs');\nexport const required = () => require('./gone.cjs');\n",
    'src/load.cjs': "exports.load = function load() { return require('./gone.cjs'); };\n",
  };
  for (const [file, script] of [
    ['import.mjs', "import { imported } from './src/load.mjs';\nawait imported();\n"],
    ['require.mjs', "import { required } from './src/load.mjs';\nrequired();\n"],
    ['require.cjs', "require('./src/load.cjs').load();\n"],
  ]) {
    const r = redOn(`node ${file}`, { [file]: script, ...loaders });
    assert.equal(r.status, 0, `${file}: ${r.stderr}`);
    assert.match(r.after, /^  Red: \S+ exit 1 .*Cannot find module/m, file);
  }
  for (const check of ['test -f out.txt', 'grep -q dash src/a.ts', 'exit 1', 'exit 2', 'exit 124']) assert.equal(redOn(check).status, 0, check);
});

// Catches: a python check that fails in the code it tests taken for one that never started, and the reverse.
test('red tells a python script that did not load from one whose code failed', () => {
  const plugin = "def load_plugin():\n    import plugin_that_is_gone\n    return plugin_that_is_gone\n\ndef parse(text):\n    return compile(text, 'x', 'exec')\n";
  for (const [what, script] of [
    ['a module it imports when it runs', 'from load import load_plugin\nassert load_plugin()\n'],
    ['a text that does not parse', "from load import parse\nassert parse('a b')\n"],
    ['an assertion', 'assert 1 == 2\n'],
  ]) {
    const r = redOn('python3 check.py', { 'check.py': script, 'load.py': plugin });
    assert.equal(r.status, 0, `${what}: ${r.stderr}`);
  }
  for (const [what, script, files] of [
    ['no module', 'import load_gone\n'],
    ['no module in the module it loads', 'import outer\n', { 'outer.py': 'import load_gone\n' }],
    ['no such name', 'from load import slug\n'],
    ['does not parse', 'assert (1 ==\n'],
    ['bad indent', 'x = 1\n  y = 2\n'],
  ]) refused(redOn('python3 check.py', { 'check.py': script, 'load.py': plugin, ...files }), /without running the test: \w+Error: /, what);
});

// What each runner printed on this Mac on 2026-12-15 when no test ran, and its exit code.
const NO_TEST_RAN = [
  ['vitest, no file', 1, '\n RUN  v5.1.2 /r\n\nNo test files found, exiting with code 1\n\nfilter: a.test.mjs\n'],
  ['vitest, no module', 1, " FAIL  a.test.mjs [ a.test.mjs ]\nError: Cannot find module '../src/nope.mjs' imported from /r/a.test.mjs\n Test Files  1 failed (1)\n      Tests  no tests\n"],
  ['vitest, does not parse', 1, ' FAIL  a.test.mjs [ a.test.mjs ]\nSyntaxError: Unexpected token\n Test Files  1 failed (1)\n      Tests  no tests\n'],
  ['jest, no file', 1, 'No tests found, exiting with code 1\nRun with `--passWithNoTests` to exit with code 0\n'],
  ['jest, no module', 1, "FAIL a.test.cjs\n  ● Test suite failed to run\n\n    Cannot find module '../src/nope.js' from 'a.test.cjs'\n\nTests:       0 total\n"],
  ['playwright, no file', 1, 'Error: No tests found.\nMake sure that arguments are regular expressions matching test files.\n'],
  ['pytest, no file', 4, 'ERROR: file or directory not found: py/missing.py\n\n\nno tests ran in 0.00s\n'],
  ['pytest, none collected', 5, '============ no tests ran in 0.00s ============\n'],
  ['pytest, no module', 2, "E   ModuleNotFoundError: No module named 'nope'\nERROR py/test_a.py\n!!!!!!!!! Interrupted: 1 error during collection !!!!!!!!!\n1 error in 0.04s\n"],
  ['pytest is not installed', 1, '/opt/homebrew/bin/python3.15: No module named pytest\n'],
  ['unittest, no module', 1, "ERROR: test_u (unittest.loader._FailedTest.test_u)\nImportError: Failed to import test module: test_u\nModuleNotFoundError: No module named 'nope'\n\nRan 1 test in 0.000s\n\nFAILED (errors=1)\n"],
  ['unittest, none', 5, 'Ran 0 tests in 0.000s\n\nNO TESTS RAN\n'],
  ['python, no file', 2, "/x/MacOS/Python: can't open file '/r/missing.py': [Errno 2] No such file or directory\n"],
  ['python, no module', 1, "Traceback (most recent call last):\n  File \"/r/a.py\", line 1, in <module>\nModuleNotFoundError: No module named 'nope'\n"],
  ['npm, no package.json', 254, 'npm error code ENOENT\nnpm error syscall open\n'],
  ['bun, no file', 1, 'bun test v1.4.5 (a7733435c)\nThe following filters did not match any test files in --cwd="/r":\n zz\n'],
  ['bun, no script', 1, 'error: Script not found "nope"\n'],
  ['make, no target', 2, "make: *** No rule to make target `nope'.  Stop.\n"],
  ['bun, no module', 1, "error: Cannot find module './nope' from '/r/a.test.ts'\n"],
  // Debian and Ubuntu: sh is dash.
  ['dash, no script', 2, 'sh: 0: cannot open tests/missing.sh: No such file\n'],
  ['dash, does not parse', 2, 'sh: 2: Syntax error: end of file unexpected (expecting "then")\n'],
  ['dash, not found and then exit 1', 1, 'sh: 1: no-such-runner: not found\n'],
  ['shell, does not parse', 2, "bash: -c: line 2: syntax error: unexpected end of file from `if' command on line 1\n"],
];
const printed = (text, exit) => [`cat out.txt; exit ${exit}`, { 'out.txt': text }];

test('red refuses what other runners print when no test ran', () => {
  for (const [what, exit, text] of NO_TEST_RAN) refused(redOn(...printed(text, exit)), new RegExp(`exited ${exit} without running the test`), what);
});

test('red records what other runners print when a test ran and failed', () => {
  for (const [what, exit, text] of [
    ['vitest', 1, " FAIL  a.test.mjs > slug puts a dash\nAssertionError: expected 'a b' to be 'a-b'\n Test Files  1 failed (1)\n      Tests  1 failed (1)\n"],
    ['vitest, a module missing in the test', 1, " FAIL  a.test.mjs > slug loads its plugin\nError: Cannot find module './gone.mjs'\n Test Files  1 failed (1)\n      Tests  1 failed (1)\n"],
    ['jest', 1, 'FAIL a.test.js\n  ● slug puts a dash\n\n    Expected: "a-b"\n    Received: "a b"\n\nTests:       1 failed, 1 total\n'],
    ['pytest', 1, "E       AssertionError: assert 'a b' == 'a-b'\nFAILED py/test_a.py::test_a - AssertionError\n1 failed in 0.02s\n"],
    ['pytest, a module missing in the test', 1, "E       ModuleNotFoundError: No module named 'nope'\nFAILED py/test_a.py::test_a - ModuleNotFoundError\n1 failed in 0.02s\n"],
    ['unittest, a module missing in the test', 1, "ERROR: test_a (test_a.T.test_a)\nTraceback (most recent call last):\n  File \"/r/test_a.py\", line 4, in test_a\n    import nope\nModuleNotFoundError: No module named 'nope'\n\nRan 1 test in 0.001s\n\nFAILED (errors=1)\n"],
    ['npm test', 1, 'not ok 1 - slug puts a dash\nnpm error Lifecycle script `test` failed with error:\nnpm error code 1\n'],
  ]) assert.equal(redOn(...printed(text, exit)).status, 0, what);
});

// Catches: a run that somebody or the Bash tool's timeout stopped, kept as a failing test.
test('red refuses a run that was stopped from outside', () => {
  for (const [signal, exit] of [['INT', 130], ['KILL', 137], ['TERM', 143]]) {
    refused(redOn(`sh -c 'kill -${signal} $$'; exit $?`), new RegExp(`was stopped before it finished \\(exit ${exit}\\)`), signal);
  }
});

// Catches: a test that fails for another reason than the one it was written for, with nobody looking.
test('red prints the failing lines beside what the test should catch, masked, and keeps the first in the plan', () => {
  const noise = Array.from({ length: 40 }, (_, i) => `✔ other ${i}`).join('\n');
  const r = redOn(...printed(`${noise}\n✖ slug puts a dash (1ms)\nℹ fail 1\n  AssertionError: Expected values to be strictly equal:\n  + 'a b'\n  - 'a-b'\n      at x (y.mjs:1:1)\n  token ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 error\n${noise}\n`, 1));
  assert.equal(r.status, 0, r.stderr);
  const said = r.stdout.slice(r.stdout.indexOf('Red recorded'));
  assert.ok(said.includes("What failed:\n  ✖ slug puts a dash (1ms)\n  AssertionError: Expected values to be strictly equal:\n  + 'a b'\n  - 'a-b'\n  token [masked] error\nCatches: the dash between words going missing\n"), said);
  assert.match(said, /ad\.mjs done T1/);
  assert.match(r.after, /^  Red: \S+ exit 1 ✖ slug puts a dash \(1ms\)$/m);
});

test('with no line that looks like a failure, red prints the last lines', () => {
  const said = redOn('printf "one\\ntwo\\nthree\\n"; exit 1').stdout;
  assert.ok(said.includes('What failed:\n  one\n  two\n  three\nCatches: '), said);
  assert.ok(redOn('exit 3').stdout.includes('What failed:\n  nothing was printed (exit 3)\n'));
});

// Catches: the command of a task's check kept with its secret. The plan holds it as it was written, because it is run from there.
test('done runs the check as the plan has it, and masks its secret in the state and in `changed`', () => {
  const home = tmp();
  plan(home, [task(1, { check: 'API_TOKEN=correcthorse sh -c \'test "$API_TOKEN" = correcthorse\'' })]);
  const r = run(home, ['done', 'T1']);
  assert.equal(r.status, 0, r.stderr);
  const { command, exit } = readState(home).lastCheck;
  assert.equal(exit, 0);
  assert.ok(command.startsWith('API_TOKEN=[masked] sh -c '), command);
  assert.ok(run(home, ['changed']).stdout.includes('API_TOKEN=[masked] sh -c '));
});
