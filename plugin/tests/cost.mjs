#!/usr/bin/env node
// The cost test (hooks spec 7): time the dispatcher per registered event and fail when a
// tool-call event's median reaches the budget. Run it when this Mac is not under load.
//   node plugin/tests/cost.mjs [--budget <ms>] [--runs <n>]
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { DISPATCH, fixture, gitRepo, tmp, write, env, SESSION } from './helpers.mjs';

const { values } = parseArgs({ options: { budget: { type: 'string', default: '60' }, runs: { type: 'string', default: '200' } } });
const budget = Number(values.budget);
const runs = Number(values.runs);

const repo = gitRepo();
const home = tmp();
write(join(repo, '.serena', 'memories', 'ad', 'handoff', 'main.md'), 'Next: nothing.\n');
const transcript = join(import.meta.dirname, 'fixtures', 'transcript', 'session.jsonl');
const at = { session_id: SESSION, cwd: repo, transcript_path: transcript };
const edit = fixture('PostToolUse/edit.json');

// [label, dispatcher arguments, event, counts against the per-call budget]
const CASES = [
  ['PreToolUse Bash (ls)', ['PreToolUse'], { ...fixture('PreToolUse/bash.json'), ...at, tool_input: { command: 'ls -la' } }, true],
  ['PreToolUse Bash (git push)', ['PreToolUse'], { ...fixture('PreToolUse/bash.json'), ...at, tool_input: { command: 'git push origin feat/x' } }, true],
  ['PostToolUse Edit', ['PostToolUse'], { ...edit, ...at, tool_input: { ...edit.tool_input, file_path: join(repo, 'src', 'a.ts') } }, true],
  ['PostToolUse Bash (npm test)', ['PostToolUse'], { ...fixture('PostToolUse/bash-exit0.json'), ...at, tool_input: { command: 'npm test' } }, true],
  ['PostToolUseFailure Bash', ['PostToolUseFailure'], { ...fixture('PostToolUseFailure/bash-exit1.json'), ...at, tool_input: { command: 'npm test' } }, true],
  ['SessionStart startup', ['SessionStart'], { ...fixture('SessionStart/startup.json'), ...at }, false],
  ['UserPromptExpansion', ['UserPromptExpansion'], { ...fixture('verb/user-prompt-expansion.json'), ...at }, false],
  ['UserPromptSubmit (an answer)', ['UserPromptSubmit'], { session_id: SESSION, cwd: repo, transcript_path: transcript, hook_event_name: 'UserPromptSubmit', prompt: 'go on' }, false],
  ['UserPromptSubmit (tell, enhance)', ['UserPromptSubmit'], { session_id: SESSION, cwd: repo, transcript_path: transcript, hook_event_name: 'UserPromptSubmit', prompt: 'Build me something that tracks my invoices.' }, false],
  ['Stop enhance, verify, tell', ['Stop', 'enhance', 'verify', 'tell'], { ...fixture('Stop/stop.json'), ...at }, false],
  ['Stop save, learn', ['Stop', 'save', 'learn'], { ...fixture('Stop/stop.json'), ...at }, false],
  // The learn rule is on in both. It starts the worker, detached, unless one is still going for
  // this session. The worker finds no signal in the fixture transcript and makes no call.
  ['SessionEnd (save, learn)', ['SessionEnd'], { ...fixture('SessionEnd/end.json'), ...at }, false],
  ['PreCompact (learn)', ['PreCompact'], { ...fixture('PreCompact/manual.json'), ...at }, false],
];

function median(nodeArgs, input) {
  const times = [];
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    const r = spawnSync(process.execPath, nodeArgs, { input, env: env(home, { AGENTICDADDY_LEARN_WAIT_MS: '0' }) });
    times.push(performance.now() - started);
    if (r.status !== 0) throw new Error(`node ${nodeArgs.join(' ')} exited ${r.status}: ${r.stderr}`);
  }
  return times.sort((a, b) => a - b)[Math.floor(times.length / 2)];
}

let failed = false;
console.log(`budget ${budget} ms per tool call, ${runs} runs each, node ${process.version}`);
// A bare Node start, for reading the numbers below: it is the floor on this machine right now.
console.log(`     ${median(['-e', '0'], '').toFixed(1).padStart(6)} ms  bare node start (no budget)`);
for (const [label, args, input, budgeted] of CASES) {
  const ms = median([DISPATCH, ...args], JSON.stringify(input));
  const over = budgeted && ms >= budget;
  failed ||= over;
  console.log(`${over ? 'FAIL' : 'ok  '} ${ms.toFixed(1).padStart(6)} ms  ${label}${budgeted ? '' : '  (not a tool call, no budget)'}`);
}
// No worker outlives this script: the last one removes the session's lock as it ends.
const lock = join(home, '.claude', 'agenticdaddy', 'state', `${SESSION}.learn.lock`);
for (let waited = 0; existsSync(lock) && waited < 5000; waited += 50) await sleep(50);
await sleep(200);
process.exit(failed ? 1 : 0);
