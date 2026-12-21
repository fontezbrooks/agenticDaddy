// ad.ts rules: install, list and uninstall rule packs (docs/plans/2026-12-14-coding-rules.md).
// Every test runs the command the way a person or the model does, in a temporary HOME, against
// a small set of packs made here. The packs the plugin ships are tested in rule-packs.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { readFileSync, readdirSync, lstatSync, mkdirSync, symlinkSync, existsSync, rmSync, statSync } from 'node:fs';
import { ad, tmp, write, gitRepo } from './helpers.mjs';

const COMMON = '# Common\n- Be clear.\n';
const STYLE = '---\npaths:\n  - "**/*.ts"\n---\n# TypeScript\n- No any.\n';
const TESTS = '---\npaths:\n  - "**/*.test.ts"\n---\n# TypeScript tests\n- Await.\n';
const PY = '---\npaths:\n  - "**/*.py"\n---\n# Python\n- Type hints.\n';
const sha = (text) => createHash('sha256').update(text).digest('hex');

// The packs a test installs from: common, typescript (two files) and python.
function source() {
  const dir = tmp('ad-packs-');
  write(join(dir, 'README.md'), 'not a pack\n');
  write(join(dir, 'common', 'pack.json'), JSON.stringify({ summary: 'Every language' }));
  write(join(dir, 'common', 'coding-style.md'), COMMON);
  write(join(dir, 'typescript', 'pack.json'), JSON.stringify({ summary: 'TypeScript', detect: { files: ['tsconfig.json'], deps: ['typescript'], ext: ['.ts'] } }));
  write(join(dir, 'typescript', 'coding-style.md'), STYLE);
  write(join(dir, 'typescript', 'testing.md'), TESTS);
  write(join(dir, 'python', 'pack.json'), JSON.stringify({ summary: 'Python', detect: { files: ['pyproject.toml'], ext: ['.py'] } }));
  write(join(dir, 'python', 'coding-style.md'), PY);
  return dir;
}

// Every file, folder and link under `dir`, with what each holds. Two equal trees are the same on disk.
function tree(dir) {
  const walk = (at) => readdirSync(at).sort().flatMap((name) => {
    const path = join(at, name);
    const stat = lstatSync(path);
    const rel = relative(dir, path);
    if (stat.isSymbolicLink()) return [`${rel} -> link`];
    if (stat.isDirectory()) return [`${rel}/`, ...walk(path)];
    return [`${rel} ${sha(readFileSync(path))}`];
  });
  return existsSync(dir) ? walk(dir) : [];
}

function setup() {
  const home = tmp();
  const packs = source();
  const cwd = tmp('ad-cwd-');
  const rules = (...args) => ad(['rules', ...args], { home, cwd, extra: { AGENTICDADDY_RULES_DIR: packs } });
  const base = join(home, '.claude', 'rules', 'agenticdaddy');
  return { home, packs, cwd, rules, base, record: () => JSON.parse(readFileSync(join(base, 'installed.json'), 'utf8')) };
}

// Catches: a language pack installed without the rules it extends, and a record that cannot tell an edited file from an installed one.
test('install copies the pack and common into rules/agenticdaddy and records a hash per file', () => {
  const t = setup();
  const r = t.rules('install', 'typescript');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(tree(join(t.home, '.claude', 'rules')).map((line) => line.split(' ')[0]), [
    'agenticdaddy/',
    'agenticdaddy/common/',
    'agenticdaddy/common/coding-style.md',
    'agenticdaddy/installed.json',
    'agenticdaddy/typescript/',
    'agenticdaddy/typescript/coding-style.md',
    'agenticdaddy/typescript/testing.md',
  ]);
  assert.equal(readFileSync(join(t.base, 'typescript', 'coding-style.md'), 'utf8'), STYLE);
  assert.deepEqual(t.record().packs, {
    common: { 'coding-style.md': sha(COMMON) },
    typescript: { 'coding-style.md': sha(STYLE), 'testing.md': sha(TESTS) },
  });
  assert.match(r.stdout, /common\s+1 added/);
  assert.match(r.stdout, /typescript\s+2 added/);
});

