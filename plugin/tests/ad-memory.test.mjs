// Tests for `ad.mjs memory` (plugin spec 8.1, 8.4): list, load and migrate. Phase 4 plan T2, T8, T9, T10.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, basename } from 'node:path';
import { existsSync, rmSync, readFileSync, readdirSync, mkdirSync, chmodSync } from 'node:fs';
import { buildRecord } from '../hooks/lib/record.mjs';
import { memory } from '../memory/index.mjs';
import { ad, gitRepo, tmp, write, writeState, snapshot } from './helpers.mjs';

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

// --- T8: --project, the store of another project ---

// A repo the plugin has seen: one session record names its worktree.
function seen(home) {
  const repo = gitRepo();
  const text = buildRecord({ session: 's', kind: 'attended', project: basename(repo), worktree: repo, branch: 'main', start: '2026-12-10T10:00:00.000Z', end: '2026-12-10T11:00:00.000Z', prompts: ['p'] });
  write(join(home, '.claude', 'agenticdaddy', 'sessions', basename(repo), '2026-12-10-s.md'), text);
  return repo;
}

for (const name of BACKENDS) {
  const extra = { AGENTICDADDY_MEMORY: name };

  // Catches: a note that is found in another project and then can't be read.
  test(`${name}: the command a search in B printed for a note of A, run in B, prints A's note`, () => {
    const home = tmp();
    const [a, b] = [seen(home), seen(home)];
    assert.equal(ad(['remember', 'The staging API needs the VPN.'], { home, cwd: a, extra }).status, 0);
    const found = ad(['search', 'vpn'], { home, cwd: b, extra }).stdout;
    const command = found.match(/^ {2}read it: ad\.mjs (memory load .+)$/m)[1];
    assert.equal(command, `memory load ad/notes/the-staging-api-needs-the-vpn --project ${basename(a)}`);
    const r = ad(command.split(' '), { home, cwd: b, extra });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.startsWith('The staging API needs the VPN.\n\nRemembered '), r.stdout);
  });

  // Catches: this project's memory of the same name printed in place of the other project's.
  test(`${name}: when A and B each have ad/notes/x, memory load ad/notes/x --project A run in B prints A's text and not B's`, async () => {
    const home = tmp();
    const [a, b] = [seen(home), seen(home)];
    await (await open(home, a, name)).save({ scope: 'project', key: 'ad/notes/x', text: 'the text of A' });
    await (await open(home, b, name)).save({ scope: 'project', key: 'ad/notes/x', text: 'the text of B' });
    assert.equal(mem(home, b, ['load', 'ad/notes/x', '--project', basename(a)], extra).stdout, 'the text of A');
    assert.equal(mem(home, b, ['load', 'ad/notes/x'], extra).stdout, 'the text of B');
    assert.equal(mem(home, b, ['load', 'ad/notes/x', '--project', basename(b)], extra).stdout, 'the text of B');
  });

  test(`${name}: memory list --project A run in B lists A's keys`, async () => {
    const home = tmp();
    const [a, b] = [seen(home), seen(home)];
    await (await open(home, a, name)).save({ scope: 'project', key: 'ad/notes/of-a', text: 'x' });
    await (await open(home, b, name)).save({ scope: 'project', key: 'ad/notes/of-b', text: 'x' });
    assert.match(mem(home, b, ['list', '--project', basename(a)], extra).stdout, /^ad\/notes\/of-a  \d{4}-\d\d-\d\d\n$/);
  });

  test(`${name}: --project with a name no record knows, or whose worktree is gone, exits 1, and with --global exits 2`, async () => {
    const home = tmp();
    const [a, b] = [seen(home), seen(home)];
    await (await open(home, a, name)).save({ scope: 'project', key: 'ad/notes/x', text: 'the text of A' });
    const unknown = mem(home, b, ['load', 'ad/notes/x', '--project', 'no-such-project'], extra);
    assert.deepEqual([unknown.status, unknown.stdout], [1, '']);
    assert.match(unknown.stderr, /^No session record names a project called no-such-project\.\n$/);
    assert.equal(mem(home, b, ['list', '--project', 'no-such-project'], extra).status, 1);
    assert.equal(mem(home, b, ['load', 'ad/notes/x', '--project', basename(a), '--global'], extra).status, 2);
    rmSync(a, { recursive: true });
    const gone = mem(home, b, ['load', 'ad/notes/x', '--project', basename(a)], extra);
    assert.deepEqual([gone.status, gone.stdout], [1, '']);
    assert.match(gone.stderr, /worktree.*gone/);
  });
}

