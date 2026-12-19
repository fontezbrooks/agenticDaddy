// The stack defaults for what people build with the plugin, and the bun question.
// No test here installs bun or starts it: "bun" is an empty file in a temp folder, and every
// run gets its own HOME, its own PATH and no default bun folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, basename } from 'node:path';
import { chmodSync, existsSync, readdirSync } from 'node:fs';
import { buildRecord } from '../hooks/lib/record.mjs';
import { ad, dispatch, fixture, gitRepo, tmp, write, SESSION } from './helpers.mjs';

const start = fixture('SessionStart/startup.json');
const repo = gitRepo();
const INSTALL = 'curl -fsSL https://bun.com/install | bash';

// A folder that holds a file named bun. Nothing runs it.
function binWithBun(dir = tmp()) {
  chmodSync(write(join(dir, 'bun'), ''), 0o755);
  return dir;
}

// PATH is one folder, and the folders looked in beside PATH are switched off, so the bun
// that is really on this computer is never seen.
const where = (path, extra = {}) => ({ PATH: path, AGENTICDADDY_BUN_DIRS: '', ...extra });

function load(home, extra, source = 'startup') {
  const r = dispatch('SessionStart', { ...start, session_id: SESSION, cwd: repo, source }, home, extra);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

// Catches: a landing page built as one index.html, and npm install in a new project.
test('startup prints the stack rule, to a person and to a bot', () => {
  for (const kind of ['attended', 'bot', 'headless']) {
    const out = load(tmp(), where(binWithBun(), { AGENTICDADDY_KIND: kind }));
    const rule = out.split('\n').find((line) => line.includes('React'));
    assert.ok(rule, kind);
    assert.match(rule, /New web page, site or app/);
    assert.match(rule, /React or Next\.js/);
    assert.match(rule, /never plain HTML, unless the person asks for HTML/);
    assert.match(rule, /bun to install, run and test, unless the person says npm/);
  }
});

// Catches: a new project written in JavaScript, and the rule read as one for a Python project or an old one.
test('the stack rule names the language of what it is about, with a way out', () => {
  for (const kind of ['attended', 'bot', 'headless']) {
    const lines = load(tmp(), where(binWithBun(), { AGENTICDADDY_KIND: kind })).split('\n');
    const named = lines.filter((line) => line.includes('TypeScript'));
    assert.equal(named.length, 1, kind);
    assert.match(named[0], /^- New web page, site or app: .*New Node project: .*TypeScript, not JavaScript, unless the person asks for JavaScript/);
  }
});

// Catches: a repo on npm or on Vue being converted because the rule says bun and React.
test('the rule leaves an existing project as it is', () => {
  const out = load(tmp(), where(binWithBun()));
  assert.match(out, /existing project keeps its framework, lockfile and packageManager.*[Nn]ever convert/);
});

// Catches: the rule sitting below the record, where a long record cuts it off.
test('the rule is in the working rules, above the verbs', () => {
  const out = load(tmp(), where(binWithBun()));
  assert.ok(out.indexOf('React or Next.js') > out.indexOf('agenticDaddy working rules:'));
  assert.ok(out.indexOf('React or Next.js') < out.indexOf('Verbs:'));
});

test('with bun on PATH, startup says nothing about installing it', () => {
  const out = load(tmp(), where(binWithBun()));
  assert.equal(/not installed|bun\.com\/install|ad\.mjs bun/.test(out), false, out);
});

// Catches: the question never being asked, or bun installed from somewhere other than bun's own script.
test('with no bun and a person here, startup says to ask once and names the official command', () => {
  const out = load(tmp(), where(tmp()));
  assert.match(out, /bun is not installed/);
  assert.match(out, /ask the person/i);
  assert.ok(out.includes(INSTALL), out);
  assert.match(out, /`ad\.mjs bun no`/);
  assert.match(out, /[Nn]ever install it without a yes/);
});

// Catches: a worker or a cron run installing bun, or stopping to ask nobody.
test('with no bun and nobody here, startup asks nothing and names no install command', () => {
  for (const kind of ['bot', 'headless']) {
    const out = load(tmp(), where(tmp(), { AGENTICDADDY_KIND: kind }));
    assert.match(out, /bun is not installed/, kind);
    assert.equal(/ask the person|bun\.com\/install|ad\.mjs bun no/i.test(out), false, `${kind}: ${out}`);
    assert.match(out, /[Dd]o not install it/, kind);
    assert.match(out, /npm/, kind);
  }
});

// Catches: the question coming back in every session after the person said no.
test('ad.mjs bun no is remembered: later sessions do not ask, and use npm', () => {
  const home = tmp();
  const extra = where(tmp());
  assert.match(load(home, extra), /ask the person/i);
  const r = ad(['bun', 'no'], { home, cwd: repo, extra });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(home, '.claude', 'agenticdaddy', 'no-bun')));
  const out = load(home, extra);
  assert.equal(/ask the person|bun\.com\/install/i.test(out), false, out);
  assert.match(out, /said no/);
  assert.match(out, /npm/);
  // And a bot is told the same, not "nobody is here to ask".
  assert.match(load(home, { ...extra, AGENTICDADDY_KIND: 'bot' }), /said no/);
});