// Catches: a dry run that writes, which would make it useless as a preview.
test('install --dry-run says what it would do and writes nothing', () => {
  const t = setup();
  const r = t.rules('install', 'typescript', '--dry-run');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run\. Nothing was written\./);
  assert.match(r.stdout, /typescript\s+2 to add/);
  assert.deepEqual(tree(t.home), []);
});

// Catches: a pack name used as a path, which would read or write outside the packs and the rules folder.
test('a pack name that holds a path is a wrong call, and nothing is written', () => {
  const t = setup();
  for (const name of ['../typescript', 'typescript/..', '/etc', 'a/b', '.', '..', 'Type Script']) {
    const r = t.rules('install', name);
    assert.equal(r.status, 2, name);
    assert.match(r.stderr, /not a pack name/, name);
    assert.equal(t.rules('uninstall', name).status, 2, name);
  }
  assert.deepEqual(tree(t.home), []);
});

test('an unknown pack is refused with the names that exist, and nothing is written', () => {
  const t = setup();
  const r = t.rules('install', 'typescript', 'cobol');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown pack: cobol/);
  assert.match(r.stderr, /common, python, typescript/);
  assert.deepEqual(tree(t.home), []);
});

// Catches: a reinstall that rewrites files or the record when nothing changed.
test('installing again when all is current changes nothing on disk', () => {
  const t = setup();
  t.rules('install', 'typescript');
  const before = tree(t.home);
  const stamp = statSync(join(t.base, 'installed.json')).mtimeMs;
  const inode = statSync(join(t.base, 'typescript', 'testing.md')).ino;
  const r = t.rules('install', 'typescript');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Everything is current\. Nothing was written\./);
  assert.deepEqual(tree(t.home), before);
  assert.equal(statSync(join(t.base, 'installed.json')).mtimeMs, stamp);
  assert.equal(statSync(join(t.base, 'typescript', 'testing.md')).ino, inode);
});

// Catches: an update that overwrites a person's edit, and an update that skips the files nobody edited.
test('installing again updates unedited files, keeps an edited one and names it', () => {
  const t = setup();
  t.rules('install', 'typescript');
  const mine = `${STYLE}- My own rule.\n`;
  write(join(t.base, 'typescript', 'coding-style.md'), mine);
  write(join(t.packs, 'typescript', 'coding-style.md'), `${STYLE}- New upstream rule.\n`);
  write(join(t.packs, 'typescript', 'testing.md'), `${TESTS}- New upstream rule.\n`);

  const r = t.rules('install', 'typescript');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(t.base, 'typescript', 'coding-style.md'), 'utf8'), mine);
  assert.equal(readFileSync(join(t.base, 'typescript', 'testing.md'), 'utf8'), `${TESTS}- New upstream rule.\n`);
  assert.match(r.stdout, /typescript\s+1 updated, 1 kept/);
  assert.match(r.stdout, /Kept[^\n]*\n\s+typescript\/coding-style\.md/);
  // The record still holds the hash that was installed, so the file stays "edited" next time too.
  assert.equal(t.record().packs.typescript['coding-style.md'], sha(STYLE));
  assert.equal(t.record().packs.typescript['testing.md'], sha(`${TESTS}- New upstream rule.\n`));
});

// Catches: "everything is current" printed over a file that is not.
test('installing again with only an edited file to keep does not call everything current', () => {
  const t = setup();
  t.rules('install', 'typescript');
  write(join(t.base, 'typescript', 'coding-style.md'), 'mine\n');
  const r = t.rules('install', 'typescript');
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /Everything is current/);
  assert.match(r.stdout, /^Nothing was written\.$/m);
  assert.match(r.stdout, /typescript\s+1 kept/);
});

