// The static skill test (plugin spec 13), run over every skill the plugin ships. Phase 2 plan T8.
// It reads the files the way Claude Code and the load rule do: front matter, one description line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { PLUGIN, dispatch, env, fixture, gitRepo, tmp, SESSION } from './helpers.mjs';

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
  ['git', 'ad.mjs changed', 'Changed: none\n'],
  ['implement', 'ad.mjs plan status', 'Plan: none\n'],
  ['save', 'ad.mjs changed', 'Changed: none\n'],
  ['task', 'ad.mjs plan status', 'Plan: none\n'],
  ['troubleshoot', 'ad.mjs note --list --tried', 'Tried: none\n'],
  ['verify', 'ad.mjs plan status', 'Plan: none\n'],
];

// Catches: a skill that opens with an error instead of its plan or its log, and ad.mjs losing its executable bit.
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
  assert.equal(front('save')['allowed-tools'], 'Bash(ad.mjs:*)');
  assert.equal(front('load')['allowed-tools'], 'Bash(ad.mjs:*), Read');
});

// A phase 1 test checks that an unattended session's start text never says "ask". That text holds every description.
test('no description holds the word ask', () => {
  for (const name of names) assert.equal(/\bask\b/i.test(front(name).description), false, name);
});

// Catches: a skill naming a command or an option the CLI does not have.
test('every ad.mjs command the save, load and learn skills name is one the CLI has', () => {
  const help = spawnSync(process.execPath, [join(PLUGIN, 'bin', 'ad.mjs'), 'help'], { env: env(tmp()), encoding: 'utf8' }).stdout;
  for (const name of ['save', 'load', 'learn']) {
    const text = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
    const commands = [...text.matchAll(/ad\.mjs ([a-z]+)/g)].map((m) => m[1]);
    assert.ok(commands.length > 0, name);
    for (const command of commands) assert.match(help, new RegExp(`^  ${command}\\s`, 'm'), `${name}: ad.mjs ${command}`);
  }
});

// Catches: a stop line that still says the command is not there yet.
test('no skill says a command arrives in a later version', () => {
  for (const name of names) assert.equal(/later version/.test(readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8')), false, name);
});

// Catches: /ad:learn writing a skill file by hand, past the checks, or running a command when it loads.
test('learn can\'t edit, may run only ad.mjs, injects no command, and the model may start it', () => {
  const f = front('learn');
  assert.equal(f['disallowed-tools'], 'Edit, Write, MultiEdit, NotebookEdit');
  assert.equal(f['allowed-tools'], 'Bash(ad.mjs:*)');
  assert.equal(f['disable-model-invocation'], undefined);
  const text = readFileSync(join(SKILLS, 'learn', 'SKILL.md'), 'utf8');
  assert.equal(/!`|```!/.test(text), false);
  for (const part of ['ad.mjs learn overlap', 'ad.mjs learn draft', 'ad.mjs learn review', 'ad.mjs learn save', 'ad.mjs learn drop', 'ad.mjs learn list', 'ad.mjs learn forget', 'nothing worth keeping', '$ARGUMENTS']) assert.ok(text.includes(part), part);
});

// Catches: a skill text that still saves first and tells afterwards, or that leaves the choice of place or the warning out.
test('learn waits for the person before a save, and names the two places and who sees a file in the repo', () => {
  const text = readFileSync(join(SKILLS, 'learn', 'SKILL.md'), 'utf8');
  assert.match(text, /End your turn there/);
  assert.match(text, /Never run `ad\.mjs learn save` or `ad\.mjs learn drop` on your own/);
  assert.match(text, /--project/);
  assert.match(text, /can be committed and (?:pushed|seen)/);
  for (const verdict of ['**save**', '**improve**', '**absorb**', '**drop**']) assert.ok(text.includes(verdict), verdict);
  assert.equal(/saved with no approval|names it at the next session start/.test(text), false);
});
