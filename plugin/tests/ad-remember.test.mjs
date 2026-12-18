// Tests for `ad.mjs remember` (plugin spec 8.3). Phase 4 plan T1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, basename } from 'node:path';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { memory } from '../memory/index.mjs';
import { ad, folderOf, gitRepo, tmp, write } from './helpers.mjs';

const FILES = { AGENTICDADDY_MEMORY: 'files' };
const TOKEN = 'ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
const TRAILER = /\n\nRemembered \d{4}-\d\d-\d\d, project (\S+), branch (\S+)\.\n$/;

const remember = (home, cwd, args, { input = '', extra = FILES } = {}) => ad(['remember', ...args], { home, cwd, input, extra });
const store = (home, cwd, name = 'files') => memory({ cwd, env: { HOME: home, AGENTICDADDY_MEMORY: name } });
const keys = async (home, cwd, scope) => (await (await store(home, cwd)).list({ scope })).map((entry) => entry.key).sort();

// Every file under a folder, as relative paths.
const files = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(folderOf(e), e.name).slice(dir.length + 1)).sort() : []);

test('remember writes ad/notes/<slug> in the project scope, and the text reads back', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  const r = remember(home, repo, ['the deploy script wants node 24']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(await keys(home, repo, 'project'), ['ad/notes/the-deploy-script-wants-node-24']);
  const text = await (await store(home, repo)).load({ scope: 'project', key: 'ad/notes/the-deploy-script-wants-node-24' });
  assert.ok(text.startsWith('the deploy script wants node 24\n\nRemembered '), text);
  assert.deepEqual(text.match(TRAILER).slice(1), [basename(repo), 'main']);
  // It says where the note went: the key, the scope and the backend.
  assert.match(r.stdout, /ad\/notes\/the-deploy-script-wants-node-24.*project.*files/);
});

// Worked out by hand: the first six words are "The staging API needs the VPN,". Lower case, and
// each run of other characters is one dash: the-staging-api-needs-the-vpn.
test('the slug of \'The staging API needs the VPN, always!\' is the-staging-api-needs-the-vpn', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  remember(home, repo, ['The staging API needs the VPN, always!']);
  assert.deepEqual(await keys(home, repo, 'project'), ['ad/notes/the-staging-api-needs-the-vpn']);
});

test('a slug is cut at 48 characters and does not end in a dash', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  // Six words of ten letters: 65 characters with the dashes. 48 characters end inside the fifth word.
  remember(home, repo, ['aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd eeeeeeeeee ffffffffff tail']);
  assert.deepEqual(await keys(home, repo, 'project'), ['ad/notes/aaaaaaaaaa-bbbbbbbbbb-cccccccccc-dddddddddd-eeee']);
  remember(home, repo, ['aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd eee !!!! x']);
  assert.ok((await keys(home, repo, 'project')).includes('ad/notes/aaaaaaaaaa-bbbbbbbbbb-cccccccccc-dddddddddd-eee'));
});

test('a text with no letter or digit gets note-<date>', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  assert.equal(remember(home, repo, ['?!? ...']).status, 0);
  assert.match((await keys(home, repo, 'project'))[0], /^ad\/notes\/note-\d{4}-\d\d-\d\d$/);
});

// Catches: a note that is not about this project landing in the project's store, or the other way round.
test('--global writes to the global scope and the project scope stays empty', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  assert.equal(remember(home, repo, ['--global', 'prefer bun over npm']).status, 0);
  assert.deepEqual(await keys(home, repo, 'global'), ['ad/notes/prefer-bun-over-npm']);
  assert.deepEqual(await keys(home, repo, 'project'), []);
});

// Catches: a note written over an older note that starts with the same words.
test('a second note with the same first six words gets -2, and the first is unchanged', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  remember(home, repo, ['the staging API needs the VPN on mondays']);
  const m = await store(home, repo);
  const first = await m.load({ scope: 'project', key: 'ad/notes/the-staging-api-needs-the-vpn' });
  remember(home, repo, ['the staging API needs the VPN on fridays']);
  remember(home, repo, ['the staging API needs the VPN on sundays']);
  assert.deepEqual(await keys(home, repo, 'project'), ['ad/notes/the-staging-api-needs-the-vpn', 'ad/notes/the-staging-api-needs-the-vpn-2', 'ad/notes/the-staging-api-needs-the-vpn-3']);
  assert.equal(await m.load({ scope: 'project', key: 'ad/notes/the-staging-api-needs-the-vpn' }), first);
  assert.ok((await m.load({ scope: 'project', key: 'ad/notes/the-staging-api-needs-the-vpn-2' })).startsWith('the staging API needs the VPN on fridays\n'));
});

