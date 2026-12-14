// Tests for `ad.mjs memory` (plugin spec 8.1, 8.4): list, load and migrate. Phase 4 plan T2, T8, T9, T10.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { memory } from '../memory/index.mjs';
import { ad, gitRepo, tmp, write } from './helpers.mjs';

export const BACKENDS = ['files', 'serena'];

const mem = (home, cwd, args, extra = {}) => ad(['memory', ...args], { home, cwd, extra });
const open = (home, cwd, name) => memory({ cwd, env: { HOME: home, AGENTICDADDY_MEMORY: name } });

// --- T2: list and load ---

test('list prints every key with a date, ad/ and not', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  write(join(repo, '.serena', 'memories', 'MASTER_CONTEXT.md'), '# Master context\n');
  const m = await open(home, repo, 'serena');
  await m.save({ scope: 'project', key: 'ad/handoff', text: 'x' });
  await m.save({ scope: 'project', key: 'ad/notes/vpn', text: 'y' });
  const r = mem(home, repo, ['list']);
  assert.equal(r.status, 0, r.stderr);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(r.stdout, `MASTER_CONTEXT  ${today}\nad/handoff  ${today}\nad/notes/vpn  ${today}\n`);
});

test('list with no memories prints Memory: none and exits 0', () => {
  for (const name of BACKENDS) {
    const r = mem(tmp(), gitRepo(), ['list'], { AGENTICDADDY_MEMORY: name });
    assert.deepEqual([r.status, r.stdout], [0, 'Memory: none\n'], name);
  }
});

test('load prints the text, byte for byte', async () => {
  for (const name of BACKENDS) {
    const [home, repo] = [tmp(), gitRepo()];
    const text = 'Line one\r\n\n  indented, no last line break: café \u{1F600}';
    await (await open(home, repo, name)).save({ scope: 'project', key: 'ad/notes/x', text });
    const r = mem(home, repo, ['load', 'ad/notes/x'], { AGENTICDADDY_MEMORY: name });
    assert.deepEqual([r.status, r.stdout], [0, text], name);
  }
});

test('load of a text over 20,000 characters prints 20,000 and a line that says how much was cut', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  await (await open(home, repo, 'files')).save({ scope: 'project', key: 'ad/notes/long', text: `${'a'.repeat(20000)}TAIL-OF-123-CHARACTERS${'b'.repeat(101)}` });
  const r = mem(home, repo, ['load', 'ad/notes/long'], { AGENTICDADDY_MEMORY: 'files' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, `${'a'.repeat(20000)}\n[cut: 123 more characters]\n`);
});

// Catches: a missing memory read as an empty one, which the model would report as "the note is empty".
test('load of a key that does not exist exits 1, and an empty memory exits 0', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  const r = mem(home, repo, ['load', 'ad/notes/none'], { AGENTICDADDY_MEMORY: 'files' });
  assert.deepEqual([r.status, r.stdout], [1, '']);
  assert.match(r.stderr, /^No memory named ad\/notes\/none in the project scope\.\n$/);
  await (await open(home, repo, 'files')).save({ scope: 'project', key: 'ad/notes/empty', text: '' });
  assert.deepEqual([mem(home, repo, ['load', 'ad/notes/empty'], { AGENTICDADDY_MEMORY: 'files' }).status], [0]);
});

// Catches: a key with .. reaching a file outside the memory folder.
test('load of ad/../../x exits 2', () => {
  const [home, repo] = [tmp(), gitRepo()];
  write(join(home, '.claude', 'agenticdaddy', 'memory', 'projects', 'x.md'), 'OUTSIDE-THE-STORE');
  for (const key of ['ad/../../x', '../x', '/etc/passwd']) {
    const r = mem(home, repo, ['load', key], { AGENTICDADDY_MEMORY: 'files' });
    assert.deepEqual([r.status, r.stdout], [2, ''], key);
  }
});

test('--global reads the global scope and not the project', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  const m = await open(home, repo, 'files');
  await m.save({ scope: 'project', key: 'ad/notes/p', text: 'project text' });
  await m.save({ scope: 'global', key: 'ad/notes/g', text: 'global text' });
  const files = { AGENTICDADDY_MEMORY: 'files' };
  assert.equal(mem(home, repo, ['load', 'ad/notes/g', '--global'], files).stdout, 'global text');
  assert.equal(mem(home, repo, ['load', 'ad/notes/p', '--global'], files).status, 1);
  assert.match(mem(home, repo, ['list', '--global'], files).stdout, /^ad\/notes\/g  \d{4}-\d\d-\d\d\n$/);
});

test('memory with no subcommand, or an unknown one, exits 2 and names the three', () => {
  for (const args of [[], ['lst'], ['load'], ['load', 'a', 'b'], ['list', 'extra']]) {
    const r = mem(tmp(), gitRepo(), args);
    assert.deepEqual([r.status, r.stdout], [2, ''], JSON.stringify(args));
    assert.match(r.stderr, /list.*load.*migrate/s);
  }
});

test('reading never makes a folder', () => {
  const [home, repo] = [tmp(), gitRepo()];
  mem(home, repo, ['list']);
  mem(home, repo, ['load', 'ad/handoff']);
  mem(home, repo, ['list', '--global'], { AGENTICDADDY_MEMORY: 'files' });
  assert.deepEqual([existsSync(join(home, '.claude')), existsSync(join(home, '.serena')), existsSync(join(repo, '.serena'))], [false, false, false]);
});