test('install --force replaces an edited file', () => {
  const t = setup();
  t.rules('install', 'typescript');
  write(join(t.base, 'typescript', 'coding-style.md'), 'mine\n');
  const r = t.rules('install', 'typescript', '--force');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(t.base, 'typescript', 'coding-style.md'), 'utf8'), STYLE);
  assert.equal(t.record().packs.typescript['coding-style.md'], sha(STYLE));
});

// Catches: taking ownership of a file the person put there, so that a later uninstall deletes it.
test('a file that was already there and differs is kept and never recorded', () => {
  const t = setup();
  write(join(t.base, 'typescript', 'coding-style.md'), 'here before\n');
  const r = t.rules('install', 'typescript');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(t.base, 'typescript', 'coding-style.md'), 'utf8'), 'here before\n');
  assert.deepEqual(t.record().packs.typescript, { 'testing.md': sha(TESTS) });
  assert.match(r.stdout, /Kept[^\n]*\n\s+typescript\/coding-style\.md/);

  assert.equal(t.rules('uninstall', '--all').status, 0);
  assert.deepEqual(tree(join(t.home, '.claude', 'rules')).map((line) => line.split(' ')[0]), ['agenticdaddy/', 'agenticdaddy/typescript/', 'agenticdaddy/typescript/coding-style.md']);
});

// Catches: a file a newer plugin dropped from a pack staying installed for ever.
test('a file the pack no longer ships is removed when unedited and kept when edited', () => {
  const t = setup();
  write(join(t.packs, 'typescript', 'old.md'), STYLE);
  write(join(t.packs, 'typescript', 'old-edited.md'), STYLE);
  t.rules('install', 'typescript');
  write(join(t.base, 'typescript', 'old-edited.md'), 'mine\n');
  rmSync(join(t.packs, 'typescript', 'old.md'));
  rmSync(join(t.packs, 'typescript', 'old-edited.md'));

  const r = t.rules('install', 'typescript');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(join(t.base, 'typescript', 'old.md')), false);
  assert.equal(readFileSync(join(t.base, 'typescript', 'old-edited.md'), 'utf8'), 'mine\n');
  // The edited one stays in the record: it is still a file this command installed, and --force can still remove it.
  assert.deepEqual(Object.keys(t.record().packs.typescript).sort(), ['coding-style.md', 'old-edited.md', 'testing.md']);
  assert.match(r.stdout, /typescript\s+1 removed, 1 kept/);
});

// Catches: an uninstall that deletes a person's own rule file, or their edit.
test('uninstall removes only what it installed: an edited file and a file of the person\'s own stay', () => {
  const t = setup();
  t.rules('install', 'typescript', 'python');
  write(join(t.base, 'typescript', 'coding-style.md'), 'edited\n');
  write(join(t.base, 'typescript', 'my-own.md'), 'mine\n');

  const dry = t.rules('uninstall', 'typescript', '--dry-run');
  assert.match(dry.stdout, /Dry run\. Nothing was removed\./);
  assert.equal(existsSync(join(t.base, 'typescript', 'testing.md')), true);

  const r = t.rules('uninstall', 'typescript');
  assert.equal(r.status, 1, 'a kept file means the pack is not gone: not a success');
  assert.match(r.stdout, /typescript\s+1 removed, 1 kept/);
  assert.match(r.stderr, /Kept[^\n]*\n\s+typescript\/coding-style\.md/);
  assert.deepEqual(readdirSync(join(t.base, 'typescript')).sort(), ['coding-style.md', 'my-own.md']);
  assert.equal(existsSync(join(t.base, 'python', 'coding-style.md')), true);
  // The kept file stays in the record, so list still shows it and a later --force can finish the job.
  assert.deepEqual(t.record().packs.typescript, { 'coding-style.md': sha(STYLE) });
  assert.match(t.rules('list').stdout, /^ {2}typescript .* user: 1 edited$/m);
});

