// Tests for the enhance rule (UserPromptSubmit, SessionStart), through the dispatcher: what a
// person types gets the enhancer's instructions beside it, once a session, and nothing else does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync, readFileSync, readdirSync, cpSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { saveLearned } from '../hooks/lib/learned.mjs';
import { PLUGIN, SESSION, tmp, dispatch, env, readState, writeState, fixture } from './helpers.mjs';

const CLAUDE = join(PLUGIN, 'enhancer', 'claude.md');
const CHATGPT = join(PLUGIN, 'enhancer', 'chatgpt.md');
const REQUEST = 'Build me something that tracks my invoices.';
const input = (prompt, more = {}) => ({ session_id: SESSION, cwd: '/', hook_event_name: 'UserPromptSubmit', prompt, ...more });
const send = (home, prompt = REQUEST, { more, extra } = {}) => dispatch('UserPromptSubmit', input(prompt, more), home, extra);
const output = (r) => {
  assert.deepEqual([r.status, r.stderr], [0, '']);
  return r.stdout === '' ? null : JSON.parse(r.stdout);
};
// What the rule added for Claude: 'full', 'reminder' or null.
const added = (r) => {
  const text = output(r)?.hookSpecificOutput?.additionalContext;
  if (text === undefined) return null;
  return text.includes('\n') ? 'full' : 'reminder';
};
const start = (home, source) => dispatch('SessionStart', { ...fixture('SessionStart/startup.json'), session_id: SESSION, cwd: home, source }, home);

// --- what is added ---

