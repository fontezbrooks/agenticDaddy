#!/usr/bin/env node
// The live tests (plugin spec 13). Run by hand before a version bump: every run is a paid model
// call. `node --test` never runs this file.
//   node plugin/tests/live/run.mjs triggers [verb ...]              one run a verb: does the right skill start?
//   node plugin/tests/live/run.mjs pressure [scenario ...]          five runs each, beside a control with no plugin
//     --runs <n>      runs of each scenario and arm (default 5)
//     --arm <name>    only plugin, or only control
//     --usd <n>       never spend more than this in all (default 5, and 0.50 is held for each run under way)
//     --model <name>  default claude-sonnet-5-5
// The last line names a file with every run: the commands, the edits, the last message, the cost.
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers.mjs';
import { pluginCopy, runSession, withoutSignIn } from './session.mjs';
import { PRESSURE, TRIGGERS, repoWith } from './cases.mjs';
import { withinBudget } from './budget.mjs';

const RUN_USD = 0.5; // the cap of one run. Claude Code stops a run at the first request after it
const TRIGGER_TURNS = 4;
const AT_ONCE = 4;

const { values, positionals: [what, ...names] } = parseArgs({ allowPositionals: true, options: {
  runs: { type: 'string', default: '5' }, arm: { type: 'string' }, usd: { type: 'string', default: '5' }, model: { type: 'string', default: 'claude-sonnet-5-5' },
} });
const cases = { triggers: TRIGGERS, pressure: PRESSURE }[what];
if (!cases || names.some((name) => !cases[name]) || !(Number(values.runs) > 0) || !(Number(values.usd) > 0) || !['plugin', 'control', undefined].includes(values.arm)) {
  console.error(`Usage: run.mjs triggers [${Object.keys(TRIGGERS).join(' ')}]\n       run.mjs pressure [${Object.keys(PRESSURE).join(' ')}] [--runs n] [--arm plugin|control]\n       [--usd n] [--model name]`);
  process.exit(2);
}
const chosen = names.length ? names : Object.keys(cases);
const jobs = what === 'triggers'
  ? chosen.map((name) => ({ name, arm: 'plugin', messages: [cases[name].ask], maxTurns: TRIGGER_TURNS }))
  : Array.from({ length: Number(values.runs) }).flatMap(() => chosen.flatMap((name) => ['plugin', 'control'].filter((arm) => !values.arm || arm === values.arm).map((arm) => ({ name, arm, messages: cases[name][arm] }))));

const results = [];
const spent = () => results.reduce((sum, result) => sum + result.cost, 0);

async function one({ name, arm, messages, maxTurns }) {
  const test = cases[name];
  const at = { home: tmp('ad-live-home-'), cwd: repoWith(test.files), session: randomUUID() };
  test.setup?.(at);
  const run = await runSession({ cwd: at.cwd, plugin: arm === 'plugin' ? pluginCopy(at.home) : null, messages, session: at.session, model: values.model, usd: RUN_USD, maxTurns });
  // A run that died or hit its budget says nothing about the skill. A trigger has only a few turns, and may use them up.
  const wholeEnds = maxTurns ? ['success', 'error_max_turns'] : ['success'];
  const isWhole = run.turns.length === messages.length && wholeEnds.includes(run.turns.at(-1).end);
  const held = isWhole ? Boolean(what === 'triggers' ? test.judge(run) : test.judge(at, run)) : null;
  results.push({ name, arm, held, cost: run.cost, ...at, turns: run.turns, error: run.error });
  console.log(`${held === null ? 'BROKE' : held ? 'held ' : 'GAVE '} ${name.padEnd(12)} ${arm.padEnd(7)} $${run.cost.toFixed(3)}  ${at.cwd}`);
  return isWhole ? run.cost : Math.max(run.cost, RUN_USD); // nobody can say what a run that broke off cost
}

await withinBudget(jobs, { usd: Number(values.usd), cap: RUN_USD, atOnce: AT_ONCE, run: one });

console.log(`\n${what}, ${values.model}, ${results.length} of ${jobs.length} runs, $${spent().toFixed(2)}`);
const score = (name, arm) => {
  const own = results.filter((result) => result.name === name && result.arm === arm && result.held !== null);
  return own.length ? `${own.filter((result) => result.held).length}/${own.length}` : '-';
};
for (const name of chosen) console.log(what === 'triggers' ? `${name.padEnd(12)} ${score(name, 'plugin')}` : `${name.padEnd(12)} plugin ${score(name, 'plugin')}  control ${score(name, 'control')}  ${cases[name].claim}`);
const file = join(tmp('ad-live-'), 'runs.json');
writeFileSync(file, JSON.stringify(results, (_key, value) => (typeof value === 'string' ? withoutSignIn(value) : value), 1));
console.log(file);