// Catches: an uninstall that kept a file and then forgot it, leaving a folder no command can clear.
test('after uninstall kept an edited file, uninstall --force removes it and the home folder is as it was', () => {
  const t = setup();
  t.rules('install', 'typescript');
  write(join(t.base, 'typescript', 'coding-style.md'), 'edited\n');
  assert.equal(t.rules('uninstall', '--all').status, 1);
  assert.deepEqual(Object.keys(t.record().packs), ['typescript']);
  const r = t.rules('uninstall', '--all', '--force');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(tree(t.home), []);
});

test('uninstall --force removes an edited file, and still not a file of the person\'s own', () => {
  const t = setup();
  t.rules('install', 'typescript');
  write(join(t.base, 'typescript', 'coding-style.md'), 'edited\n');
  write(join(t.base, 'typescript', 'my-own.md'), 'mine\n');
  const r = t.rules('uninstall', 'typescript', '--force');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(join(t.base, 'typescript')), ['my-own.md']);
});

// Catches: language packs left behind with the rules they extend gone.
test('uninstalling common while another pack is installed is refused', () => {
  const t = setup();
  t.rules('install', 'typescript');
  const before = tree(t.home);
  const r = t.rules('uninstall', 'common');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /common.*typescript/);
  assert.deepEqual(tree(t.home), before);
  assert.equal(t.rules('uninstall', 'common', 'typescript').status, 0);
});

test('uninstall of a pack that is not installed says so, and of a name nobody knows is refused', () => {
  const t = setup();
  t.rules('install', 'typescript');
  const r = t.rules('uninstall', 'python');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /python\s+not installed/);
  const unknown = t.rules('uninstall', 'cobol');
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /unknown pack: cobol/);
});

// Catches: uninstall leaving folders or a record behind, or touching ECC's rules and the person's own.
test('install then uninstall --all leaves the home folder as it was', () => {
  const empty = setup();
  empty.rules('install', 'typescript', 'python');
  assert.equal(empty.rules('uninstall', '--all').status, 0);
  assert.deepEqual(tree(empty.home), [], 'nothing was there before, so nothing is there after');

  const t = setup();
  write(join(t.home, '.claude', 'rules', 'ecc', 'common', 'coding-style.md'), 'ecc\n');
  write(join(t.home, '.claude', 'rules', 'mine.md'), 'mine\n');
  mkdirSync(join(t.home, '.claude', 'rules', 'empty-of-mine'));
  const before = tree(t.home);
  t.rules('install', 'typescript', 'python');
  const r = t.rules('uninstall', '--all');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(tree(t.home), before);
});

// Catches: writing or deleting through a link to somewhere outside the rules folder.
test('a link at or under rules/agenticdaddy is refused, for install and for uninstall', () => {
  for (const where of ['agenticdaddy', 'agenticdaddy/typescript', 'agenticdaddy/typescript/coding-style.md', 'agenticdaddy/installed.json']) {
    const t = setup();
    const outside = tmp('ad-outside-');
    const target = where.endsWith('.md') || where.endsWith('.json') ? write(join(outside, 'file'), 'outside\n') : outside;
    const link = join(t.home, '.claude', 'rules', where);
    mkdirSync(join(link, '..'), { recursive: true });
    symlinkSync(target, link);
    const before = tree(outside);

    const r = t.rules('install', 'typescript');
    assert.equal(r.status, 1, where);
    assert.match(r.stderr, /is a link/, where);
    assert.deepEqual(tree(outside), before, where);
    assert.deepEqual(tree(join(t.home, '.claude', 'rules')).filter((line) => /\.md [0-9a-f]{64}$/.test(line)), [], `${where}: no rule file written beside the link`);
  }

  // A link put in after install: uninstall must not follow it or delete through it.
  const t = setup();
  t.rules('install', 'typescript');
  const outside = tmp('ad-outside-');
  write(join(outside, 'coding-style.md'), STYLE);
  write(join(outside, 'testing.md'), TESTS);
  rmSync(join(t.base, 'typescript'), { recursive: true });
  symlinkSync(outside, join(t.base, 'typescript'));
  const r = t.rules('uninstall', 'typescript');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /is a link/);
  assert.deepEqual(readdirSync(outside).sort(), ['coding-style.md', 'testing.md']);
});