// --- T9: migrate, the dry run ---

// The source is `from`, seeded through the adapter. Each text holds a word that appears nowhere
// else, so a test can tell that no memory text was printed. One memory is a person's, outside ad/.
// Sizes, worked out by hand: "handoff UNIQUEALPHA\n" is 20 bytes, "vpn UNIQUEBETA" is 14, and
// "café UNIQUEGAMMA" is 16 characters and 17 bytes.
const WORDS = ['UNIQUEALPHA', 'UNIQUEBETA', 'UNIQUEGAMMA', 'UNIQUEDELTA'];
async function seeded(from = 'files', { serenaFolder = true } = {}) {
  const [home, repo] = [tmp(), gitRepo()];
  if (serenaFolder) mkdirSync(join(repo, '.serena'));
  const source = await open(home, repo, from);
  await source.save({ scope: 'project', key: 'ad/handoff', text: 'handoff UNIQUEALPHA\n' });
  await source.save({ scope: 'project', key: 'ad/notes/vpn', text: 'vpn UNIQUEBETA' });
  await source.save({ scope: 'global', key: 'ad/notes/everywhere', text: 'café UNIQUEGAMMA' });
  const person = from === 'files' ? join(home, '.claude', 'agenticdaddy', 'memory', 'projects', basename(repo), 'MASTER_CONTEXT.md') : join(repo, '.serena', 'memories', 'MASTER_CONTEXT.md');
  write(person, 'a person wrote UNIQUEDELTA\n');
  return { home, repo, person, from, to: from === 'files' ? 'serena' : 'files' };
}
const migrate = ({ home, repo, from }, args, extra = {}) => mem(home, repo, ['migrate', ...args], { AGENTICDADDY_MEMORY: from, ...extra });
const planId = (out) => out.match(/^Plan id: ([0-9a-f]{12})$/m)[1];
// The dry run, then --apply with the id it printed.
function applied(s, extra = {}) {
  const dry = migrate(s, ['--to', s.to]);
  assert.equal(dry.status, 0, dry.stderr);
  return migrate(s, ['--to', s.to, '--apply', planId(dry.stdout)], extra);
}
const everything = ({ home, repo }) => ({ ...snapshot(home), ...snapshot(repo) });

test('a dry run from files to serena lists each ad/ key as copy, with its size', async () => {
  const s = await seeded();
  const r = migrate(s, ['--to', 'serena']);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n');
  assert.equal(lines[0], `Migrate agenticDaddy's memories: files -> serena, project ${basename(s.repo)}`);
  assert.match(lines[1], /^Target: .* is writable/);
  assert.deepEqual(lines.slice(2, 6), ['project  ad/handoff  20 bytes  copy', 'project  ad/notes/vpn  14 bytes  copy', 'global  ad/notes/everywhere  17 bytes  copy', 'copy 3, same 0, differs 0']);
  // Catches: a person's own memory put on the list to copy.
  assert.equal(lines[6], 'Passed over: 1 memory outside ad/. Not copied, not changed.');
  assert.equal(lines[8], `To copy what is listed: ad.mjs memory migrate --to serena --apply ${planId(r.stdout)}`);
  assert.ok(r.stdout.endsWith('\nDry run. Nothing was written.\n'));
});

// Catches: a dry run that writes, or that makes a folder in the target.
test('every file under HOME and under the repo is byte for byte the same after a dry run', async () => {
  for (const from of BACKENDS) {
    const s = await seeded(from, { serenaFolder: from === 'serena' });
    const before = everything(s);
    assert.equal(migrate(s, ['--to', s.to]).status, 0);
    assert.equal(migrate(s, ['--to', s.to, '--scope', 'global']).status, 0);
    assert.deepEqual(everything(s), before, from);
  }
});

test('a key the target already holds with the same text is same, and with another text it is differs', async () => {
  const s = await seeded();
  const target = await open(s.home, s.repo, 'serena');
  await target.save({ scope: 'project', key: 'ad/handoff', text: 'handoff UNIQUEALPHA\n' });
  await target.save({ scope: 'project', key: 'ad/notes/vpn', text: 'vpn UNIQUEBETA and more' });
  const out = migrate(s, ['--to', 'serena']).stdout;
  assert.deepEqual(out.split('\n').slice(2, 6), ['project  ad/handoff  20 bytes  same', 'project  ad/notes/vpn  14 bytes  differs', 'global  ad/notes/everywhere  17 bytes  copy', 'copy 1, same 1, differs 1']);
});

