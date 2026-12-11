// One contract, run against every backend (plugin spec 8.1, 13). A new backend is done when it passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { memory } from '../memory/index.mjs';
import { gitRepo, tmp } from './helpers.mjs';

const BACKENDS = ['files', 'serena'];

function open(name) {
  return memory({ cwd: gitRepo(), env: { HOME: tmp(), AGENTICDADDY_MEMORY: name } });
}

for (const name of BACKENDS) {
  test(`${name}: save then load returns the text`, async () => {
    const m = await open(name);
    assert.deepEqual(await m.save({ scope: 'project', key: 'ad/handoff', text: 'Next: wire the cost test.\n' }), { key: 'ad/handoff' });
    assert.equal(await m.load({ scope: 'project', key: 'ad/handoff' }), 'Next: wire the cost test.\n');
  });

  test(`${name}: save overwrites`, async () => {
    const m = await open(name);
    await m.save({ scope: 'project', key: 'ad/handoff', text: 'one' });
    await m.save({ scope: 'project', key: 'ad/handoff', text: 'two' });
    assert.equal(await m.load({ scope: 'project', key: 'ad/handoff' }), 'two');
  });

  test(`${name}: search finds a word in it`, async () => {
    const m = await open(name);
    await m.save({ scope: 'project', key: 'ad/notes/maestro-login-flake', text: 'The login flow is flaky.\nWait for the Spinner to go.\n' });
    await m.save({ scope: 'project', key: 'ad/notes/other', text: 'Nothing relevant.\n' });
    const hits = await m.search({ words: ['spinner', 'wait'], scope: 'project' });
    assert.equal(hits.length, 1);
    assert.deepEqual([hits[0].scope, hits[0].key, hits[0].line], ['project', 'ad/notes/maestro-login-flake', 'Wait for the Spinner to go.']);
    assert.ok(!Number.isNaN(Date.parse(hits[0].updated)));
    assert.deepEqual(await m.search({ words: ['absentword'], scope: 'project' }), []);
  });

  test(`${name}: search honours the limit`, async () => {
    const m = await open(name);
    for (const n of [1, 2, 3]) await m.save({ scope: 'project', key: `ad/notes/n${n}`, text: `shared word ${n}` });
    assert.equal((await m.search({ words: ['shared'], scope: 'project', limit: 2 })).length, 2);
  });

  test(`${name}: list shows the key`, async () => {
    const m = await open(name);
    await m.save({ scope: 'project', key: 'ad/handoff', text: 'x' });
    await m.save({ scope: 'project', key: 'ad/notes/a', text: 'y' });
    const listed = await m.list({ scope: 'project' });
    assert.deepEqual(listed.map((e) => e.key).sort(), ['ad/handoff', 'ad/notes/a']);
    assert.ok(!Number.isNaN(Date.parse(listed[0].updated)));
  });

  test(`${name}: remove makes load return null`, async () => {
    const m = await open(name);
    await m.save({ scope: 'project', key: 'ad/handoff', text: 'x' });
    await m.remove({ scope: 'project', key: 'ad/handoff' });
    assert.equal(await m.load({ scope: 'project', key: 'ad/handoff' }), null);
    assert.deepEqual(await m.list({ scope: 'project' }), []);
    await m.remove({ scope: 'project', key: 'ad/handoff' }); // removing a missing key is not an error
  });

  test(`${name}: load of a key never saved is null`, async () => {
    assert.equal(await (await open(name)).load({ scope: 'global', key: 'ad/notes/none' }), null);
  });

  // Catches: a key walking out of the memory folder.
  test(`${name}: a key with .. is refused`, async () => {
    const m = await open(name);
    for (const key of ['ad/../../escape', '../x', 'ad/..', '/etc/passwd', 'ad//x', '']) {
      await assert.rejects(async () => m.save({ scope: 'project', key, text: 'x' }), /key/, key);
      await assert.rejects(async () => m.load({ scope: 'project', key }), /key/, key);
      await assert.rejects(async () => m.remove({ scope: 'project', key }), /key/, key);
    }
  });

  test(`${name}: an unknown scope is refused`, async () => {
    const m = await open(name);
    await assert.rejects(async () => m.save({ scope: 'team', key: 'ad/x', text: 'x' }), /scope/);
  });

  test(`${name}: project and global scopes don't see each other's keys`, async () => {
    const m = await open(name);
    await m.save({ scope: 'project', key: 'ad/notes/p', text: 'project only zebra' });
    await m.save({ scope: 'global', key: 'ad/notes/g', text: 'global only zebra' });
    assert.deepEqual((await m.list({ scope: 'project' })).map((e) => e.key), ['ad/notes/p']);
    assert.deepEqual((await m.list({ scope: 'global' })).map((e) => e.key), ['ad/notes/g']);
    assert.equal(await m.load({ scope: 'global', key: 'ad/notes/p' }), null);
    assert.equal(await m.load({ scope: 'project', key: 'ad/notes/g' }), null);
    assert.deepEqual((await m.search({ words: ['zebra'], scope: 'global' })).map((h) => h.key), ['ad/notes/g']);
    // No scope searches both.
    assert.deepEqual((await m.search({ words: ['zebra'] })).map((h) => `${h.scope}:${h.key}`).sort(), ['global:ad/notes/g', 'project:ad/notes/p']);
  });

  test(`${name}: two projects don't see each other's project memories`, async () => {
    const home = tmp();
    const a = await memory({ cwd: gitRepo(), env: { HOME: home, AGENTICDADDY_MEMORY: name } });
    const b = await memory({ cwd: gitRepo(), env: { HOME: home, AGENTICDADDY_MEMORY: name } });
    await a.save({ scope: 'project', key: 'ad/handoff', text: 'from a' });
    assert.equal(await b.load({ scope: 'project', key: 'ad/handoff' }), null);
  });

  test(`${name}: health is ok on a fresh home`, async () => {
    const h = await (await open(name)).health();
    assert.equal(h.ok, true, h.detail);
    assert.equal(typeof h.detail, 'string');
  });
}

// --- the adapter ---

test('no setting gives serena', async () => {
  assert.equal((await memory({ cwd: tmp(), env: { HOME: tmp() } })).name, 'serena');
});

test('AGENTICDADDY_MEMORY=files gives files', async () => {
  assert.equal((await memory({ cwd: tmp(), env: { HOME: tmp(), AGENTICDADDY_MEMORY: 'files' } })).name, 'files');
});

// Catches: a typo in the setting crashing every hook that touches memory, or sending writes to a path built from the typo.
test('an unknown AGENTICDADDY_MEMORY value falls back to serena', async () => {
  for (const value of ['mem0', '../files', '']) {
    assert.equal((await memory({ cwd: tmp(), env: { HOME: tmp(), AGENTICDADDY_MEMORY: value } })).name, 'serena', value);
  }
});

test('the memory_backend plugin option is used when the environment variable is absent', async () => {
  assert.equal((await memory({ cwd: tmp(), env: { HOME: tmp(), CLAUDE_PLUGIN_OPTION_MEMORY_BACKEND: 'files' } })).name, 'files');
  assert.equal((await memory({ cwd: tmp(), env: { HOME: tmp(), CLAUDE_PLUGIN_OPTION_MEMORY_BACKEND: 'files', AGENTICDADDY_MEMORY: 'serena' } })).name, 'serena');
});
