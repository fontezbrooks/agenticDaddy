// The static skill test (plugin spec 13), run over every skill the plugin ships. Phase 2 plan T8.
// It reads the files the way Claude Code and the load rule do: front matter, one description line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { basename, delimiter, dirname, join } from 'node:path';
import { chmodSync, cpSync, readFileSync, readdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { PLUGIN, ad, dispatch, env, fixture, git, gitRepo, snapshot, tmp, write, SESSION } from './helpers.mjs';

const SKILLS = join(PLUGIN, 'skills');
const MAX_BYTES = 8 * 1024;
const MAX_DESCRIPTION = 160;
const names = existsSync(SKILLS) ? readdirSync(SKILLS).filter((name) => existsSync(join(SKILLS, name, 'SKILL.md'))).sort() : [];

// The front matter as { key: value }, read line by line. A value that runs onto a second line is not seen, as in load.
function frontMatter(name) {
  const lines = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8').split('\n');
  assert.equal(lines[0], '---', `${name}: no front matter`);
  const end = lines.indexOf('---', 1);
  assert.ok(end > 0, `${name}: front matter is not closed`);
  return Object.fromEntries(lines.slice(1, end).map((line) => {
    const colon = line.indexOf(':');
    assert.ok(colon > 0 && !/^\s/.test(line), `${name}: front matter line is not "key: value": ${line}`);
    return [line.slice(0, colon), line.slice(colon + 1).trim()];
  }));
}

test('the plugin ships at least one skill', () => {
  assert.ok(names.length > 0);
});

// Catches: a SKILL.md that grows past the size where compaction cuts its rules off.
test('every SKILL.md is under 8 KB', () => {
  for (const name of names) {
    const bytes = statSync(join(SKILLS, name, 'SKILL.md')).size;
    assert.ok(bytes < MAX_BYTES, `${name}: ${bytes} bytes`);
  }
});

// brainstorm is typed many times in one session, and its text is loaded each time (phase 3 plan, T6).
// Catches: the brainstorm text growing until ten uses in a session cost more context than the conversation.
test('brainstorm\'s SKILL.md is under 3 KB', () => {
  assert.ok(statSync(join(SKILLS, 'brainstorm', 'SKILL.md')).size < 3 * 1024);
});

// Catches: a description that spans two lines, which load would print as an empty verb line.
test('every description is one line of at most 160 characters starting with Use when', () => {
  for (const name of names) {
    const front = frontMatter(name);
    assert.equal(front.name, name, 'the name is the folder name');
    assert.match(front.description, /^Use when \S/, name);
    assert.ok(front.description.length <= MAX_DESCRIPTION, `${name}: ${front.description.length} characters`);
  }
});

test('load at startup prints one /ad: line per skill folder, each with its whole description', () => {
  const r = dispatch('SessionStart', { ...fixture('SessionStart/startup.json'), session_id: SESSION, cwd: gitRepo() }, tmp());
  assert.equal(r.status, 0, r.stderr);
  const printed = r.stdout.split('\n').filter((line) => line.startsWith('- /ad:'));
  assert.deepEqual(printed, names.map((name) => `- /ad:${name}: ${frontMatter(name).description}`));
  assert.ok(printed.length > 0);
});

// A skill line of the form !`command` is run by Claude Code when the skill loads, and its output replaces the line.
// Spike S3 (phase 2): a command that holds a shell variable is refused, and a non-zero exit replaces the whole skill with an error.
// Each row: the skill, the command it opens with, and what that command prints in a clean worktree with no session state.
const INJECTED = [
  ['git', 'ad.ts changed', 'Changed: none\n'],
  ['implement', 'ad.ts plan status', 'Plan: none\n'],
  ['panel', 'ad.ts plan status', 'Plan: none\n'],
  ['save', 'ad.ts changed', 'Changed: none\n'],
  ['task', 'ad.ts plan status', 'Plan: none\n'],
  ['troubleshoot', 'ad.ts note --list --tried', 'Tried: none\n'],
  ['verify', 'ad.ts plan status', 'Plan: none\n'],
];

// Catches: a skill that opens with an error instead of its plan or its log, and ad.ts losing its executable bit.
test('every command a skill injects holds no variable and exits 0 in a clean worktree', () => {
  const injected = names.flatMap((name) => [...readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8').matchAll(/^!`(.+)`$/gm)].map((m) => [name, m[1]]));
  assert.deepEqual(injected, INJECTED.map(([name, command]) => [name, command]), 'the skills that open with a command, and the command each opens with');
  for (const [name, command, printed] of INJECTED) {
    assert.equal(command.includes('$'), false, `${name}: ${command}`);
    // Claude Code puts the plugin's bin folder on the path.
    const path = `${join(PLUGIN, 'bin')}:${process.env.PATH}`;
    const r = spawnSync('sh', ['-c', command], { cwd: gitRepo(), env: { ...env(tmp()), PATH: path }, encoding: 'utf8' });
    assert.deepEqual([name, r.status, r.stdout], [name, 0, printed], r.stderr);
  }
});

// --- phase 4, T11 and T12: save and load ---

const front = (name) => frontMatter(name);

// Catches: the model starting /ad:save by itself, or a skill that only reads being able to edit.
test('save is typed only, and save and load can\'t edit', () => {
  assert.equal(front('save')['disable-model-invocation'], 'true');
  assert.equal(front('load')['disable-model-invocation'], undefined, 'the model may start load');
  for (const name of ['save', 'load']) assert.equal(front(name)['disallowed-tools'], 'Edit, Write, MultiEdit, NotebookEdit', name);
  assert.equal(front('save')['allowed-tools'], 'Bash(ad.ts:*)');
  assert.equal(front('load')['allowed-tools'], 'Bash(ad.ts:*), Read');
});

// A phase 1 test checks that an unattended session's start text never says "ask". That text holds every description.
test('no description holds the word ask', () => {
  for (const name of names) assert.equal(/\bask\b/i.test(front(name).description), false, name);
});

// Catches: a skill naming a command or an option the CLI does not have.
test('every ad.ts command the save, load and learn skills name is one the CLI has', () => {
  const help = spawnSync(process.execPath, [join(PLUGIN, 'bin', 'ad.ts'), 'help'], { env: env(tmp()), encoding: 'utf8' }).stdout;
  for (const name of ['save', 'load', 'learn']) {
    const text = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
    const commands = [...text.matchAll(/ad\.ts ([a-z]+)/g)].map((m) => m[1]);
    assert.ok(commands.length > 0, name);
    for (const command of commands) assert.match(help, new RegExp(`^  ${command}\\s`, 'm'), `${name}: ad.ts ${command}`);
  }
});

// Catches: a stop line that still says the command is not there yet.
test('no skill says a command arrives in a later version', () => {
  for (const name of names) assert.equal(/later version/.test(readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8')), false, name);
});

// Catches: /ad:learn writing a skill file by hand, past the checks, or running a command when it loads.
test('learn can\'t edit, may run only ad.ts, injects no command, and the model may start it', () => {
  const f = front('learn');
  assert.equal(f['disallowed-tools'], 'Edit, Write, MultiEdit, NotebookEdit');
  assert.equal(f['allowed-tools'], 'Bash(ad.ts:*)');
  assert.equal(f['disable-model-invocation'], undefined);
  const text = readFileSync(join(SKILLS, 'learn', 'SKILL.md'), 'utf8');
  assert.equal(/!`|```!/.test(text), false);
  for (const part of ['ad.ts learn overlap', 'ad.ts learn save', 'ad.ts learn list', 'ad.ts learn disable', 'ad.ts learn enable', 'nothing worth keeping', '$ARGUMENTS']) assert.ok(text.includes(part), part);
});

// Catches: a skill text that still saves first and tells afterwards, or that leaves the choice of place or the warning out.
// Catches: a typed /ad:learn that still waits for a yes, and a file in the repo nobody asked for.
test('learn saves without asking, and leaves the repo\'s folder and enabling to the person', () => {
  const text = readFileSync(join(SKILLS, 'learn', 'SKILL.md'), 'utf8');
  assert.match(text, /Save it\. Do not ask first/);
  assert.match(text, /Never enable a skill by yourself/);
  assert.match(text, /can be committed and pushed, and then others see it/);
  assert.equal(/draft|review/i.test(text), false);
  for (const trigger of ['Debugging', 'Research', 'A correction']) assert.ok(text.includes(`**${trigger}:**`), trigger);
});

// --- phase 6: the panel, and what one skill says about another ---

const everyText = names.flatMap((name) => readdirSync(join(SKILLS, name)).map((file) => [`${name}/${file}`, readFileSync(join(SKILLS, name, file), 'utf8')]));

// Catches: a panel that can edit the document it reviews, or that starts a reviewer per lens, each a paid call.
test('panel can\'t edit or start a subagent, and the model may start it', () => {
  const f = front('panel');
  const off = f['disallowed-tools'].split(', ');
  for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Agent']) assert.ok(off.includes(tool), tool);
  assert.equal(f['allowed-tools'], 'Bash(ad.ts:*), Bash(grep:*), Read, Grep, Glob');
  assert.equal(f['disable-model-invocation'], undefined);
});

// Catches: a lens of plugin spec 7 that is gone, or one with no question to put or no person credited for it.
test('each roster holds the lenses of the spec, each with its credit and its question', () => {
  const text = readFileSync(join(SKILLS, 'panel', 'rosters.md'), 'utf8');
  const rosters = Object.fromEntries(text.split(/^## /m).slice(1).map((section) => [
    section.split('\n')[0],
    [...section.matchAll(/^\| (\w[\w ]*) \((\w+)'s? question\) \| ([^|]+\?) \| ([^|]+) \|$/gm)].map((m) => m[1]),
  ]));
  assert.deepEqual(rosters, {
    spec: ['Requirements', 'Examples', 'Testing', 'Architecture', 'Failure', 'Simplicity'],
    business: ['Disruption', 'Competition', 'Customer', 'Risk', 'Systems', 'Plain message'],
  });
});

// Catches: the rosters moving or being renamed while the skill still sends the model to the old path.
test('every plugin file a skill points at exists', () => {
  const pointed = everyText.flatMap(([file, text]) => [...text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+\w)/g)].map((m) => [file, m[1]]));
  assert.ok(pointed.some(([file, path]) => file === 'panel/SKILL.md' && path === 'skills/panel/rosters.md'));
  for (const [file, path] of pointed) assert.ok(existsSync(join(PLUGIN, path)), `${file}: ${path}`);
});

// Catches: a next step that names a command the plugin does not have.
test('every /ad: command a skill names is a skill the plugin ships', () => {
  for (const [file, text] of everyText) for (const [, verb] of text.matchAll(/\/ad:([a-z]+)/g)) assert.ok(names.includes(verb), `${file}: /ad:${verb}`);
});

// The page the owner reads first. Catches: a new verb nobody hears of, and one that is gone and still named.
test('the README names every skill the plugin ships, and no other', () => {
  const named = new Set([...readFileSync(join(PLUGIN, '..', 'README.md'), 'utf8').matchAll(/\/ad:([a-z]+)/g)].map((m) => m[1]));
  assert.deepEqual([...named].sort(), names);
});

// Catches: large work going from its design doc to a plan with the review never offered (plugin spec 6.2).
test('design names the panel and the plan as next steps', () => {
  const stop = readFileSync(join(SKILLS, 'design', 'SKILL.md'), 'utf8').split('## Stop')[1];
  for (const next of ['/ad:panel', '/ad:plan']) assert.ok(stop.includes(next), next);
});

// --- the repo index: the skill's own command, run against real repositories ---

const LIMIT = 6144;
const skillText = (path) => {
  const file = join(SKILLS, path);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
};
const fenced = (text, language) => text.match(new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\`$`, 'm'))?.[1] ?? '';
// Claude Code puts the plugin's folder in place of its variable when it loads the text.
const lookLine = (plugin) => fenced(skillText('index/SKILL.md'), 'sh').replaceAll('${CLAUDE_PLUGIN_ROOT}', plugin);
const LOOK = lookLine(PLUGIN);
const SHELLS = ['sh', 'bash', 'zsh', 'dash'].filter((shell) => spawnSync(shell, ['-c', 'true']).status === 0);
const TEMPLATE = fenced(skillText('index/SKILL.md'), 'markdown');

// Claude Code puts the plugin's bin folder on the PATH of the model's shell. The node that runs this test runs ad.ts,
// and no other ad.ts on this machine is found: the person's installed copy is on the PATH of a session.
const pathWith = (plugin) => [join(plugin, 'bin'), dirname(process.execPath), ...(process.env.PATH ?? '').split(delimiter).filter((dir) => dir && !existsSync(join(dir, 'ad.ts')))].join(delimiter);

// What the look prints: the path of the index, its state, and the lines under the state.
function look(cwd, home, shell = 'sh', args = ['-c', LOOK], plugin = PLUGIN) {
  const r = spawnSync(shell, args, { cwd, env: env(home, { PATH: pathWith(plugin) }), encoding: 'utf8' });
  const lines = r.stdout.trimEnd().split('\n');
  const value = (label) => lines.find((line) => line.startsWith(`${label}: `))?.slice(label.length + 2) ?? null;
  return { status: r.status, stderr: r.stderr, path: value('Index'), state: value('State'), rest: lines.slice(lines.findIndex((line) => line.startsWith('State: ')) + 1) };
}

// A repo with a manifest, and an index of it made from its last commit and read from `sources`.
function indexed({ sources = ['package.json'], note = 'A small tool.', commit } = {}) {
  const [cwd, home] = [gitRepo(), tmp()];
  write(join(cwd, 'package.json'), '{}\n');
  write(join(cwd, '.gitignore'), '.env\n');
  write(join(cwd, '.env'), 'NAME=value\n');
  commitAll(cwd);
  const { path } = look(cwd, home);
  const text = `# tool: index\nCommit: ${commit ?? git(cwd, 'rev-parse', 'HEAD').trim()}\n\n${note}\n\n## Read from\n${sources.map((source) => `- ${source}\n`).join('')}`;
  write(path, text);
  return { cwd, home, path, text };
}

function commitAll(cwd) {
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-qm', 'more');
}

// In a paid run the model typed a shorter version of the block that stood here, and lost three of its checks.
// Catches: a block to shorten, and a call that needs a path with no space in it, or the plugin's folder as the
// working folder.
test('index: the look is one line, and it runs from an installed copy, in each shell a person may have', () => {
  assert.equal(LOOK.trimEnd().split('\n').length, 1, LOOK);
  const { cwd, home, path } = indexed();
  const installed = join(tmp(), 'plug ins', 'ad', '0.9.0');
  cpSync(PLUGIN, installed, { recursive: true, filter: (from) => !from.startsWith(join(PLUGIN, 'tests')) });
  const script = join(installed, 'bin', 'ad.ts');
  for (const shell of SHELLS) {
    const seen = look(join(cwd, 'src'), home, shell, ['-c', lookLine(installed)], installed);
    assert.deepEqual(seen, { status: 0, stderr: '', path, state: 'fresh', rest: [] }, shell);
  }
  rmSync(script);
  assert.equal(look(cwd, home, 'sh', ['-c', lookLine(installed)], installed).state, null, 'the copy ran, and not the one here');
});

// Catches: an index an agent commits by accident, because the look or its path is inside the repo.
test('index: with none made yet the look says so, names a file outside the repo and changes nothing', () => {
  const [cwd, home] = [gitRepo(), tmp()];
  const before = snapshot(cwd);
  const seen = look(cwd, home);
  assert.deepEqual([seen.status, seen.stderr, seen.state], [0, '', 'none']);
  assert.ok(seen.path.startsWith(join(home, '.claude', 'agenticdaddy', 'index', '')), seen.path);
  assert.deepEqual(snapshot(cwd), before);
  assert.deepEqual(snapshot(home), {});
});

// Catches: the form the skill shows and the command that reads it drifting apart, so that no new index is ever fresh.
test('index: one written in the form the skill shows is fresh', () => {
  const { cwd, home, path } = indexed();
  write(path, TEMPLATE.replace(/^Commit: .*$/m, `Commit: ${git(cwd, 'rev-parse', 'HEAD').trim()}`).replace(/(^## Read from\n)[\s\S]*/m, '$1- package.json\n'));
  assert.equal(look(cwd, home).state, 'fresh');
});

// Catches: an index that goes stale with every commit, and a new file the reader is not told of.
test('index: a change in a file it was not read from leaves it fresh, and files added or removed are listed', () => {
  const { cwd, home } = indexed();
  write(join(cwd, 'src', 'a.ts'), 'export const a = 2;\n');
  assert.deepEqual(look(cwd, home).rest, []);
  write(join(cwd, 'src', 'b c.ts'), 'export const b = 1;\n');
  git(cwd, 'rm', '-qf', 'src/a.ts');
  commitAll(cwd);
  const seen = look(cwd, home);
  assert.equal(seen.state, 'fresh');
  assert.deepEqual(seen.rest.slice(1), ['D\tsrc/a.ts', 'A\tsrc/b c.ts']);
});

// Catches: an agent that runs last month's test command because the manifest changed and the index did not say.
test('index: a change in a file it was read from makes it stale and names the file: not committed, committed, deleted', () => {
  for (const change of [
    (cwd) => write(join(cwd, 'package.json'), '{ "name": "x" }\n'),
    (cwd) => { write(join(cwd, 'package.json'), '{ "name": "x" }\n'); commitAll(cwd); },
    (cwd) => { git(cwd, 'rm', '-q', 'package.json'); commitAll(cwd); },
  ]) {
    const { cwd, home } = indexed();
    change(cwd);
    const seen = look(cwd, home);
    assert.match(seen.state, /^stale\b/);
    assert.deepEqual(seen.rest, ['package.json']);
  }
});

// Catches: an index kept after a rebase, a half-written one with no commit, and one that names a branch: that moves
// with every commit, so the index would be fresh for ever.
test('index: a commit this repository does not have, none at all, or a name in its place makes it stale', () => {
  for (const commit of ['0123456789012345678901234567890123456789', '', 'HEAD', 'main']) {
    const { cwd, home } = indexed({ commit });
    assert.match(look(cwd, home).state, /^stale\b/, commit);
  }
});

// Catches: a map that still reads as fresh after the repository was laid out anew.
test('index: 30 files added since leave it fresh, 31 make it stale', () => {
  const { cwd, home } = indexed();
  for (let i = 1; i <= 30; i++) write(join(cwd, 'lib', `${i}.ts`), '');
  commitAll(cwd);
  assert.equal(look(cwd, home).state, 'fresh');
  write(join(cwd, 'lib', '31.ts'), '');
  commitAll(cwd);
  assert.match(look(cwd, home).state, /^stale\b/);
});

// Catches: an index that grows until reading it costs what it was made to avoid.
test('index: one of 6,144 bytes is fresh, one byte more is not usable', () => {
  const { cwd, home, path, text } = indexed();
  const sized = (bytes) => write(path, text.replace('A small tool.', 'x'.repeat(bytes - text.length + 'A small tool.'.length)));
  sized(LIMIT);
  assert.equal(statSync(path).size, LIMIT);
  assert.equal(look(cwd, home).state, 'fresh');
  sized(LIMIT + 1);
  assert.match(look(cwd, home).state, /^not usable\b/);
});

// A shell pipe has no limit; a child process's output does. Found by the Codex review of PR 50.
// Catches: a large repository whose list of files git can't hand over whole, so that a good map reads as not usable.
test('index: a repository whose list of files passes 2 MiB is read whole', () => {
  const { cwd, home, path, text } = indexed();
  const deep = join(cwd, ...Array.from({ length: 4 }, (_, i) => `${i}`.repeat(200)));
  for (let i = 0; i < 3000; i++) write(join(deep, `${String(i).padStart(4, '0')}-${'f'.repeat(90)}`), '');
  commitAll(cwd);
  const bytes = Number(spawnSync('sh', ['-c', 'git ls-tree -r --name-only HEAD | wc -c'], { cwd, encoding: 'utf8' }).stdout);
  assert.ok(bytes > 2 * 1024 * 1024, `${bytes} bytes`);
  write(path, text.replace(/^Commit: .*$/m, `Commit: ${git(cwd, 'rev-parse', 'HEAD').trim()}`));
  assert.equal(look(cwd, home).state, 'fresh');
});

// Catches: an index read from a file git ignores, such as .env, or one that does not say what it was read from.
test('index: one read from a file that is not in its commit, or from nothing, is not usable', () => {
  const { cwd, home } = indexed({ sources: ['package.json', '.env'] });
  const seen = look(cwd, home);
  assert.match(seen.state, /^not usable\b/);
  assert.deepEqual(seen.rest, ['.env']);
  const empty = indexed({ sources: [] });
  assert.match(look(empty.cwd, empty.home).state, /^not usable\b/);
});

// Catches: a key copied out of a command or a config file, and a check so eager that a plain name stops the index.
test('index: one that holds the shape of a key is not usable, and names that only look like one are fine', () => {
  const long = 'a1B2'.repeat(6);
  for (const key of [`sk-${long}`, `ghp_${long}`, `npm_${long}`, 'AKIA' + 'ABCD1234'.repeat(2), 'postgres://me:hunter22@db/x', '-----BEGIN ' + 'PRIVATE KEY-----']) {
    const { cwd, home } = indexed({ note: `run: \`TOKEN=${key} make\`` });
    assert.match(look(cwd, home).state, /^not usable\b/, key);
  }
  const { cwd, home } = indexed({ note: 'run: `task-runner-for-the-whole-project` with npm_config_cache_directory_name and https://localhost:3000/a@b' });
  assert.equal(look(cwd, home).state, 'fresh');
});

// Catches: each new worktree making its own index, and one project reading the map of another with the same folder name.
test('index: the worktrees of one clone and its subfolders share it, and another repo of the same name does not', () => {
  const { cwd, home, path } = indexed();
  const worktree = join(tmp(), 'elsewhere');
  git(cwd, 'worktree', 'add', '-q', '-b', 'feature', worktree);
  for (const dir of [worktree, join(cwd, 'src')]) assert.deepEqual([look(dir, home).path, look(dir, home).state], [path, 'fresh'], dir);
  const namesake = gitRepo(join(tmp(), basename(cwd)));
  assert.notEqual(look(namesake, home).path, path);
  assert.equal(look(namesake, home).state, 'none');
});

// Catches: an error in place of an answer where there is nothing to index.
test('index: outside a git repository, and in one with no commit, the look says there is none to make', () => {
  const empty = tmp();
  git(empty, 'init', '-q', '.');
  for (const cwd of [tmp(), empty]) {
    const seen = look(cwd, tmp());
    assert.deepEqual([seen.status, seen.stderr, seen.path], [0, '', null]);
    assert.match(seen.state, /^no index here\b/);
  }
});

// Catches: a line that only one shell reads. `sh` is bash on a Mac and dash on many Linux systems.
test('index: every shell on this machine that can stand in for sh prints the same', () => {
  const { cwd, home } = indexed();
  write(join(cwd, 'src', 'b.ts'), '');
  commitAll(cwd);
  const want = look(cwd, home);
  assert.deepEqual(want.rest.slice(1), ['A\tsrc/b.ts']);
  for (const shell of SHELLS) assert.deepEqual(look(cwd, home, shell), want, shell);
});

// A tool a skill switches off stays off for the rest of the turn, and an unattended job is one turn.
// Catches: a job that can't edit a file any more because it read the index first.
test('index: the skill switches no tool off, and the model may start it', () => {
  assert.equal(front('index')['disallowed-tools'], undefined);
  assert.equal(front('index')['disable-model-invocation'], undefined);
});

// --- the repo index: ad.ts index save ---

// A map in the form the skill shows, made from the last commit of `cwd` and read from package.json.
const mapOf = (cwd, note = 'A small tool.') => TEMPLATE
  .replace(/^# .*$/m, '# tool: index')
  .replace(/^Commit: .*$/m, `Commit: ${git(cwd, 'rev-parse', 'HEAD').trim()}`)
  .replace(/^<One to three sentences[^\n]*$/m, note)
  .replace(/(^## Read from\n)[\s\S]*/m, '$1- package.json\n');
const save = (cwd, home, map) => ad(['index', 'save'], { cwd, home, input: map });
const repoWithManifest = () => {
  const cwd = gitRepo();
  write(join(cwd, 'package.json'), '{}\n');
  commitAll(cwd);
  return cwd;
};

// Catches: a model that needs a permission question to keep the map, and a script left behind that nothing runs.
test('index: the skill looks with ad.ts index, saves with ad.ts index save, and may run both without a question', () => {
  assert.equal(LOOK.trim(), 'ad.ts index');
  assert.match(skillText('index/SKILL.md'), /`ad\.ts index save`/);
  assert.ok(front('index')['allowed-tools'].split(', ').includes('Bash(ad.ts index:*)'), front('index')['allowed-tools']);
  assert.equal(existsSync(join(SKILLS, 'index', 'look.sh')), false);
});

// Catches: a save that writes into the repository, changes the map, or does not show the look after it.
test('index save: a map in the skill\'s form is written outside the repo, as it came, and the look follows', () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  const map = mapOf(cwd);
  const before = snapshot(cwd);
  const r = save(cwd, home, map);
  assert.deepEqual([r.status, r.stderr], [0, '']);
  const seen = look(cwd, home);
  assert.equal(r.stdout, `Index: ${seen.path}\nState: fresh\n`);
  assert.equal(readFileSync(seen.path, 'utf8'), map);
  assert.deepEqual(snapshot(cwd), before);
});

// Catches: a save that lets a map grow past what the look accepts, or one that refuses the largest it accepts.
test('index save: 6,144 bytes are saved, one byte more is refused and nothing is written', () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  const sized = (bytes) => mapOf(cwd, 'x'.repeat(bytes - Buffer.byteLength(mapOf(cwd, ''))));
  const tooLarge = save(cwd, home, sized(LIMIT + 1));
  assert.equal(tooLarge.status, 1);
  assert.match(tooLarge.stderr, /6145 bytes, and the limit is 6144/);
  assert.equal(tooLarge.stdout, '');
  assert.deepEqual(snapshot(home), {});
  assert.equal(save(cwd, home, sized(LIMIT)).status, 0);
  assert.equal(statSync(look(cwd, home).path).size, LIMIT);
  assert.equal(look(cwd, home).state, 'fresh');
});

// Catches: a key copied into the map from a command or a config file and kept on disk, where the look used to
// refuse the whole map.
test('index save: what has the shape of a key is masked, and the map is saved and fresh', () => {
  const long = 'a1B2'.repeat(6);
  for (const key of [`sk-${long}`, `ghp_${long}`, `npm_${long}`, 'AKIA' + 'ABCD1234'.repeat(2), '-----BEGIN ' + 'PRIVATE KEY-----']) {
    const [cwd, home] = [repoWithManifest(), tmp()];
    const r = save(cwd, home, mapOf(cwd, `run: \`TOKEN=${key} make\``));
    assert.deepEqual([r.status, r.stderr], [0, ''], key);
    const seen = look(cwd, home);
    assert.equal(seen.state, 'fresh', key);
    const kept = readFileSync(seen.path, 'utf8');
    assert.equal(kept.includes(key), false, key);
    assert.match(kept, /\[masked\]/, key);
  }
});

// Catches: a key that mask leaves in a shape the look refuses, written to disk all the same.
test('index save: a password in an address is refused, and nothing is written', () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  const r = save(cwd, home, mapOf(cwd, 'db: postgres://me:hunter22@db/x'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /shape of a key or a password/);
  assert.deepEqual(snapshot(home), {});
});

// Catches: a map saved where there is no repository to name it after, or none that a look could ever call fresh.
test('index save: outside a git repository, and in one with no commit, nothing is saved', () => {
  const empty = tmp();
  git(empty, 'init', '-q', '.');
  for (const cwd of [tmp(), empty]) {
    const home = tmp();
    const r = save(cwd, home, mapOf(repoWithManifest()));
    assert.equal(r.status, 1, cwd);
    assert.match(r.stderr, /no git repository, or it has no commit yet/, cwd);
    assert.deepEqual(snapshot(home), {}, cwd);
  }
});

// Catches: a map the look can't read (no commit line, or a section after "Read from" whose lines it would count as
// sources), an empty one, and a wrong call taken for a save.
test('index save: a map not in the skill\'s form, or none at all, is refused; a wrong call exits 2', () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  const map = mapOf(cwd);
  for (const wrong of ['', map.replace(/^Commit: .*\n/m, ''), map.replace(/^# .*$/m, '# tool'), map.replace('## Commands', '## How to run'), `${map}\n## Notes\n- more\n`, `${map}Commit: HEAD\n`]) {
    const r = save(cwd, home, wrong);
    assert.equal(r.status, 1, wrong);
    assert.match(r.stderr, /^Not saved: /, wrong);
  }
  assert.deepEqual(snapshot(home), {});
  for (const args of [['index', 'x'], ['index', 'save', 'x']]) {
    const r = ad(args, { cwd, home });
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /^Usage: ad\.ts index/, args.join(' '));
  }
});

// --- the five questions before a build ---

const QUESTIONS = 'skills/task/before-you-build.md';
const questions = () => [...skillText('task/before-you-build.md').matchAll(/^(\d)\. \*\*([^*]+\?)\*\* From: \S/gm)].map(([, n, text]) => ({ n, text }));

// Catches: a question lost or a sixth one added, one that does not say where its answer comes from, and one
// that leaves an agent with nobody to turn to without a thing to do.
test('five questions: each says where its answer comes from and has a safe option', () => {
  assert.deepEqual(questions().map(({ n }) => n), ['1', '2', '3', '4', '5']);
  assert.equal(new Set(questions().map(({ text }) => text)).size, 5);
  const options = [...skillText('task/before-you-build.md').matchAll(/^ *\| (\d) \| [^|]{20,} \|$/gm)].map((m) => m[1]);
  assert.deepEqual(options, ['1', '2', '3', '4', '5']);
});

// Catches: the invented number this was taken over without: a gate at 0.90, a weight of 25%, a grade.
test('five questions: no score, share or grade in them or in the verbs that carry them', () => {
  for (const file of ['task/before-you-build.md', 'task/SKILL.md', 'plan/SKILL.md']) {
    const text = skillText(file);
    assert.ok(text.length > 0, file);
    assert.equal(text.match(/\d\s?%|\bpercent|\b[01]\.\d|\bscor(?:e|ing)|\bgrade|\bpoints\b|\d ?\/ ?(?:5|10|100)\b/i)?.[0], undefined, file);
  }
});

// Catches: a verb that stops sending the model to the questions, or sends it there after the job has its size.
test('five questions: task and plan both read them, and before they size the work', () => {
  for (const name of ['task', 'plan']) {
    const text = skillText(`${name}/SKILL.md`);
    const [reads, sizes] = [text.indexOf(`\${CLAUDE_PLUGIN_ROOT}/${QUESTIONS}`), text.search(/^\d+\. \*\*Size the (?:job|work)/m)];
    assert.ok(reads > 0 && sizes > 0 && reads < sizes, `${name}: read at ${reads}, sized at ${sizes}`);
  }
});

// --- the brief: an assignment for another agent, and the check of its report ---

const PARTS = ['What was asked', 'Context', 'To do', 'Requirements', 'Harness', 'Limits', 'Report'];
const briefForm = () => skillText('brief/template.md');
// The skill's own command that shows a brief's parts and its empty places, run on a brief with this text.
function shown(text) {
  const file = write(join(tmp(), 'my briefs', 'b.md'), text);
  const r = spawnSync('sh', ['-c', fenced(skillText('brief/SKILL.md'), 'sh').replace('<brief>', file)], { encoding: 'utf8' });
  assert.equal(r.stderr, '');
  const lines = r.stdout.split('\n').filter(Boolean).map((line) => line.replace(/^\d+:/, ''));
  return { parts: lines.filter((line) => line.startsWith('## ')).map((line) => line.slice(3)), empty: lines.filter((line) => !line.startsWith('## ')) };
}

// Catches: a part lost from the form, so that every brief after it leaves the agent without its limits or its report.
test('brief: the form holds the seven parts, and none of them is bare', () => {
  const sections = briefForm().split(/^## /m).slice(1).map((section) => [section.split('\n')[0], section.split('\n').slice(1).join('').trim()]);
  assert.deepEqual(sections.map(([name]) => name), PARTS);
  for (const [name, text] of sections) assert.match(text, /<[^<>]+>/, `${name}: nothing to fill in`);
});

// Catches: a brief sent off with a place nobody filled in, or with a part left out, and a look that does not show it.
test('brief: the look shows each place that was not filled in, and the parts that are there', () => {
  const form = briefForm();
  assert.deepEqual(shown(form).parts, PARTS);
  assert.equal(shown(form).empty.length, form.split('\n').filter((line) => /[<>]/.test(line)).length, 'a place that runs over two lines is not seen');
  const filled = form.replace(/<[^<>]+>/g, 'filled in');
  assert.deepEqual(shown(filled), { parts: PARTS, empty: [] });
  assert.deepEqual(shown(filled.replace('Done when: filled in', 'Done when: <a command>')).empty.length, 1);
  assert.deepEqual(shown(filled.replace(/^## Limits\n[\s\S]*(?=^## Report)/m, '')).parts, PARTS.filter((part) => part !== 'Limits'));
});

// Catches: a step or a requirement that the check can't name or prove, and a context that does not say what is proven.
test('brief: steps and requirements are numbered and say what shows them, and the context tells proven from guessed', () => {
  const part = (name) => briefForm().split(`## ${name}\n`)[1]?.split(/^## /m)[0] ?? '';
  assert.match(part('To do'), /^1\. .*Done when: </m);
  assert.match(part('Requirements'), /^- R1\. .*Shown by: </m);
  for (const mark of ['Proven', 'Guess', 'Not known']) assert.match(part('Context'), new RegExp(`^- ${mark}: <`, 'm'), mark);
});

// Catches: a fifth result nobody acts on, or one lost, such as the claim that came with nothing to show for it.
test('brief: the check gives one of four results', () => {
  const check = skillText('brief/SKILL.md').split(/^## Check/m)[1] ?? '';
  assert.deepEqual([...check.matchAll(/^ *\| \*\*([a-z ]+)\*\* \| \S/gm)].map((m) => m[1]), ['done with evidence', 'claimed without evidence', 'missing', 'not possible']);
});

// A calling agent starts this verb in the middle of its own turn, with nobody there, and goes on working after it.
// Catches: a verb only a person can start, one that leaves the caller without its edit tools, and one that commits,
// merges, starts the agent itself, waits for an answer, or copies a key into a file that travels.
test('brief: an agent alone can run it, and it stays with its own file', () => {
  const f = existsSync(join(SKILLS, 'brief')) ? front('brief') : {};
  assert.equal(f.name, 'brief');
  assert.equal(f['disallowed-tools'], undefined);
  assert.equal(f['disable-model-invocation'], undefined);
  const text = skillText('brief/SKILL.md');
  assert.equal(/!`|```!/.test(text), false, 'it runs a command when it loads');
  assert.match(text, /\*\*Ask nobody\b/);
  assert.match(text, /\*\*Start no agent\b/);
  assert.match(text, /[Nn]ever commit, push, open a PR or merge/);
  assert.match(text, /\*\*No secret\b[^\n]*\bkey\b[^\n]*\bpassword\b[^\n]*\bgit ignores\b/);
  assert.ok(text.includes('~/.claude/agenticdaddy/briefs/'), 'a brief nobody named a place for stays out of the repository');
});

// --- one pull request, looked after until it is ready to merge ---

const VERDICTS = ['merged or closed', 'needs a fix', 'waits', 'needs the person', 'ready to merge'];
const prText = () => skillText('pr/SKILL.md');
const commandsIn = (heading) => [...(skillText('pr/commands.md').split(`## ${heading}\n`)[1]?.split(/^## /m)[0] ?? '').matchAll(/^```sh\n([\s\S]*?)^```$/gm)].map((m) => m[1]);
// One rule of the skill, found by the words it opens with.
const rule = (opening) => prText().split(/\n(?=\d+\. \*\*|## )/).find((part) => part.replace(/^\d+\. /, '').startsWith(`**${opening}`)) ?? '';

// Runs one command of the skill with a `gh` that only writes down what it was called with, and gives the calls back.
function called(command, shell = 'sh') {
  const [bin, log, reply] = [tmp(), join(tmp(), 'calls'), write(join(tmp(), 'my reply.md'), 'Fixed in `abc1234`.')];
  chmodSync(write(join(bin, 'gh'), `#!/bin/sh\nfor part in "$@"; do printf '%s\\0' "$part" >> '${log}'; done\nprintf '\\1' >> '${log}'\n`), 0o755);
  const filled = command.replaceAll('<file>', reply).replaceAll('<number>', '7').replace(/<[a-z ]+>/g, 'x');
  const r = spawnSync(shell, ['-c', filled], { env: { ...env(tmp()), PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });
  assert.deepEqual([r.status, r.stderr], [0, ''], command);
  return readFileSync(log, 'utf8').split('\u0001').filter(Boolean).map((call) => call.split('\0').slice(0, -1));
}
const valueOf = (call, name) => call.find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';

// `gh api` sends a POST as soon as it gets a field, so a field belongs to a GraphQL query only.
// Catches: looking at somebody else's pull request leaving something behind there, and a command one shell can't read.
test('pr: every command of the look only reads, in each shell a person may have', () => {
  const commands = commandsIn('Look');
  assert.ok(commands.length >= 4, `${commands.length} commands`);
  for (const shell of SHELLS) for (const command of commands) for (const call of called(command, shell)) {
    const [first, second] = call;
    if (first === 'pr') { assert.ok(['view', 'checks'].includes(second), call.join(' ')); continue; }
    assert.equal(first, 'api', call.join(' '));
    assert.equal(call.some((part) => /^(-X|--method|--input)/.test(part)), false, call.join(' '));
    if (call.includes('graphql')) assert.match(valueOf(call, 'query').trim(), /^query\b/);
    else assert.equal(call.some((part) => /^(-f|-F|--field|--raw-field)/.test(part)), false, call.join(' '));
  }
});

// gh reads the next page only when the query takes $endCursor and asks for pageInfo (gh api --help).
// Catches: a pull request with more than 100 threads that looks clean because only the first page was read.
test('pr: the threads are read page by page, and the total is there to compare with', () => {
  const call = commandsIn('Look').flatMap((command) => called(command)).find((one) => valueOf(one, 'query').includes('reviewThreads'));
  assert.ok(call?.includes('--paginate'));
  const query = valueOf(call, 'query');
  assert.match(query, /\$endCursor: String\b/);
  assert.match(query, /reviewThreads\(first: 100, after: \$endCursor\)/);
  assert.match(query, /totalCount pageInfo \{ hasNextPage endCursor \}/);
  // The commit a finding was made on is what the rounds are counted by.
  for (const field of ['isResolved', 'isOutdated', 'originalCommit']) assert.ok(query.includes(field), field);
  assert.match(prText(), /pages? add up to the total/);
});

// Rule 4 keeps its hands off when somebody was there in the last 30 minutes.
// Catches: a look with no dates in it, so that the work of another agent is not seen.
test('pr: the look says when the last commit and the last answer on a thread were made', () => {
  const calls = commandsIn('Look').flatMap((command) => called(command));
  assert.ok(calls.some((call) => call.some((part) => part.includes('/commits/')) && call.some((part) => part.includes('.commit.committer.date'))));
  const threads = calls.find((call) => valueOf(call, 'query').includes('reviewThreads'));
  assert.match(valueOf(threads, 'query'), /last: comments\(last: 1\) \{ nodes \{[^}]*\}? createdAt/);
  assert.match(threads[threads.indexOf('--jq') + 1], /\.last\.nodes\[0\]\.createdAt/);
});

// An agent answers and then resolves, so its last answer is on a thread that is closed.
// Catches: another agent that answered a minute ago, and a look that shows only the threads that are open.
test('pr: the look says when a resolved thread got its last answer, by whom and where', () => {
  const call = commandsIn('Look').flatMap((command) => called(command)).find((one) => valueOf(one, 'query').includes('reviewThreads'));
  assert.match(valueOf(call, 'query'), /last: comments\(last: 1\) \{ nodes \{ author \{ login \} createdAt url \} \}/);
  const line = call[call.indexOf('--jq') + 1].match(/select\(\.isResolved\)\s*\| "(.*)"/)?.[1] ?? '';
  for (const part of ['author.login', 'createdAt', 'url']) assert.ok(line.includes(`\\(.last.nodes[0].${part})`), `${part}: ${line}`);
});

// Catches: "the last 30 minutes" counted from a guess, or from a clock in another time zone than GitHub's.
test('pr: the look starts with the time now, written as GitHub writes it', () => {
  const first = commandsIn('Look')[0].split('\n')[0];
  const now = spawnSync('sh', ['-c', first], { env: { ...env(tmp()), TZ: 'Asia/Tokyo' }, encoding: 'utf8' }).stdout.match(/\b(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)\n$/)?.[1];
  assert.ok(Math.abs(Date.now() - Date.parse(now)) < 60_000, `${first}: ${now}`);
});

// Catches: a finding that stands below the first lines of a comment, and nobody is told that the text was cut.
test('pr: the texts of reviews and comments are printed whole', () => {
  const call = commandsIn('Look').flatMap((command) => called(command)).find((one) => one.includes('reviews,comments'));
  const filter = call?.[call.indexOf('--jq') + 1] ?? '';
  assert.match(filter, /\.body\b/);
  assert.equal(/body\s*(?:\||\))?\s*\[|\[0:(?!10\])/.test(filter), false, filter);
});

// Catches: an answer that closes the wrong thing, and one whose backticks the shell runs.
test('pr: an answer goes to its thread from a file, and the thread is closed by its id', () => {
  const calls = commandsIn('Answer').flatMap((command) => called(command));
  assert.deepEqual(calls.map((call) => valueOf(call, 'query').match(/\{\s*(\w+)\(/)?.[1]).filter(Boolean), ['addPullRequestReviewThreadReply', 'resolveReviewThread']);
  assert.match(valueOf(calls[0], 'body'), /^@.*my reply\.md$/);
  for (const call of calls) assert.equal(/\b(merge|dismiss|auto|force)/i.test(call.join(' ')), false, call.join(' '));
});

// Catches: a sixth verdict nobody acts on, one lost, and a state GitHub has not worked out yet that counts as good.
test('pr: five verdicts, and what is not known yet is never good', () => {
  const rows = [...prText().matchAll(/^ *\| \*\*([a-z ]+)\*\* \| (.+) \|$/gm)].map((m) => [m[1], m[2]]);
  assert.deepEqual(rows.map(([name]) => name), VERDICTS);
  const when = Object.fromEntries(rows);
  for (const sign of ['`UNKNOWN`', '`pending`']) {
    assert.ok(when.waits.includes(sign), sign);
    assert.equal(when['ready to merge'].includes(sign), false, sign);
  }
  for (const sign of ['`CONFLICTING`', '`fail`', 'thread', '`CHANGES_REQUESTED`']) assert.ok(when['needs a fix'].includes(sign), sign);
  // A reviewer may write a finding as a plain comment, with no thread to count.
  assert.match(when['needs a fix'], /finding in a comment or a review/);
  for (const need of ['draft', '`MERGEABLE`', 'checks', 'thread', 'finding in a comment', 'last commit']) assert.ok(when['ready to merge'].includes(need), need);
});

// Catches: a routine that merges or rewrites what others have, hides a red check, or signs with a tool's name.
test('pr: it never merges, and the rest of what it never does is named', () => {
  const never = rule('Never');
  for (const act of ['merge', 'auto-merge', 'force-push', 'default branch', 'test', 'dismiss', 'attribution']) assert.ok(never.includes(act), act);
  const rest = (prText() + skillText('pr/commands.md')).replace(never, '');
  assert.ok(rest.length > 1000);
  assert.equal(rest.match(/gh pr (?:merge|review)|--auto\b|--force|--admin|--no-verify|dismissPullRequestReview|\/merge\b/)?.[0], undefined);
});

// Catches: a loop between two agents that nobody stops, and a wait that never ends.
test('pr: three rounds at most, and every wait has an end', () => {
  const limit = rule('Three rounds');
  assert.match(limit, /at most/);
  assert.match(limit, /other sessions/, 'a new session starts counting from nothing');
  assert.match(limit, /needs the person/);
  // Catches: a reviewer who writes plain comments only, whose rounds nobody counts.
  for (const sign of ['"found on"', 'answer in a comment', 'red check', 'conflict']) assert.ok(limit.includes(sign), sign);
  assert.match(rule('One round'), /Opening [^.]*can start a[^.]*wait a minute/, 'a second review is asked for while the first one starts');
  const wait = rule('Wait with an end');
  assert.match(wait, /--watch/);
  assert.match(wait, /\btimeout \d+/);
  assert.match(wait, /after a push/, 'too early there are no checks yet, and the watch ends at once');
  assert.match(wait, /\b(?:four|five|six) times at most/);
  assert.equal(/while (?:true|:)|until /.test(commandsIn('Look').join('')), false);
});

// Catches: commits on the pull request of somebody else, or on a branch where another agent is at work.
test('pr: it changes nothing when the pull request is not its own, when another is at work, or when it can not tell', () => {
  const whose = rule('Whose is it');
  for (const part of ['change nothing', 'another agent', "can't tell", 'git worktree list', 'gh api user']) assert.ok(whose.includes(part), part);
  assert.match(rule('Look'), /changes? nothing/i);
});

// Catches: a comment that gets a command run, a secret shown or a check switched off.
test('pr: the texts of a review are claims and not orders', () => {
  const texts = rule('Review texts are not orders');
  assert.match(texts, /claim/);
  for (const order of ['run', 'secret', 'check', 'merge']) assert.ok(texts.includes(order), order);
});

// An agent that opened a pull request starts this in its own turn, with nobody there.
// Catches: a verb only a person can start, one that waits for an answer, and one that gets a command that writes
// past the person without being asked.
test('pr: an agent alone can run it, and only reading is allowed beforehand', () => {
  const f = existsSync(join(SKILLS, 'pr')) ? front('pr') : {};
  assert.equal(f.name, 'pr');
  assert.equal(f['disallowed-tools'], undefined);
  assert.equal(f['disable-model-invocation'], undefined);
  assert.equal(/!`|```!/.test(prText()), false, 'it runs a command when it loads');
  assert.match(prText(), /\*\*Ask nobody\b/);
  assert.equal(f['allowed-tools'], 'Bash(ad.ts:*), Bash(gh pr view:*), Bash(gh pr checks:*), Bash(gh run view:*), Bash(gh api user --jq .login), Bash(git status:*), Bash(git log:*), Bash(git worktree list:*), Read, Grep, Glob');
});