// Catches: a memory's text printed into the conversation.
test('the output holds no word of any memory\'s text, in a dry run and after --apply', async () => {
  const s = await seeded();
  const dry = migrate(s, ['--to', 'serena']);
  const done = migrate(s, ['--to', 'serena', '--apply', planId(dry.stdout)]);
  assert.equal(done.status, 0, done.stderr);
  for (const word of [...WORDS, 'handoff U', 'caf']) for (const r of [dry, done]) assert.equal((r.stdout + r.stderr).includes(word), false, word);
});

// Catches: a typo in --to sending a copy of every memory to Serena, which is what an unknown setting means.
test('--to mem0 exits 2 and writes nothing, --to the backend in use exits 1, and no --to exits 2', async () => {
  const s = await seeded();
  const before = everything(s);
  for (const [args, status] of [[['--to', 'mem0'], 2], [['--to', '../files'], 2], [['--to', 'files'], 1], [[], 2], [['--to', 'serena', '--scope', 'team'], 2], [['--to', 'serena', 'extra'], 2]]) {
    const r = migrate(s, args);
    assert.deepEqual([r.status, r.stdout], [status, ''], JSON.stringify(args));
  }
  assert.match(migrate(s, ['--to', 'mem0']).stderr, /mem0.*serena, files/s);
  assert.deepEqual(everything(s), before);
});

test('--scope global lists no project key, and --scope project no global one', async () => {
  const s = await seeded();
  const rows = (args) => migrate(s, ['--to', 'serena', ...args]).stdout.split('\n').filter((line) => / bytes {2}/.test(line));
  assert.deepEqual(rows(['--scope', 'global']), ['global  ad/notes/everywhere  17 bytes  copy']);
  assert.deepEqual(rows(['--scope', 'project']), ['project  ad/handoff  20 bytes  copy', 'project  ad/notes/vpn  14 bytes  copy']);
  // The command to copy keeps the scope.
  assert.match(migrate(s, ['--to', 'serena', '--scope', 'global']).stdout, /^To copy what is listed: ad\.mjs memory migrate --to serena --scope global --apply [0-9a-f]{12}$/m);
});

test('the plan id is the same for two runs over the same stores, and changes when a source text changes', async () => {
  const s = await seeded();
  const first = planId(migrate(s, ['--to', 'serena']).stdout);
  assert.equal(planId(migrate(s, ['--to', 'serena']).stdout), first);
  await (await open(s.home, s.repo, 'files')).save({ scope: 'project', key: 'ad/notes/vpn', text: 'vpn UNIQUEBETB' });
  assert.notEqual(planId(migrate(s, ['--to', 'serena']).stdout), first);
});

test('another project\'s memories are not listed', async () => {
  const s = await seeded();
  await (await open(s.home, gitRepo(), 'files')).save({ scope: 'project', key: 'ad/notes/of-another-project', text: 'x' });
  assert.equal(migrate(s, ['--to', 'serena']).stdout.includes('of-another-project'), false);
});

// --- T10: migrate --apply ---

// Catches: the source changed by the run.
test('after --apply every file of the source store is byte for byte the same, and every key reads the same from the target', async () => {
  for (const from of BACKENDS) {
    const s = await seeded(from);
    const sourceDirs = from === 'files' ? [join(s.home, '.claude', 'agenticdaddy', 'memory')] : [join(s.repo, '.serena'), join(s.home, '.serena')];
    const before = sourceDirs.map(snapshot);
    const r = applied(s);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^copied 3, same 0, differs 0, failed 0$/m);
    assert.deepEqual(sourceDirs.map(snapshot), before, from);
    const target = await open(s.home, s.repo, s.to);
    assert.equal(await target.load({ scope: 'project', key: 'ad/handoff' }), 'handoff UNIQUEALPHA\n');
    assert.equal(await target.load({ scope: 'project', key: 'ad/notes/vpn' }), 'vpn UNIQUEBETA');
    assert.equal(await target.load({ scope: 'global', key: 'ad/notes/everywhere' }), 'café UNIQUEGAMMA');
    // It says that nothing was removed, and how to change the setting.
    assert.match(r.stdout, new RegExp(`Nothing was removed or changed in ${from}\\..*AGENTICDADDY_MEMORY.*${s.to}`, 's'));
  }
});

