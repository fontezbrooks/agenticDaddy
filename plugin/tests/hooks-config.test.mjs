import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { PLUGIN, dispatch, env, fixture, tmp, write } from './helpers.mjs';

const config = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8')).hooks;
const TOOL_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure'];
const TOOLS = ['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Skill', 'Agent', 'WebFetch'];
const matches = (reg, tool) => new RegExp(`^(?:${reg.matcher ?? '.*'})$`).test(tool);

// Every command starts with the compile cache in the plugin's data folder (spec D2), and ends so
// that it exits 0 when node itself can't run the hook: SessionStart says so once (spec D4).
const CACHE = 'NODE_COMPILE_CACHE="${CLAUDE_PLUGIN_DATA}/node-compile-cache" ';
const OFF = ' || echo "agenticDaddy is off in this session: its hooks could not start. They need Node 22.18 or newer, and node -v says $(node -v 2>&1)."';
const fallback = (event) => (event === 'SessionStart' ? OFF : ' || true');
const commandOf = (event, rules) => `${CACHE}node "\${CLAUDE_PLUGIN_ROOT}/hooks/dispatch.mjs" ${rules}${fallback(event)}`;
// The dispatcher's part of a command: what comes between the cache variable and the fallback.
const dispatcherOf = (command) => command.slice(CACHE.length).replace(/ \|\| .*$/, '');
const registered = Object.entries(config).flatMap(([event, regs]) => regs.flatMap((reg) => reg.hooks.map((hook) => ({ event, command: hook.command }))));
// A command line run the way Claude Code runs it: with sh, the plugin's two folders and a home.
// The node that runs this test runs the hook.
const runHook = (command, input, home, extra = {}) => spawnSync('sh', ['-c', command], {
  input: JSON.stringify(input),
  env: env(home, { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH}`, CLAUDE_PLUGIN_ROOT: PLUGIN, CLAUDE_PLUGIN_DATA: join(home, 'plugin-data'), ...extra }),
  encoding: 'utf8',
});

// Catches: a registration that makes every file read start a process.
test('no registration matches Read, Glob or Grep', () => {
  for (const event of TOOL_EVENTS) {
    for (const reg of config[event] ?? []) {
      for (const tool of ['Read', 'Glob', 'Grep']) assert.equal(matches(reg, tool), false, `${event} ${reg.matcher} matches ${tool}`);
    }
  }
});

// Catches: two processes on one tool call, which breaks the per-call budget.
test('no tool is matched by more than one registration per event', () => {
  for (const event of TOOL_EVENTS) {
    for (const tool of TOOLS) {
      const hits = (config[event] ?? []).filter((reg) => matches(reg, tool)).reduce((n, reg) => n + reg.hooks.length, 0);
      assert.ok(hits <= 1, `${event} runs ${hits} hooks for ${tool}`);
    }
  }
});

// Catches: a rule wired straight into hooks.json, skipping the switches.
test('every registration runs dispatch.mjs with its own event name', () => {
  for (const [event, regs] of Object.entries(config)) {
    for (const reg of regs) {
      for (const hook of reg.hooks) {
        assert.equal(hook.type, 'command');
        assert.ok(hook.command.startsWith(`${CACHE}node "\${CLAUDE_PLUGIN_ROOT}/hooks/dispatch.mjs" ${event}`), hook.command);
      }
    }
  }
});

// Catches: a failing Bash command never reaching the edits rule (it arrives as PostToolUseFailure, spike S4).
test('Bash is registered for PreToolUse, PostToolUse and PostToolUseFailure', () => {
  for (const event of TOOL_EVENTS) assert.ok((config[event] ?? []).some((reg) => matches(reg, 'Bash')), event);
});

// Catches: verify and save sharing one Stop process, so a slow save delays the block decision. And a
// notice in the async one: Claude Code never shows an async hook's output to a person.
test('Stop has one blocking registration for enhance, verify and tell, and one async registration for save and learn', () => {
  const hooks = config.Stop.flatMap((reg) => reg.hooks);
  assert.equal(hooks.length, 2);
  assert.equal(hooks.filter((h) => h.async === true && dispatcherOf(h.command).endsWith('Stop save learn')).length, 1);
  assert.equal(hooks.filter((h) => !h.async && dispatcherOf(h.command).endsWith('Stop enhance verify tell')).length, 1);
});

// Catches: the dispatcher crashing, and so printing an error, on an event it has no rule for.
test('dispatch with an event no rule handles exits 0 with empty output', () => {
  const r = dispatch('Notification', { hook_event_name: 'Notification' }, tmp());
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
});

// Catches: an advisory rule failing closed on bad input.
test('dispatch with malformed input on an advisory event exits 0 with empty output', () => {
  for (const event of ['PostToolUse', 'PostToolUseFailure', 'Stop', 'SessionEnd', 'SessionStart', 'UserPromptExpansion', 'UserPromptSubmit', 'PreCompact']) {
    const r = dispatch(event, '{not json', tmp());
    assert.deepEqual([event, r.status, r.stdout], [event, 0, '']);
  }
});

// Catches: learning that never starts at an automatic compaction, and a tool call that gains a process.
test('PreCompact is registered for manual and auto and runs dispatch.mjs', () => {
  assert.equal(config.PreCompact.length, 1);
  const [reg] = config.PreCompact;
  for (const trigger of ['manual', 'auto']) assert.ok(matches(reg, trigger), trigger);
  assert.deepEqual(reg.hooks, [{ type: 'command', command: commandOf('PreCompact', 'PreCompact'), timeout: 5 }]);
  assert.deepEqual(Object.keys(config).sort(), ['PostToolUse', 'PostToolUseFailure', 'PreCompact', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'UserPromptExpansion', 'UserPromptSubmit']);
});

// Catches: a notice nobody sees, because its hook is async, or a prompt that waits for learning.
test('UserPromptSubmit has one registration, for tell and enhance, in a hook that is not async', () => {
  assert.deepEqual(config.UserPromptSubmit, [{ hooks: [{ type: 'command', command: commandOf('UserPromptSubmit', 'UserPromptSubmit'), timeout: 5 }] }]);
});

// Catches: the enhancer loaded at every edit and command, or never hearing that a question was answered.
test('PostToolUse runs edits for edits and Bash, and enhance for an answered question only', () => {
  const commands = (tool) => config.PostToolUse.filter((reg) => matches(reg, tool)).flatMap((reg) => reg.hooks.map((hook) => dispatcherOf(hook.command).split('dispatch.mjs" ')[1]));
  for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash']) assert.deepEqual(commands(tool), ['PostToolUse edits'], tool);
  assert.deepEqual(commands('AskUserQuestion'), ['PostToolUse enhance']);
});

// Catches: a command that loses the cache (every hook 33 ms slower once it is TypeScript), or
// loses its fallback (a node that can't run the hook fails every tool call), in any registration.
test('every command sets the compile cache, and ends in || true, but SessionStart, which ends in the line that says why', () => {
  assert.equal(registered.length, 11);
  for (const { event, command } of registered) {
    assert.ok(command.startsWith(CACHE), command);
    assert.ok(command.endsWith(fallback(event)), command);
    assert.equal(command, `${CACHE}${dispatcherOf(command)}${fallback(event)}`);
  }
});

// R5, spec D4. Node below 22.18 stops at a .ts file with exit 1. Catches: a registration that then
// exits 1 at every tool call, or prints anything but the one line at the start of a session.
test('with a node that exits 1, every registration exits 0, and only SessionStart prints, the line that names the Node', () => {
  const home = tmp();
  const bin = tmp('ad-bin-');
  write(join(bin, 'node'), '#!/bin/sh\nif [ "$1" = -v ]; then echo v20.11.0; exit 0; fi\necho "Error [ERR_UNKNOWN_FILE_EXTENSION]" >&2\nexit 1\n');
  chmodSync(join(bin, 'node'), 0o755);
  for (const { event, command } of registered) {
    const r = runHook(command, { hook_event_name: event, session_id: 'old-node', cwd: home }, home, { PATH: `${bin}:/usr/bin:/bin` });
    const said = event === 'SessionStart' ? 'agenticDaddy is off in this session: its hooks could not start. They need Node 22.18 or newer, and node -v says v20.11.0.\n' : '';
    assert.deepEqual([event, r.status, r.stdout], [event, 0, said], command);
  }
});

// Spec D2. Catches: the cache variable pointing anywhere but the plugin's own data folder.
test('a hook fills the compile cache in the plugin data folder, and answers the same from it', () => {
  const home = tmp();
  const { command } = registered.find((hook) => hook.event === 'PreToolUse');
  const input = { ...fixture('PreToolUse/bash.json'), cwd: home, tool_input: { command: 'git push --force origin main' } };
  const first = runHook(command, input, home);
  const cache = join(home, 'plugin-data', 'node-compile-cache');
  assert.ok(existsSync(cache) && readdirSync(cache, { recursive: true }).length > 0, 'the cache folder holds entries');
  const second = runHook(command, input, home);
  assert.deepEqual([second.status, second.stdout, second.stderr], [first.status, first.stdout, first.stderr]);
  assert.match(first.stdout, /guard: A forced push to main/);
});

// Spec D2: Node skips a cache it can't make. Catches: a hook that fails when the data folder can't be written.
test('a plugin data folder that can\'t be made leaves the hook working', () => {
  const home = tmp();
  const { command } = registered.find((hook) => hook.event === 'PreToolUse');
  const input = { ...fixture('PreToolUse/bash.json'), cwd: home, tool_input: { command: 'git push --force origin main' } };
  const r = runHook(command, input, home, { CLAUDE_PLUGIN_DATA: '/nonexistent-root/x' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /guard: A forced push to main/);
});