// Catches: instructions the person sees and Claude does not, or the credit paid for in every session.
test('the first typed prompt gets the whole Claude file without its comment, for Claude and not for the person', () => {
  const told = output(send(tmp()));
  assert.deepEqual(Object.keys(told), ['hookSpecificOutput']);
  assert.equal(told.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  const text = told.hookSpecificOutput.additionalContext;
  const file = readFileSync(CLAUDE, 'utf8');
  assert.equal(text, file.slice(file.indexOf('-->') + 3).trim());
  assert.equal(/Lyra|Tyagi|<!--/.test(text), false);
});

// Catches: the whole text paid for at every prompt of a long session.
test('later prompts get one line', () => {
  const home = tmp();
  assert.equal(added(send(home)), 'full');
  const later = output(send(home, 'Now make the export faster somehow.')).hookSpecificOutput.additionalContext;
  assert.equal(later.includes('\n'), false);
  assert.ok(later.length < 250, `${later.length} characters`);
});

// A compaction removes the text from the conversation. Catches: one line that points at text Claude no longer has.
test('after a compaction the whole text is sent again, and after a resume it is not', () => {
  const home = tmp();
  send(home);
  start(home, 'resume');
  assert.equal(added(send(home)), 'reminder');
  assert.match(start(home, 'compact').stdout, /^agenticDaddy, after compaction\./, 'load still prints');
  assert.equal(added(send(home)), 'full');
  assert.equal(added(send(home)), 'reminder');
});

// Claude Code cuts a longer string to a preview and a file path (hooks reference).
test('the text is far under the 10,000 characters a hook may add', () => {
  assert.ok(output(send(tmp())).hookSpecificOutput.additionalContext.length < 5000);
});

// --- which prompts ---

test('a prompt typed in the Orca app is typed, whatever its source says', () => {
  const orca = { CLAUDE_CODE_ENTRYPOINT: 'orca', ORCA_AGENT_SESSION_ID: 'x', ORCA_TERMINAL_HANDLE: 'term_1' };
  const noted = `[Orca: your other chats active in the last 48 h, newest first.]\n<<<\nchat:1 [x]\n>>>\n\n${REQUEST}\n[Orca: they attached 1 image.]`;
  for (const prompt of [REQUEST, noted]) assert.equal(added(send(tmp(), prompt, { more: { source: 'sdk' }, extra: orca })), 'full', prompt.slice(0, 20));
  assert.equal(added(send(tmp(), REQUEST, { more: { source: 'user' } })), 'full');
  assert.equal(added(send(tmp(), REQUEST)), 'full', 'no source');
});

test('a slash command gets nothing, and a prompt that opens with a path is a prompt', () => {
  const noted = '[Orca: your other chats.]\n<<<\nx\n>>>\n/ad:task add a helper';
  for (const prompt of ['/ad:brainstorm a shop', '/compact', '  /sc:task x', noted]) assert.equal(added(send(tmp(), prompt)), null, prompt);
  assert.equal(added(send(tmp(), '/Users/me/app/server.mjs is slow, make it good')), 'full');
});

test('an unattended session gets nothing', () => {
  for (const extra of [
    { AGENTICDADDY_KIND: 'bot' },
    { ORCA_TERMINAL_HANDLE: 'structworker_1' },
    { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' },
    { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli', ORCA_TERMINAL_HANDLE: 'term_1' }, // claude -p typed in an Orca terminal
  ]) assert.equal(added(send(tmp(), REQUEST, { extra })), null, JSON.stringify(extra));
  const home = tmp();
  writeState(home, { kind: 'headless' });
  assert.equal(added(send(home)), null, 'the kind the session started with');
});

test('a prompt no person wrote gets nothing', () => {
  for (const prompt of [
    '[Orca: your other chats.]\n<<<\nx\n>>>\n\nYou are running as an unattended Orca automation for somebody.',
    'Below is a conversation log between a person and an assistant. Summarize it.',
    '[Orca: your other chats.]\n<<<\nx\n>>>\n\nLook around: find what is waiting on your owner and suggest up to 5 next steps.',
    'You are working inside Orca, a multi-agent IDE. You are a dispatched worker.',
    '──── From: WORKER-1 (worker_done) ────\nDone.',
    '[Orca: Item 22 is In progress but nothing is running for it.]\n──── From: WORKER-1 (worker_done) ────\nDone.',
    '[Orca: if you asked your owner a question that is still unanswered, put it on an item.]',
    '<task-notification>\n<task-id>1</task-id>\n</task-notification>',
    '',
  ]) assert.equal(added(send(tmp(), prompt)), null, prompt.slice(0, 60));
  for (const source of ['system', 'loop_wakeup', 'schedule_wakeup', 'poll_event']) assert.equal(added(send(tmp(), REQUEST, { more: { source } })), null, source);
});

// Catches: a question or an "enhanced prompt" after a yes. The first real request still gets the whole text.
test('a few words that only answer get nothing, and the next request gets the whole text', () => {
  const home = tmp();
  for (const prompt of ['yes', 'Yes, do it.', 'go on', 'OK', 'ok thanks!', 'no', 'Continue', '2', 'b', 'option 2', 'go ahead please']) assert.equal(added(send(home, prompt)), null, prompt);
  assert.equal(readState(home)?.isEnhancerSent ?? false, false);
  assert.equal(added(send(home, 'fix it')), 'full');
});

// --- beside the other rules ---

// Catches: the notice and the instructions replacing each other (the dispatcher printed only the first output).
test('a learned skill and the instructions go out together', () => {
  const home = tmp();
  writeState(home, { kind: 'attended' });
  saveLearned({
    title: 'Dates in UTC', context: 'Date tests.', name: 'date-in-utc', description: 'Use when a date test fails only near midnight.', scope: 'global',
    problem: 'p', solution: 's', example: '', when_to_use: 'w', updates: '',
  }, { session: SESSION, project: 'proj', env: { HOME: home } });
  const told = output(send(home));
  assert.deepEqual(Object.keys(told).sort(), ['hookSpecificOutput', 'systemMessage']);
  assert.match(told.systemMessage, /New skill learned-date-in-utc/);
  assert.equal(told.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
});

test('it is off with DISABLED=enhance, in minimal and with AGENTICDADDY=off', () => {
  for (const extra of [{ AGENTICDADDY_DISABLED: 'enhance' }, { AGENTICDADDY_PROFILE: 'minimal' }, { AGENTICDADDY: 'off' }]) {
    assert.equal(output(send(tmp(), REQUEST, { extra })), null, JSON.stringify(extra));
  }
});

// Catches: a log that keeps what the person typed, or a session marked as having a text it never got.
test('observe adds nothing and logs one line without the prompt', () => {
  const home = tmp();
  assert.equal(output(send(home, REQUEST, { extra: { AGENTICDADDY_PROFILE: 'observe' } })), null);
  const log = readFileSync(join(home, '.claude', 'agenticdaddy', 'observe.jsonl'), 'utf8');
  const { at, ...entry } = JSON.parse(log);
  assert.ok(at);
  assert.deepEqual(entry, { session: SESSION, rule: 'enhance', would: 'add the enhancer' });
  assert.equal(added(send(home)), 'full');
});

// Catches: a prompt held up or an error shown because a file is gone or the input is odd.
test('when anything goes wrong the prompt goes through untouched', () => {
  const copy = join(tmp(), 'plugin');
  cpSync(PLUGIN, copy, { recursive: true, filter: (from) => !from.includes(join(PLUGIN, 'tests')) });
  rmSync(join(copy, 'enhancer'), { recursive: true });
  const r = spawnSync(process.execPath, [join(copy, 'hooks', 'dispatch.mjs'), 'UserPromptSubmit'], { input: JSON.stringify(input(REQUEST)), env: env(tmp()), encoding: 'utf8' });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  for (const more of [{ session_id: '../x' }, { session_id: undefined }, { prompt: undefined }, { prompt: 7 }, { prompt: ['x'] }]) assert.equal(output(send(tmp(), REQUEST, { more })), null, JSON.stringify(more));
});

// --- the two files ---

test('both files credit Lyra and say no licence was found, and so does NOTICE', () => {
  for (const path of [CLAUDE, CHATGPT, join(PLUGIN, '..', 'NOTICE')]) {
    const text = readFileSync(path, 'utf8').replace(/\s+/g, ' ');
    for (const part of ['Lyra', 'Anand Tyagi', 'https://github.com/ananddtyagi', 'No licence was found']) assert.ok(text.includes(part), `${path}: ${part}`);
  }
});

// Catches: a choice the person asked to have removed.
test('neither file offers a style, a target, a greeting or another platform', () => {
  for (const path of [CLAUDE, CHATGPT]) assert.equal(/\bbasic\b|gemini|welcome|hello|target ai|which ai/i.test(readFileSync(path, 'utf8')), false, path);
  assert.equal(/chatgpt|openai/i.test(readFileSync(CLAUDE, 'utf8')), false);
  assert.equal(/claude|anthropic/i.test(readFileSync(CHATGPT, 'utf8')), false);
});

// The ChatGPT version is kept and not used. Catches: something in the plugin that starts to load it.
test('nothing in the plugin names the ChatGPT file, and no hook prints its text', () => {
  const shipped = readdirSync(PLUGIN, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => path !== CHATGPT && !path.startsWith(join(PLUGIN, 'tests')));
  assert.ok(shipped.includes(CLAUDE));
  for (const path of shipped) assert.equal(/chatgpt/i.test(readFileSync(path, 'utf8')), false, path);
  // The one place that reads the folder names the Claude file, and never lists what is in it.
  const readers = shipped.filter((path) => /['"`]enhancer\b/.test(readFileSync(path, 'utf8')));
  assert.deepEqual(readers, [join(PLUGIN, 'hooks', 'rules', 'enhance.mjs')]);
  assert.equal(/readdir/.test(readFileSync(readers[0], 'utf8')), false);
  assert.ok(existsSync(CHATGPT));
  const title = readFileSync(CHATGPT, 'utf8').match(/^# .+$/m)[0];
  assert.equal(output(send(tmp())).hookSpecificOutput.additionalContext.includes(title), false);
});
