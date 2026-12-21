// Tests for `ad.ts doctor` (plugin spec 13): one line a check, what to do under each that fails,
// and nothing changed. Every test runs the real CLI with its own HOME.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, basename, relative } from 'node:path';
import { chmodSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { PLUGIN, ad, dispatch, env, fixture, gitRepo, snapshot, tmp, write, writeState, SESSION } from './helpers.ts';
import { isNewEnough } from '../bin/commands/doctor.ts';

const repo = gitRepo();
const VERSION = JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).version;
const doctor = (home, { extra = {}, cwd = repo, args = [] } = {}) => ad(['doctor', ...args], { home, cwd, extra });
const NO_SESSION = { CLAUDE_CODE_SESSION_ID: '' };
const start = (home, extra) => dispatch('SessionStart', { ...fixture('SessionStart/startup.json'), session_id: SESSION, cwd: repo }, home, extra);
const stop = (home, session) => dispatch(['Stop', 'save'], { ...fixture('Stop/stop.json'), session_id: session, cwd: repo }, home);
const line = (r, name) => r.stdout.split('\n').find((l) => new RegExp(`^(?:ok|FAIL|note) +${name}:`).test(l)) ?? '';
// What is printed under a check that fails.
const advice = (r, name) => r.stdout.split('\n')[r.stdout.split('\n').indexOf(line(r, name)) + 1];
const NAMES = ['Node', 'Plugin', 'Hooks', 'State folders', 'Memory', 'Last session', 'Learning', 'SuperClaude', 'ecc'];

// The first thing the owner runs after installing: there is no session, no state and no record yet.
test('before the first session every check has one line, and a missing record is no failure', () => {
  const home = tmp();
  write(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'ad@agenticdaddy': [{ scope: 'user', installPath: PLUGIN, version: VERSION }] } }));
  write(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'ad@agenticdaddy': true } }));
  const r = doctor(home, { extra: NO_SESSION });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.split('\n').filter((l) => /^(?:ok|FAIL|note) /.test(l)).map((l) => l.replace(/^\w+ +/, '').split(':')[0]), NAMES);
  assert.equal(/FAIL/.test(r.stdout), false);
  assert.match(line(r, 'Plugin'), new RegExp(`^ok .*ad ${VERSION.replaceAll('.', '\\.')}.*installed and enabled`));
  assert.match(line(r, 'Last session'), /^note .*none yet/);
  assert.match(line(r, 'Learning'), /^note .*no run yet/);
  assert.match(r.stdout, /\nEverything the plugin needs works\.\n$/);
});

// Spec D3: Node runs a .ts file from 22.18 on, and stops at one before it. Catches: the lowest Node
// left at 20.11, so doctor says ok where no hook can start, or a comparison that takes 22.17 or 21.
test('the lowest Node is 22.18, the first that runs a .ts file with no flag', () => {
  for (const version of ['22.18.0', '22.23.5', '23.0.0', '24.12.0', '26.13.1', '100.0.0']) assert.equal(isNewEnough(version), true, version);
  for (const version of ['22.17.1', '22.0.0', '21.99.0', '20.11.0', '18.15.0', '9.18.0']) assert.equal(isNewEnough(version), false, version);
  assert.match(line(doctor(tmp()), 'Node'), new RegExp(`^ok +Node: ${process.version.replaceAll('.', '\\.')}$`));
});

test('not installed and not in a session: it fails, and says how to install', () => {
  const r = doctor(tmp(), { extra: NO_SESSION });
  assert.equal(r.status, 1);
  assert.match(line(r, 'Plugin'), /^FAIL .*not installed/);
  assert.match(advice(r, 'Plugin'), /claude plugin install ad --marketplace fontezbrooks\/agenticDaddy/);
  assert.match(r.stdout, /\n1 check failed\.\n$/);
});

test('installed and switched off: it fails, and names the switch', () => {
  const home = tmp();
  write(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'ad@agenticdaddy': [{ installPath: PLUGIN }] } }));
  write(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'ad@agenticdaddy': false } }));
  const r = doctor(home, { extra: NO_SESSION });
  assert.match(line(r, 'Plugin'), /^FAIL .*not enabled/);
  assert.match(advice(r, 'Plugin'), /\/plugin enable ad@agenticdaddy/);
});