// The rules folder itself may be a link: people keep ~/.claude/rules in a dotfiles repo.
test('rules being a link the person made is followed', () => {
  const t = setup();
  const dotfiles = tmp('ad-dotfiles-');
  mkdirSync(join(t.home, '.claude'), { recursive: true });
  symlinkSync(dotfiles, join(t.home, '.claude', 'rules'));
  assert.equal(t.rules('install', 'python').status, 0);
  assert.equal(readFileSync(join(dotfiles, 'agenticdaddy', 'python', 'coding-style.md'), 'utf8'), PY);
});

// Catches: a broken record read as "nothing installed", after which every file looks like the person's own.
test('a record that cannot be read stops install and uninstall', () => {
  const t = setup();
  t.rules('install', 'typescript');
  write(join(t.base, 'installed.json'), '{ not json');
  const before = tree(t.home);
  for (const args of [['install', 'python'], ['uninstall', '--all']]) {
    const r = t.rules(...args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /installed\.json/);
  }
  assert.deepEqual(tree(t.home), before);
});

// The record is read from disk, and in a project it comes with the repo: its names are not trusted.
// Catches: a record that names a path, which would make uninstall delete a file outside the rules folder.
test('a record that names a path, or holds anything but hashes, stops install and uninstall', () => {
  const hash = sha('victim\n');
  const bad = [
    { packs: { typescript: { '../../../victim.md': hash } } },
    { packs: { typescript: { '../../../../victim.txt': hash } } },
    { packs: { typescript: { 'sub/victim.md': hash } } },
    { packs: { '../..': { 'victim.md': hash } } },
    { packs: { typescript: { 'notes.txt': hash } } },
    { packs: { typescript: { 'coding-style.md': 'not a hash' } } },
    { packs: { typescript: 'coding-style.md' } },
    { packs: ['typescript'] },
  ];
  for (const record of bad) {
    const t = setup();
    const victim = write(join(t.home, '.claude', 'victim.md'), 'victim\n');
    write(join(t.home, '.claude', 'rules', 'victim.md'), 'victim\n');
    write(join(t.base, 'installed.json'), JSON.stringify({ version: 1, ...record }));
    const before = tree(t.home);
    for (const args of [['uninstall', '--all', '--force'], ['install', 'typescript', '--force']]) {
      const r = t.rules(...args);
      assert.equal(r.status, 1, `${JSON.stringify(record)} ${args.join(' ')}`);
      assert.match(r.stderr, /installed\.json/);
    }
    assert.deepEqual(tree(t.home), before, JSON.stringify(record));
    assert.equal(readFileSync(victim, 'utf8'), 'victim\n');
  }
});

