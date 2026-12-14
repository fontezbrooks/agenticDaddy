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
