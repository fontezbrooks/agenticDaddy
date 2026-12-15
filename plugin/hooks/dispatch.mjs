#!/usr/bin/env node
// One process per hook event: node dispatch.mjs <event> [rule ...]
// Reads the event JSON on standard input, runs the rules that are switched on for the
// event, and prints at most one result. Only the rules for this event are imported.
// The first rule with an output ends the run: at a Stop, a notice waits when verify blocks.
// On a prompt the outputs are joined: a field each, and the texts for Claude one after the other.
//
// Fail open: a rule that throws allows the call with no output. The one exception is
// guard, the safety rule: if its input can't be parsed, the call is denied.
import { readFileSync } from 'node:fs';
import { rulesFor } from './lib/flags.mjs';

const [event, ...only] = process.argv.slice(2);
const rules = rulesFor(event, process.env, only);
const isJoined = event === 'UserPromptSubmit';

const denyUnparsed = () => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: 'agenticDaddy guard could not read this tool call, so it was not run. Retry the command. If it keeps happening, set AGENTICDADDY_DISABLED=guard for this run and report it.',
  },
});

function print(output) {
  if (output === undefined || output === null || output === '') return;
  process.stdout.write(typeof output === 'string' ? output : JSON.stringify(output));
}

const join = (before, output) => {
  const texts = [before, output].map((o) => o?.hookSpecificOutput?.additionalContext).filter(Boolean);
  const both = { ...before, ...output };
  return texts.length < 2 ? both : { ...both, hookSpecificOutput: { ...both.hookSpecificOutput, additionalContext: texts.join('\n\n') } };
};

async function main() {
  if (rules.length === 0) return;
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
    if (input === null || typeof input !== 'object') throw new Error('not an object');
  } catch {
    if (rules.includes('guard')) print(denyUnparsed());
    return;
  }
  let joined;
  for (const rule of rules) {
    try {
      const { default: run } = await import(`./rules/${rule}.mjs`);
      const output = await run(input, { event, env: process.env });
      if (output === undefined || output === null || output === '') continue;
      if (!isJoined) return print(output);
      joined = join(joined, output);
    } catch {
      if (rule === 'guard') return print(denyUnparsed());
    }
  }
  print(joined);
}

await main();