test('the same text twice leaves one note', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  remember(home, repo, ['the staging API needs the VPN']);
  const r = remember(home, repo, ['the staging API needs the VPN']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /already kept/);
  assert.deepEqual(await keys(home, repo, 'project'), ['ad/notes/the-staging-api-needs-the-vpn']);
});

test('a GitHub token in the text is masked in the file', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  remember(home, repo, [`push with ${TOKEN} from the build box`]);
  const dir = join(home, '.claude', 'agenticdaddy', 'memory');
  assert.equal(readFileSync(join(dir, 'projects', basename(repo), 'ad', 'notes', 'push-with-masked-from-the-build.md'), 'utf8').startsWith('push with [masked] from the build box\n'), true);
});

// Catches: a token reaching the note's name, which load prints at every session start.
test('a note whose first word is a token: no part of the token is in the key, in the file name, in the file or in what the command prints', () => {
  const [home, repo] = [tmp(), gitRepo()];
  const r = remember(home, repo, [`${TOKEN} is the deploy key`]);
  assert.equal(r.status, 0, r.stderr);
  const dir = join(home, '.claude', 'agenticdaddy', 'memory');
  const names = files(dir);
  assert.deepEqual(names, [join('projects', basename(repo), 'ad', 'notes', 'masked-is-the-deploy-key.md')]);
  for (const part of ['ghp_', 'AbCdEf', 'abcdef', '0123456789']) {
    assert.equal(names.join(' ').toLowerCase().includes(part.toLowerCase()), false, part);
    assert.equal(readFileSync(join(dir, names[0]), 'utf8').includes(part), false, part);
    assert.equal((r.stdout + r.stderr).includes(part), false, part);
  }
});

// Catches: a note of several lines saved as one line.
test('a text of three lines on standard input keeps its line breaks', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  const r = remember(home, repo, [], { input: 'Deploy steps\n1. tag\n2. push the tag\n' });
  assert.equal(r.status, 0, r.stderr);
  const text = await (await store(home, repo)).load({ scope: 'project', key: 'ad/notes/deploy-steps-1-tag-2-push' });
  assert.ok(text.startsWith('Deploy steps\n1. tag\n2. push the tag\n\nRemembered '), text);
});

test('no text exits 2 and writes nothing', () => {
  const [home, repo] = [tmp(), gitRepo()];
  for (const [args, input] of [[[], ''], [['   '], ''], [[], ' \n\n'], [['--global'], '']]) {
    const r = remember(home, repo, args, { input });
    assert.deepEqual([r.status, r.stdout], [2, ''], JSON.stringify([args, input]));
  }
  assert.deepEqual(files(join(home, '.claude')), []);
});

test('a text of 4,001 characters exits 1 and writes nothing, and one of 4,000 is kept', async () => {
  const [home, repo] = [tmp(), gitRepo()];
  const r = remember(home, repo, [], { input: `note ${'x'.repeat(3996)}` });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /4,000/);
  assert.deepEqual(files(join(home, '.claude')), []);
  assert.equal(remember(home, repo, [], { input: `note ${'x'.repeat(3995)}` }).status, 0);
});

test('it needs no session', () => {
  const [home, repo] = [tmp(), gitRepo()];
  assert.equal(remember(home, repo, ['works with no session'], { extra: { ...FILES, CLAUDE_CODE_SESSION_ID: '' } }).status, 0);
});

test('Serena: in a repo with .serena the note is the file .serena/memories/ad/notes/<slug>.md', () => {
  const [home, repo] = [tmp(), gitRepo()];
  write(join(repo, '.serena', 'project.yml'), 'name: x\n');
  const r = remember(home, repo, ['the staging API needs the VPN'], { extra: {} });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /serena/);
  assert.ok(readFileSync(join(repo, '.serena', 'memories', 'ad', 'notes', 'the-staging-api-needs-the-vpn.md'), 'utf8').startsWith('the staging API needs the VPN\n'));
  assert.equal(existsSync(join(home, '.serena')), false);
});

// Catches: a write landing on a memory a person or sc:save wrote.
test('Serena: a memory outside ad/ is unchanged after a remember', () => {
  const [home, repo] = [tmp(), gitRepo()];
  const own = write(join(repo, '.serena', 'memories', 'the-staging-api-needs-the-vpn.md'), 'written by a person\n');
  const mine = write(join(repo, '.serena', 'memories', 'MASTER_CONTEXT.md'), '# Master context\n');
  assert.equal(remember(home, repo, ['the staging API needs the VPN'], { extra: {} }).status, 0);
  assert.deepEqual([readFileSync(own, 'utf8'), readFileSync(mine, 'utf8')], ['written by a person\n', '# Master context\n']);
  assert.deepEqual(files(join(repo, '.serena', 'memories')), ['MASTER_CONTEXT.md', 'ad/notes/the-staging-api-needs-the-vpn.md', 'the-staging-api-needs-the-vpn.md']);
});