// Catches: a person's own Serena memory copied into a second store, or changed.
test('a memory outside ad/ in the Serena store is the same bytes after a run in each direction, and is not in the files store', async () => {
  const s = await seeded('serena');
  assert.equal(applied(s).status, 0);
  const back = { ...s, from: 'files', to: 'serena' };
  await (await open(s.home, s.repo, 'files')).save({ scope: 'project', key: 'ad/notes/new-in-files', text: 'added later' });
  assert.equal(applied(back).status, 0);
  assert.equal(readFileSync(s.person, 'utf8'), 'a person wrote UNIQUEDELTA\n');
  const filesStore = join(s.home, '.claude', 'agenticdaddy', 'memory');
  assert.equal(Object.keys(snapshot(filesStore)).some((path) => path.includes('MASTER_CONTEXT')), false);
  assert.equal(readFileSync(join(s.repo, '.serena', 'memories', 'ad', 'notes', 'new-in-files.md'), 'utf8'), 'added later');
});

// Question 2, answer A: leave both as they are, and say so.
test('a differs key is unchanged in both stores, and is named in the output', async () => {
  const s = await seeded();
  const target = await open(s.home, s.repo, 'serena');
  await target.save({ scope: 'project', key: 'ad/handoff', text: 'a newer handoff in the target\n' });
  const r = applied(s);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^copied 2, same 0, differs 1, failed 0$/m);
  assert.match(r.stdout, /^differs \(left as it is in both stores\): project ad\/handoff$/m);
  assert.equal(await target.load({ scope: 'project', key: 'ad/handoff' }), 'a newer handoff in the target\n');
  assert.equal(await (await open(s.home, s.repo, 'files')).load({ scope: 'project', key: 'ad/handoff' }), 'handoff UNIQUEALPHA\n');
});

// Catches: a copy of something no dry run showed.
test('--apply with the id of an older state exits 1 and writes nothing, and --apply with no id exits 2', async () => {
  const s = await seeded();
  const old = planId(migrate(s, ['--to', 'serena']).stdout);
  await (await open(s.home, s.repo, 'files')).save({ scope: 'project', key: 'ad/notes/added-after-the-dry-run', text: 'x' });
  const before = everything(s);
  const r = migrate(s, ['--to', 'serena', '--apply', old]);
  assert.deepEqual([r.status, r.stdout], [1, '']);
  assert.match(r.stderr, /dry run again/);
  for (const args of [['--to', 'serena', '--apply'], ['--to', 'serena', '--apply', '']]) assert.equal(migrate(s, args).status, 2, JSON.stringify(args));
  assert.deepEqual(everything(s), before);
});

// Catches: a migration run by a bot.
test('in a bot or headless session --apply exits 1 and writes nothing, and the dry run still works', async () => {
  for (const bot of [{ CLAUDE_CODE_ENTRYPOINT: 'orca', ORCA_AGENT_SESSION_ID: 'x', ORCA_TERMINAL_HANDLE: 'structworker_1' }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }]) {
    const s = await seeded();
    const dry = migrate(s, ['--to', 'serena'], bot);
    assert.equal(dry.status, 0, dry.stderr);
    const before = everything(s);
    const r = migrate(s, ['--to', 'serena', '--apply', planId(dry.stdout)], bot);
    assert.deepEqual([r.status, r.stdout], [1, '']);
    assert.match(r.stderr, /person/);
    assert.deepEqual(everything(s), before);
  }
});

// The kind the load rule recorded wins over a variable put in front of the command.
test('a session the state calls a bot can\'t apply by setting AGENTICDADDY_KIND', async () => {
  const s = await seeded();
  const id = planId(migrate(s, ['--to', 'serena']).stdout);
  writeState(s.home, { kind: 'bot' });
  assert.equal(migrate(s, ['--to', 'serena', '--apply', id], { AGENTICDADDY_KIND: 'attended' }).status, 1);
  assert.equal(existsSync(join(s.repo, '.serena', 'memories')), false);
});