// Catches: "loaded" said because the files are there, while no hook ever ran in the session.
test('in a session, loaded means that its start hook ran, and the profile it ran with is named', () => {
  const home = tmp();
  const before = doctor(home);
  assert.match(line(before, 'Plugin'), /^FAIL .*no hook of it has run in this session/);
  assert.match(advice(before, 'Plugin'), /new session/);
  start(home, { AGENTICDADDY_PROFILE: 'observe', AGENTICDADDY_DISABLED: 'learn' });
  assert.match(line(doctor(home), 'Plugin'), /^ok .*loaded in this session\. Profile observe.*only write down.*Off: learn\.$/);
  start(home);
  assert.match(line(doctor(home), 'Plugin'), /loaded in this session\. Profile standard\.$/);
});

// Catches: a doctor that only reads hooks.json. A hook that can't run says nothing in a session.
test('the hooks line runs the registered command, and fails when guard does not answer', () => {
  assert.match(line(doctor(tmp()), 'Hooks'), /^ok .*9 events.*guard denied a forced push/);
  // Without guard the dispatcher denies every command. Catches: that fallback taken for a guard that works.
  for (const [file, text] of [['hooks/dispatch.ts', 'this is no module'], ['hooks/rules/guard.ts', "export const reasonToRefuseCheck = () => null;\nexport default () => { throw new Error('broken'); };\n"]]) {
    const copy = join(tmp(), 'plugin');
    cpSync(PLUGIN, copy, { recursive: true, filter: (path) => !relative(PLUGIN, path).includes('tests') });
    writeFileSync(join(copy, file), text);
    const r = spawnSync(process.execPath, [join(copy, 'bin', 'ad.ts'), 'doctor'], { cwd: repo, env: env(tmp()), encoding: 'utf8' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(line(r, 'Hooks'), /^FAIL .*guard did not/, file);
    assert.match(advice(r, 'Hooks'), /install the plugin again/);
  }
});

// The switches are for the hooks of a session, and not for the question whether they can run.
test('the hooks line is the same when the plugin is switched off or only observes', () => {
  for (const extra of [{ AGENTICDADDY: 'off' }, { AGENTICDADDY_PROFILE: 'observe' }, { AGENTICDADDY_DISABLED: 'guard' }]) {
    assert.match(line(doctor(tmp(), { extra }), 'Hooks'), /^ok /, JSON.stringify(extra));
  }
});

test('it changes nothing, in the home folder or in the repo', () => {
  const home = tmp();
  const own = gitRepo();
  mkdirSync(join(own, '.serena'));
  for (const extra of [{}, NO_SESSION, { AGENTICDADDY_PROFILE: 'observe' }]) doctor(home, { cwd: own, extra });
  assert.deepEqual(snapshot(home), {});
  start(home);
  stop(home, SESSION);
  const before = [snapshot(home), snapshot(own)];
  doctor(home, { cwd: own });
  assert.deepEqual([snapshot(home), snapshot(own)], before);
});

test('a state folder or a memory folder that can\'t be written fails, with the folder\'s name', (t) => {
  const home = tmp();
  const own = gitRepo();
  const memories = join(own, '.serena', 'memories');
  const state = join(home, '.claude', 'agenticdaddy', 'sessions');
  for (const dir of [memories, state]) {
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o555);
    t.after(() => chmodSync(dir, 0o755));
  }
  const r = doctor(home, { cwd: own });
  assert.equal(r.status, 1);
  assert.match(line(r, 'State folders'), /^FAIL .*~\/\.claude\/agenticdaddy\/sessions can't be read and written/);
  assert.match(line(r, 'Memory'), new RegExp(`^FAIL .*serena.*${memories}`));
  assert.match(advice(r, 'Memory'), /owner and the rights of that folder/);
});

// Catches: a crash in one check that hides every check after it, on the very install that is broken.
test('a check that can\'t be made fails with the reason, and the rest are still made', (t) => {
  const home = tmp();
  const dir = join(home, '.claude', 'agenticdaddy', 'state');
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o000);
  t.after(() => chmodSync(dir, 0o755));
  const r = doctor(home, { extra: NO_SESSION });
  assert.deepEqual([r.status, r.stderr], [1, '']);
  assert.match(line(r, 'Last session'), /^FAIL .*could not be checked: EACCES/);
  assert.match(line(r, 'ecc'), /^note /);
  assert.match(r.stdout, /checks failed\.\n$/);
});

test('the last session is the newest other one: with a record it is ok, without one it fails or is noted', () => {
  const home = tmp();
  writeState(home, { kind: 'attended', ended: true }, 'older');
  assert.match(line(doctor(home), 'Last session'), /^FAIL .*older ended without a record/);
  assert.match(advice(doctor(home), 'Last session'), /save.*AGENTICDADDY_DISABLED/);
  stop(home, 'older');
  const ok = line(doctor(home), 'Last session');
  assert.match(ok, /^ok .*a record from \d{4}-\d\d-\d\d.*sessions/);
  assert.ok(ok.includes(basename(repo)), ok);
  // Open, or closed before its first turn ended: there is nothing to write yet.
  const open = tmp();
  writeState(open, { kind: 'attended' }, 'older');
  assert.match(line(doctor(open), 'Last session'), /^note .*no record yet/);
  // Only this session, so far.
  const first = tmp();
  start(first);
  assert.match(line(doctor(first), 'Last session'), /^note .*none yet/);
});

const log = (home, results) => write(join(home, '.claude', 'agenticdaddy', 'learn.log'), results.map((entry) => JSON.stringify({ at: '2026-12-14T10:00:00.000Z', cost: 0.1, ...entry })).join('\n') + '\n');
// A claude on the PATH, which doctor only looks for.
function withClaude(home) {
  const bin = tmp();
  write(join(bin, 'claude'), '#!/bin/sh\nexit 97\n');
  chmodSync(join(bin, 'claude'), 0o755);
  return { home, extra: { PATH: `${bin}:${process.env.PATH}` } };
}

test('learning: the last ten runs by how they ended, without the looks that made no call', () => {
  const { home, extra } = withClaude(tmp());
  log(home, [...Array(5).fill({ result: 'failed' }), ...Array(6).fill({ result: 'skip' }), { result: 'quiet' }, { result: 'started' }, { result: 'new' }, { result: 'failed', detail: 'x' }, { result: 'updated' }, { result: 'drop' }]);
  assert.match(line(doctor(home, { extra }), 'Learning'), /^ok .*last 10 runs: 6 skip, 1 new, 1 failed, 1 updated, 1 drop\. Last on 2026-12-14\. \$\d+\.\d\d of \$20\.00 spent this month\.$/);
});

test('learning: three failures in a row fail, with the reason and the log', () => {
  const { home, extra } = withClaude(tmp());
  log(home, [{ result: 'new' }, ...Array(3).fill({ result: 'failed', detail: 'claude exited 1' })]);
  const r = doctor(home, { extra });
  assert.match(line(r, 'Learning'), /^FAIL .*failed three times in a row: claude exited 1/);
  assert.match(advice(r, 'Learning'), /~\/\.claude\/agenticdaddy\/learn\.log.*\/login/);
});

test('learning: no claude on the PATH is said', () => {
  const r = doctor(tmp(), { extra: { PATH: '/usr/bin:/bin', AGENTICDADDY_CLAUDE: '' } });
  assert.match(line(r, 'Learning'), /^FAIL .*claude is not on the PATH/);
});

test('SuperClaude and ecc: there or not there is a fact and never a failure', () => {
  const home = tmp();
  assert.match(line(doctor(home), 'SuperClaude'), /^note .*not found/);
  assert.match(line(doctor(home), 'ecc'), /^note .*not found/);
  write(join(home, '.claude', 'commands', 'sc', 'load.md'), 'x');
  write(join(home, '.claude', 'commands', 'sc', 'save.md'), 'x');
  write(join(home, '.claude', 'rules', 'ecc', 'common', 'testing.md'), 'x');
  write(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'ecc@ecc': [{ version: '2.2.3' }] } }));
  const r = doctor(home);
  assert.match(line(r, 'SuperClaude'), /^note .*2 \/sc: commands/);
  assert.match(line(r, 'ecc'), /^note .*plugin 2\.2\.3.*rules/);
});

test('a config folder named by CLAUDE_CONFIG_DIR is the one that is read', () => {
  const config = tmp();
  write(join(config, 'commands', 'sc', 'load.md'), 'x');
  assert.match(line(doctor(tmp(), { extra: { CLAUDE_CONFIG_DIR: config } }), 'SuperClaude'), /1 \/sc: command/);
});

test('a word after the command is a usage error, and help names it', () => {
  assert.equal(doctor(tmp(), { args: ['now'] }).status, 2);
  assert.match(ad(['help'], { home: tmp(), cwd: repo }).stdout, /^  doctor\s+\S/m);
});