test('ad.mjs bun ask forgets the no', () => {
  const home = tmp();
  const extra = where(tmp());
  ad(['bun', 'no'], { home, cwd: repo, extra });
  const r = ad(['bun', 'ask'], { home, cwd: repo, extra });
  assert.equal(r.status, 0, r.stderr);
  assert.match(load(home, extra), /ask the person/i);
  // Asking twice is not an error.
  assert.equal(ad(['bun', 'ask'], { home, cwd: repo, extra }).status, 0);
});

// Catches: a typo ("ad.mjs bun nope") read as a recorded answer.
test('ad.mjs bun with anything but no or ask exits 2 and stores nothing', () => {
  const home = tmp();
  for (const args of [['bun'], ['bun', 'yes'], ['bun', 'no', 'thanks']]) {
    const r = ad(args, { home, cwd: repo, extra: where(tmp()) });
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /Usage: ad\.mjs bun/);
  }
  assert.equal(existsSync(join(home, '.claude', 'agenticdaddy', 'no-bun')), false);
});

// Catches: asking to install a second bun when bun's own installer already put one in ~/.bun/bin,
// which a hook's PATH does not hold until the shell profile is read again.
test('bun in ~/.bun/bin but not on PATH: no question, and the path is given', () => {
  const home = tmp();
  binWithBun(join(home, '.bun', 'bin'));
  const out = load(home, { PATH: tmp() });
  assert.equal(/not installed|ask the person|bun\.com\/install/i.test(out), false, out);
  assert.ok(out.includes(`${join(home, '.bun', 'bin', 'bun')}`), out);
  assert.match(out, /not on PATH/);
});

test('bun under BUN_INSTALL but not on PATH is found too', () => {
  const custom = tmp();
  binWithBun(join(custom, 'bin'));
  const out = load(tmp(), where(tmp(), { BUN_INSTALL: custom }));
  assert.ok(out.includes(join(custom, 'bin', 'bun')), out);
  assert.equal(/not installed/.test(out), false);
});

// Catches: a folder named bun, or an empty PATH entry, read as bun being installed.
test('a folder named bun on PATH is not bun', () => {
  const dir = tmp();
  write(join(dir, 'bun', 'keep'), '');
  assert.match(load(tmp(), where(`:${dir}`)), /bun is not installed/);
});

// Catches: every compaction printing the question again.
test('after compaction nothing about bun or the stack is printed', () => {
  const out = load(tmp(), where(tmp()), 'compact');
  assert.equal(/bun|React/.test(out), false, out);
});

// Catches: a long record pushing the question out of the cap.
test('the question survives a long last record, inside the cap', () => {
  const home = tmp();
  const extra = where(tmp());
  load(home, extra);
  const project = basename(repo);
  const text = buildRecord({ session: 'earlier', kind: 'attended', project, worktree: repo, branch: 'main', start: '2026-12-09T10:00:00.000Z', end: '2026-12-09T11:00:00.000Z', prompts: Array.from({ length: 40 }, (_, i) => `${i} ${'p'.repeat(198)}`), lastMessage: 'm'.repeat(1000) });
  write(join(home, '.claude', 'agenticdaddy', 'sessions', project, '2026-12-09-earlier.md'), text);
  const out = load(home, extra);
  assert.ok(out.length <= 6000, `${out.length}`);
  assert.ok(out.includes(INSTALL));
  assert.match(out, /record trimmed/);
});

// Catches: a hook or the CLI writing outside the home it was given.
test('the only thing bun no writes is the marker under the given home', () => {
  const home = tmp();
  ad(['bun', 'no'], { home, cwd: repo, extra: where(tmp()) });
  assert.deepEqual(readdirSync(join(home, '.claude', 'agenticdaddy')), ['no-bun']);
});

// Catches: one PATH folder this user may not search (EACCES) throwing in the lookup, so the
// dispatcher drops the whole session-start text: rules, verbs and record.
test('a PATH folder that cannot be searched is skipped, and the rest of PATH is still looked in', { skip: process.getuid?.() === 0 }, () => {
  const locked = tmp();
  chmodSync(locked, 0o000);
  try {
    const found = load(tmp(), where(`${locked}:${binWithBun()}`));
    assert.match(found, /agenticDaddy working rules:/);
    assert.equal(/not installed/.test(found), false, found);
    const missing = load(tmp(), where(locked));
    assert.match(missing, /agenticDaddy working rules:/);
    assert.match(missing, /bun is not installed/);
  } finally {
    chmodSync(locked, 0o700);
  }
});