test('a target that can\'t be written exits 1 before any key is copied', async (t) => {
  const s = await seeded();
  const dir = join(s.repo, '.serena', 'memories');
  mkdirSync(dir);
  const id = planId(migrate(s, ['--to', 'serena']).stdout);
  chmodSync(dir, 0o555);
  t.after(() => chmodSync(dir, 0o755));
  const r = migrate(s, ['--to', 'serena', '--apply', id]);
  assert.deepEqual([r.status, r.stdout], [1, '']);
  assert.match(r.stderr, /can't be read and written/);
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(existsSync(join(s.home, '.serena')), false, 'the global key was not copied either');
});

test('a key that can\'t be saved is failed, the others are copied, and the exit code is 1', async (t) => {
  const s = await seeded();
  // The notes folder of the target can't be written: the note fails, the handoff beside it does not.
  const notes = join(s.repo, '.serena', 'memories', 'ad', 'notes');
  mkdirSync(notes, { recursive: true });
  chmodSync(notes, 0o555);
  t.after(() => chmodSync(notes, 0o755));
  const r = applied(s);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^copied 2, same 0, differs 0, failed 1$/m);
  assert.match(r.stdout, /^failed \(not copied\): project ad\/notes\/vpn$/m);
  assert.equal(readFileSync(join(s.repo, '.serena', 'memories', 'ad', 'handoff.md'), 'utf8'), 'handoff UNIQUEALPHA\n');
});

test('a repo with no .serena migrates to the global ad/projects/<project>/ and gets no .serena', async () => {
  const s = await seeded('files', { serenaFolder: false });
  assert.equal(applied(s).status, 0);
  assert.equal(existsSync(join(s.repo, '.serena')), false);
  assert.equal(readFileSync(join(s.home, '.serena', 'memories', 'global', 'ad', 'projects', basename(s.repo), 'handoff.md'), 'utf8'), 'handoff UNIQUEALPHA\n');
  assert.equal(readFileSync(join(s.home, '.serena', 'memories', 'global', 'ad', 'notes', 'everywhere.md'), 'utf8'), 'café UNIQUEGAMMA');
});

test('another project\'s memories are the same bytes after the run, in both stores', async () => {
  const s = await seeded();
  const other = gitRepo();
  mkdirSync(join(other, '.serena'));
  await (await open(s.home, other, 'files')).save({ scope: 'project', key: 'ad/handoff', text: 'the other project, files' });
  await (await open(s.home, other, 'serena')).save({ scope: 'project', key: 'ad/handoff', text: 'the other project, serena' });
  const before = [snapshot(join(other, '.serena')), snapshot(join(s.home, '.claude', 'agenticdaddy', 'memory', 'projects', basename(other)))];
  assert.equal(applied(s).status, 0);
  assert.deepEqual([snapshot(join(other, '.serena')), snapshot(join(s.home, '.claude', 'agenticdaddy', 'memory', 'projects', basename(other)))], before);
});

test('the run file lists every key with its action, and holds no word of any memory\'s text', async () => {
  const s = await seeded();
  const target = await open(s.home, s.repo, 'serena');
  await target.save({ scope: 'project', key: 'ad/handoff', text: 'a newer handoff in the target\n' });
  const r = applied(s);
  const dir = join(s.home, '.claude', 'agenticdaddy', 'migrations');
  const [name] = readdirSync(dir);
  assert.match(name, /^\d{4}-\d\d-\d\dT[\d-]+Z-files-to-serena\.json$/);
  assert.ok(r.stdout.includes(`Run file: ${join(dir, name)}`));
  const text = readFileSync(join(dir, name), 'utf8');
  const run = JSON.parse(text);
  assert.deepEqual([run.source, run.target, run.project], ['files', 'serena', basename(s.repo)]);
  assert.deepEqual(run.rows.map((row) => [row.scope, row.key, row.action, row.size]), [['project', 'ad/handoff', 'differs', 20], ['project', 'ad/notes/vpn', 'copied', 14], ['global', 'ad/notes/everywhere', 'copied', 17]]);
  // SHA-256 of "vpn UNIQUEBETA", from `printf 'vpn UNIQUEBETA' | shasum -a 256`.
  assert.equal(run.rows[1].sha256, '752b68f6c265115275ab130a05f5cbc1abf6a51697dfc4195bf8afad93aa1516');
  for (const word of WORDS) assert.equal(text.includes(word), false, word);
});

test('a second --apply with a fresh id copies nothing: every row is same', async () => {
  const s = await seeded();
  assert.equal(applied(s).status, 0);
  const before = [snapshot(join(s.repo, '.serena')), snapshot(join(s.home, '.serena'))];
  const again = applied(s);
  assert.equal(again.status, 0);
  assert.match(again.stdout, /^copied 0, same 3, differs 0, failed 0$/m);
  assert.deepEqual([snapshot(join(s.repo, '.serena')), snapshot(join(s.home, '.serena'))], before);
});