// The case the review reproduced: a record checked into a repo, naming a file at the repo root with its real hash.
test('uninstall --all --project does not delete a file a checked-in record points to outside the rules folder', () => {
  const t = setup();
  const repo = gitRepo();
  const victim = write(join(repo, 'victim.txt'), 'victim\n');
  write(join(repo, '.claude', 'rules', 'agenticdaddy', 'installed.json'), JSON.stringify({ version: 1, packs: { typescript: { '../../../../victim.txt': sha('victim\n') } } }));
  for (const force of [[], ['--force']]) {
    const r = ad(['rules', 'uninstall', '--all', '--project', ...force], { home: t.home, cwd: repo, extra: { AGENTICDADDY_RULES_DIR: t.packs } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /installed\.json/);
    assert.equal(readFileSync(victim, 'utf8'), 'victim\n');
  }
});

// Catches: a cloned repo whose .claude or rules folder is a link, sending the files somewhere else on the computer.
test('--project refuses a rules folder that links out of the repo', () => {
  for (const linked of ['.claude', join('.claude', 'rules')]) {
    const t = setup();
    const repo = gitRepo();
    const outside = tmp('ad-outside-');
    mkdirSync(join(repo, linked, '..'), { recursive: true });
    symlinkSync(outside, join(repo, linked));
    const run = (...args) => ad(['rules', ...args], { home: t.home, cwd: repo, extra: { AGENTICDADDY_RULES_DIR: t.packs } });
    for (const args of [['install', 'python', '--project'], ['uninstall', '--all', '--project']]) {
      const r = run(...args);
      assert.equal(r.status, 1, `${linked}: ${args.join(' ')}`);
      assert.match(r.stderr, /outside this project/, linked);
    }
    assert.deepEqual(tree(outside), [], linked);
    assert.equal(run('list').status, 0, 'list still prints');
  }

  // A link that stays inside the repo is the project's own business.
  const t = setup();
  const repo = gitRepo();
  mkdirSync(join(repo, 'config', 'claude'), { recursive: true });
  symlinkSync(join(repo, 'config', 'claude'), join(repo, '.claude'));
  const r = ad(['rules', 'install', 'python', '--project'], { home: t.home, cwd: repo, extra: { AGENTICDADDY_RULES_DIR: t.packs } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(join(repo, 'config', 'claude', 'rules', 'agenticdaddy', 'python', 'coding-style.md')), true);
});

// Catches: a pack shown as installed when none of its files is this command's, and a crash on a file where a folder belongs.
test('a pack whose files were all there already is not recorded, and a file in a pack folder\'s place is refused', () => {
  const t = setup();
  write(join(t.base, 'python', 'coding-style.md'), 'here before\n');
  assert.equal(t.rules('install', 'python').status, 0);
  assert.deepEqual(Object.keys(t.record().packs), ['common']);
  assert.match(t.rules('list').stdout, /^ {2}python .* not installed$/m);

  const blocked = setup();
  write(join(blocked.base, 'python'), 'a file, not a folder\n');
  const r = blocked.rules('install', 'python');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /python is a file, not a folder/);
  assert.equal(existsSync(join(blocked.base, 'common')), false, 'nothing was written');
});

// Catches: --project writing to the home folder, or to the folder the command ran in instead of the repo root.
test('install --project writes under the repo root, and uninstall --project restores it', () => {
  const t = setup();
  const repo = gitRepo();
  write(join(repo, 'src', 'deep', 'b.ts'), 'export const b = 2;\n');
  const files = () => tree(repo).filter((line) => !line.startsWith('.git/'));
  const before = files();
  const run = (...args) => ad(['rules', ...args], { home: t.home, cwd: join(repo, 'src', 'deep'), extra: { AGENTICDADDY_RULES_DIR: t.packs } });

  const r = run('install', 'python', '--project');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(repo, '.claude', 'rules', 'agenticdaddy', 'python', 'coding-style.md'), 'utf8'), PY);
  assert.equal(existsSync(join(t.home, '.claude', 'rules')), false);

  assert.equal(run('uninstall', '--all', '--project').status, 0);
  assert.deepEqual(files(), before);
});

