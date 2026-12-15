import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { PLUGIN, env, tmp } from './helpers.mjs';

const ad = (args, extra = {}) => spawnSync(process.execPath, [join(PLUGIN, 'bin', 'ad.mjs'), ...args], { env: env(tmp(), extra), encoding: 'utf8' });

// Catches: a mistyped command that exits 0, which a skill would read as success.
test('unknown command exits 2 and prints usage', () => {
  const r = ad(['plann', 'new']);
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /unknown command: plann/);
  assert.match(r.stderr, /Usage: ad\.mjs <command>/);
});

test('no command exits 2 and prints usage', () => {
  const r = ad([]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Usage: ad\.mjs <command>/);
});

test('help exits 0', () => {
  const r = ad(['help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Usage: ad\.mjs <command>/);
});

// Catches: the CLI and the hooks disagreeing on which session's state they use.
test('help reports the session id it would use', () => {
  assert.match(ad(['help'], { CLAUDE_CODE_SESSION_ID: 'sess-42' }).stdout, /session: sess-42/);
  assert.match(ad(['help']).stdout, /session: none/);
});

// Catches: a command a skill names that the CLI does not have.
test('help lists plan, red, done, note, changed, rules, bun, remember, memory, load, search and learn', () => {
  const out = ad(['help']).stdout;
  for (const name of ['plan', 'red', 'done', 'note', 'changed', 'rules', 'bun', 'remember', 'memory', 'load', 'search', 'learn']) assert.match(out, new RegExp(`^  ${name}\\s+\\S`, 'm'), name);
});
