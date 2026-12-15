import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLUGIN, dispatch, tmp } from './helpers.mjs';

const config = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8')).hooks;
const TOOL_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure'];
const TOOLS = ['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Skill', 'Agent', 'WebFetch'];
const matches = (reg, tool) => new RegExp(`^(?:${reg.matcher ?? '.*'})$`).test(tool);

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
        assert.ok(hook.command.startsWith(`node "\${CLAUDE_PLUGIN_ROOT}/hooks/dispatch.mjs" ${event}`), hook.command);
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
  assert.equal(hooks.filter((h) => h.async === true && h.command.endsWith('Stop save learn')).length, 1);
  assert.equal(hooks.filter((h) => !h.async && h.command.endsWith('Stop enhance verify tell')).length, 1);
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
  assert.deepEqual(reg.hooks, [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/dispatch.mjs" PreCompact', timeout: 5 }]);
  assert.deepEqual(Object.keys(config).sort(), ['PostToolUse', 'PostToolUseFailure', 'PreCompact', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'UserPromptExpansion', 'UserPromptSubmit']);
});

// Catches: a notice nobody sees, because its hook is async, or a prompt that waits for learning.
test('UserPromptSubmit has one registration, for tell and enhance, in a hook that is not async', () => {
  assert.deepEqual(config.UserPromptSubmit, [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/dispatch.mjs" UserPromptSubmit', timeout: 5 }] }]);
});

// Catches: the enhancer loaded at every edit and command, or never hearing that a question was answered.
test('PostToolUse runs edits for edits and Bash, and enhance for an answered question only', () => {
  const commands = (tool) => config.PostToolUse.filter((reg) => matches(reg, tool)).flatMap((reg) => reg.hooks.map((hook) => hook.command.split('dispatch.mjs" ')[1]));
  for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash']) assert.deepEqual(commands(tool), ['PostToolUse edits'], tool);
  assert.deepEqual(commands('AskUserQuestion'), ['PostToolUse enhance']);
});