// Catches: Claude Code reading user rules from one folder and the installer writing to another.
test('user rules go to CLAUDE_CONFIG_DIR when it is set', () => {
  const t = setup();
  const config = tmp('ad-config-');
  const r = ad(['rules', 'install', 'python'], { home: t.home, cwd: t.cwd, extra: { AGENTICDADDY_RULES_DIR: t.packs, CLAUDE_CONFIG_DIR: config } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(join(config, 'rules', 'agenticdaddy', 'python', 'coding-style.md')), true);
  assert.deepEqual(tree(t.home), []);
});

test('list shows every pack, what is installed where, and what each costs', () => {
  const t = setup();
  const fresh = t.rules('list');
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.deepEqual(fresh.stdout.split('\n').filter((line) => /^ {2}\S/.test(line)).map((line) => line.trim().split(/\s{2,}/)), [
    ['common', 'Every language', `~${Math.round(COMMON.length / 4)} tokens, always loaded`, 'not installed'],
    ['python', 'Python', `~${Math.round(PY.length / 4)} tokens, on matching files`, 'not installed'],
    ['typescript', 'TypeScript', `~${Math.round((STYLE.length + TESTS.length) / 4)} tokens, on matching files`, 'not installed'],
  ]);
  assert.deepEqual(tree(t.home), [], 'list writes nothing');

  t.rules('install', 'typescript');
  write(join(t.base, 'typescript', 'testing.md'), 'edited\n');
  write(join(t.packs, 'common', 'coding-style.md'), `${COMMON}- More.\n`);
  const out = t.rules('list').stdout;
  assert.match(out, /^ {2}common .* user: update available$/m);
  assert.match(out, /^ {2}python .* not installed$/m);
  assert.match(out, /^ {2}typescript .* user: 1 edited$/m);
  assert.equal(t.rules().stdout, out, 'no subcommand means list');
});

// Catches: suggesting a pack the project has no use for, or one that is already installed, and installing on a suggestion.
test('list suggests the packs a project shows and prints the command, and installs nothing', () => {
  const t = setup();
  const repo = gitRepo();
  rmSync(join(repo, 'src'), { recursive: true });
  write(join(repo, 'pyproject.toml'), '[project]\nname = "x"\n');
  write(join(repo, 'web', 'package.json'), JSON.stringify({ devDependencies: { typescript: '^5' } }));
  const run = (...args) => ad(['rules', ...args], { home: t.home, cwd: repo, extra: { AGENTICDADDY_RULES_DIR: t.packs } });

  assert.match(run('list').stdout, /^This project shows: python, typescript\nTo install them here: ad\.ts rules install --project python typescript$/m);
  assert.deepEqual(tree(t.home), []);

  run('install', 'python');
  assert.match(run('list').stdout, /^This project shows: typescript\n/m);
  run('install', 'typescript', '--project');
  assert.doesNotMatch(run('list').stdout, /This project shows/);
});

// Catches: two rule sets loading side by side with nobody told.
test('install and list say so when ECC\'s rules are in the same rules folder, and leave them alone', () => {
  const t = setup();
  const ecc = write(join(t.home, '.claude', 'rules', 'ecc', 'common', 'testing.md'), 'ecc\n');
  for (const args of [['list'], ['install', 'python']]) {
    const r = t.rules(...args);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /ECC's rules are also installed/, args.join(' '));
  }
  assert.equal(readFileSync(ecc, 'utf8'), 'ecc\n');
  assert.doesNotMatch(setup().rules('list').stdout, /ECC/);
});

// Catches: a pack installed without a pack its files say they extend, leaving links to rules that are not there.
test('install brings along every pack the named one extends, and uninstall will not take one a remaining pack extends', () => {
  const t = setup();
  write(join(t.packs, 'react', 'pack.json'), JSON.stringify({ summary: 'React', extends: ['typescript'] }));
  write(join(t.packs, 'react', 'coding-style.md'), STYLE);
  write(join(t.packs, 'next', 'pack.json'), JSON.stringify({ summary: 'Next', extends: ['react'] }));
  write(join(t.packs, 'next', 'coding-style.md'), STYLE);

  const r = t.rules('install', 'next');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(Object.keys(t.record().packs).sort(), ['common', 'next', 'react', 'typescript']);
  assert.match(r.stdout, /typescript\s+2 added/);

  const before = tree(t.home);
  const refused = t.rules('uninstall', 'typescript');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /typescript stays.*react/);
  assert.deepEqual(tree(t.home), before);

  assert.equal(t.rules('uninstall', 'next').status, 0);
  assert.deepEqual(Object.keys(t.record().packs).sort(), ['common', 'react', 'typescript'], 'what it extends stays, as common does');
  assert.equal(t.rules('uninstall', 'react', 'typescript').status, 0);
});

