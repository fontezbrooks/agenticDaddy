// What only the Serena backend promises (plugin spec 8.2): where files land, and what it must never write.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, basename } from 'node:path';
import { existsSync, readFileSync, readdirSync, chmodSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { memory } from '../memory/index.mjs';
import { gitRepo, git, tmp, write } from './helpers.mjs';

async function open({ serenaFolder }) {
  const home = tmp();
  const repo = gitRepo();
  if (serenaFolder) write(join(repo, '.serena', 'memories', 'MASTER_CONTEXT.md'), '# Master context\nThe billing service owns invoices.\n');
  return { home, repo, m: await memory({ cwd: join(repo, 'src'), env: { HOME: home } }) };
}

test('with .serena/, a save lands in .serena/memories/ad/', async () => {
  const { repo, home, m } = await open({ serenaFolder: true });
  await m.save({ scope: 'project', key: 'ad/handoff', text: 'handoff text' });
  assert.equal(readFileSync(join(repo, '.serena', 'memories', 'ad', 'handoff.md'), 'utf8'), 'handoff text');
  assert.equal(existsSync(join(home, '.serena')), false, 'nothing goes to the global store');
});

// Catches: the plugin creating untracked files in someone else's repo.
test('without .serena/, a save lands in the global ad/projects/<project>/ and no .serena/ appears', async () => {
  const { repo, home, m } = await open({ serenaFolder: false });
  await m.save({ scope: 'project', key: 'ad/notes/x', text: 'note text' });
  assert.equal(readFileSync(join(home, '.serena', 'memories', 'global', 'ad', 'projects', basename(repo), 'notes', 'x.md'), 'utf8'), 'note text');
  assert.equal(existsSync(join(repo, '.serena')), false);
  assert.equal(await m.load({ scope: 'project', key: 'ad/notes/x' }), 'note text');
});

test('global scope lands in ~/.serena/memories/global/ad/', async () => {
  const { home, m } = await open({ serenaFolder: true });
  await m.save({ scope: 'global', key: 'ad/notes/g', text: 'global note' });
  assert.equal(readFileSync(join(home, '.serena', 'memories', 'global', 'ad', 'notes', 'g.md'), 'utf8'), 'global note');
});

// A handoff written by hand, straight to disk, is what the done-when check uses.
test('a memory file written by hand is loaded', async () => {
  const { repo, m } = await open({ serenaFolder: true });
  write(join(repo, '.serena', 'memories', 'ad', 'handoff.md'), 'written by hand');
  assert.equal(await m.load({ scope: 'project', key: 'ad/handoff' }), 'written by hand');
});

test('list and search include MASTER_CONTEXT.md, outside ad/', async () => {
  const { m } = await open({ serenaFolder: true });
  await m.save({ scope: 'project', key: 'ad/handoff', text: 'x' });
  assert.deepEqual((await m.list({ scope: 'project' })).map((e) => e.key).sort(), ['MASTER_CONTEXT', 'ad/handoff']);
  assert.deepEqual((await m.search({ words: ['invoices'], scope: 'project' })).map((h) => h.key), ['MASTER_CONTEXT']);
  assert.equal(await m.load({ scope: 'project', key: 'MASTER_CONTEXT' }), '# Master context\nThe billing service owns invoices.\n');
});

// Catches: a write or a delete landing on a memory a person or sc:save wrote.
test('save and remove of a key outside ad/ are refused', async () => {
  const { repo, m } = await open({ serenaFolder: true });
  for (const scope of ['project', 'global']) {
    await assert.rejects(async () => m.save({ scope, key: 'MASTER_CONTEXT', text: 'overwritten' }), /ad\//);
    await assert.rejects(async () => m.save({ scope, key: 'adx/handoff', text: 'x' }), /ad\//);
    await assert.rejects(async () => m.remove({ scope, key: 'MASTER_CONTEXT' }), /ad\//);
  }
  assert.ok(readFileSync(join(repo, '.serena', 'memories', 'MASTER_CONTEXT.md'), 'utf8').startsWith('# Master context'));
});

test('a global key under ad/projects/ is refused, since that is where project memories fall back to', async () => {
  const { m } = await open({ serenaFolder: false });
  await assert.rejects(async () => m.save({ scope: 'global', key: 'ad/projects/other/handoff', text: 'x' }), /key/);
});

test('health is not ok when the folder can\'t be written', async (t) => {
  const { repo, m } = await open({ serenaFolder: true });
  const dir = join(repo, '.serena', 'memories');
  chmodSync(dir, 0o555);
  t.after(() => chmodSync(dir, 0o755));
  const h = await m.health();
  assert.equal(h.ok, false);
  assert.ok(h.detail.includes(dir), h.detail);
});

// Catches: a linked worktree not seeing the handoff kept in the main checkout, and saves
// splitting one project's memory across two stores.
test('a linked worktree with no .serena of its own uses the main checkout\'s', async () => {
  const home = tmp();
  const repo = gitRepo();
  write(join(repo, '.serena', 'memories', 'ad', 'handoff.md'), 'handoff in the main checkout');
  const linked = join(tmp(), 'linked');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/w', linked);
  const m = await memory({ cwd: linked, env: { HOME: home } });
  assert.equal(await m.load({ scope: 'project', key: 'ad/handoff' }), 'handoff in the main checkout');
  await m.save({ scope: 'project', key: 'ad/notes/w', text: 'from the worktree' });
  assert.equal(readFileSync(join(repo, '.serena', 'memories', 'ad', 'notes', 'w.md'), 'utf8'), 'from the worktree');
  assert.equal(existsSync(join(linked, '.serena')), false);
  assert.equal(existsSync(join(home, '.serena')), false);
});

test('a linked worktree that has its own .serena uses its own', async () => {
  const repo = gitRepo();
  write(join(repo, '.serena', 'memories', 'ad', 'handoff.md'), 'main');
  const linked = join(tmp(), 'linked');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/w', linked);
  write(join(linked, '.serena', 'memories', 'ad', 'handoff.md'), 'worktree');
  const m = await memory({ cwd: linked, env: { HOME: tmp() } });
  assert.equal(await m.load({ scope: 'project', key: 'ad/handoff' }), 'worktree');
});

// Serena's location template (serena_config.yml, project_serena_folder_location) can move the folder.
test('a changed project_serena_folder_location is followed', async () => {
  const home = tmp();
  const repo = gitRepo();
  const moved = join(home, 'serena-data', basename(repo));
  write(join(home, '.serena', 'serena_config.yml'), 'gui_log_window: false\nproject_serena_folder_location: $HOME_PLACEHOLDER/serena-data/$projectFolderName\n'.replace('$HOME_PLACEHOLDER', home));
  mkdirSync(moved, { recursive: true });
  const m = await memory({ cwd: repo, env: { HOME: home } });
  await m.save({ scope: 'project', key: 'ad/handoff', text: 'moved' });
  assert.equal(readFileSync(join(moved, 'memories', 'ad', 'handoff.md'), 'utf8'), 'moved');
  assert.equal(existsSync(join(repo, '.serena')), false);
});

// --- phase 4, T3 (question 1, answer A): the files show in git status, and the plugin writes nothing inside a .git folder ---

// Every file under a folder with a hash of its bytes.
function snapshot(dir) {
  return Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name)).sort().map((file) => [file, createHash('sha256').update(readFileSync(file)).digest('hex')]));
}

// Catches: the plugin adding an ignore line to .git/info/exclude, which Fontez ruled out.
test('a save in a repo with .serena writes nothing inside .git, and the file shows as untracked', async () => {
  const { repo, m } = await open({ serenaFolder: true });
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'the person tracks MASTER_CONTEXT');
  const before = snapshot(join(repo, '.git'));
  await m.save({ scope: 'project', key: 'ad/handoff', text: 'handoff text' });
  await m.save({ scope: 'project', key: 'ad/notes/x', text: 'note text' });
  await m.save({ scope: 'global', key: 'ad/notes/g', text: 'global note' });
  assert.deepEqual(snapshot(join(repo, '.git')), before);
  assert.equal(git(repo, 'status', '--porcelain', '--untracked-files=all'), '?? .serena/memories/ad/handoff.md\n?? .serena/memories/ad/notes/x.md\n');
});

test('a save from a linked worktree writes nothing inside the shared .git folder', async () => {
  const repo = gitRepo();
  mkdirSync(join(repo, '.serena'));
  const linked = join(tmp(), 'linked');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/w', linked);
  const before = snapshot(join(repo, '.git'));
  const m = await memory({ cwd: linked, env: { HOME: tmp() } });
  await m.save({ scope: 'project', key: 'ad/notes/w', text: 'from the worktree' });
  assert.deepEqual(snapshot(join(repo, '.git')), before);
  assert.equal(git(linked, 'status', '--porcelain'), '', 'the file is in the main checkout, so the worktree stays clean');
  assert.equal(git(repo, 'status', '--porcelain', '--untracked-files=all'), '?? .serena/memories/ad/notes/w.md\n');
});