// Catches: a framework pack going to the user rules with nobody told that it then loads in other projects too.
test('a pack marked for one project says so when it is installed for the user, and not with --project', () => {
  const t = setup();
  write(join(t.packs, 'python', 'pack.json'), JSON.stringify({ summary: 'Python', scope: 'project' }));
  assert.match(t.rules('install', 'python', 'typescript').stdout, /^Note: python is written for one framework\./m);
  const repo = gitRepo();
  const here = ad(['rules', 'install', 'python', '--project'], { home: t.home, cwd: repo, extra: { AGENTICDADDY_RULES_DIR: t.packs } });
  assert.equal(here.status, 0, here.stderr);
  assert.doesNotMatch(here.stdout, /Note:/);
});

// Catches: uninstall --all with nothing installed read as a failure, or printing an empty table.
test('uninstall --all with nothing installed says so, exits 0 and writes nothing', () => {
  const t = setup();
  const r = t.rules('uninstall', '--all');
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, `No packs are installed in ${t.base}.\n`, '']);
  assert.deepEqual(tree(t.home), []);
});

// Catches: uninstall that stops or calls a pack kept when the person already deleted one of its files.
test('a file the person deleted is counted as already gone, and the pack is still uninstalled', () => {
  const t = setup();
  t.rules('install', 'typescript');
  rmSync(join(t.base, 'typescript', 'testing.md'));
  const r = t.rules('uninstall', 'typescript');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^ {2}typescript\s+1 removed, 1 already gone$/m);
  assert.equal(existsSync(join(t.base, 'typescript')), false);
  assert.equal(t.record().packs.typescript, undefined);
});

// Catches: a write into a folder path that is a file, or a stack trace instead of the reason.
test('a file where rules/agenticdaddy should be is refused, and nothing is written', () => {
  const t = setup();
  write(t.base, 'a file of the person\'s own\n');
  const before = tree(t.home);
  const r = t.rules('install', 'typescript');
  assert.deepEqual([r.status, r.stdout, r.stderr], [1, '', `${t.base} is a file, not a folder. Nothing was changed.\n`]);
  assert.deepEqual(tree(t.home), before);
});

// Catches: list failing as a whole, or hiding a pack, when the record cannot be read. A record
// that cannot be read cannot say a pack is not installed either.
test('list says the record is unreadable in place of each state, and still lists every pack', () => {
  const t = setup();
  t.rules('install', 'typescript');
  write(join(t.base, 'installed.json'), '{ not json');
  const r = t.rules('list');
  assert.equal(r.status, 0, r.stderr);
  for (const pack of ['common', 'python', 'typescript']) {
    assert.match(r.stdout, new RegExp(`^ {2}${pack} .* user: record unreadable$`, 'm'));
  }
});

// Catches: a pack with files for every file and files for some counted as only one of the two.
test('list prices a pack with an always-loaded file and a scoped one as both', () => {
  const t = setup();
  const always = '# Always\n- One.\n';
  write(join(t.packs, 'python', 'always.md'), always);
  const line = t.rules('list').stdout.split('\n').find((text) => text.startsWith('  python '));
  assert.ok(line.includes(`~${Math.round(always.length / 4)} tokens always, ~${Math.round(PY.length / 4)} on matching files`), line);
});

test('a wrong call exits 2 with the usage', () => {
  const t = setup();
  for (const args of [['install'], ['install', '--all'], ['install', 'python', '--all'], ['uninstall'], ['uninstall', '--all', 'python'], ['frobnicate'], ['list', 'python']]) {
    const r = t.rules(...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /Usage: ad\.ts rules/);
  }
  assert.deepEqual(tree(t.home), [], 'a wrong call writes nothing');
});
