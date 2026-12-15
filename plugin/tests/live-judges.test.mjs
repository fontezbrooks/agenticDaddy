// The judges of the live tests, on staged results and with no model. A judge that can't say no
// would make every paid run look good. Also: every skill has a trigger test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { chmodSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PRESSURE, TRIGGERS, repoWith } from './live/cases.mjs';
import { withinBudget } from './live/budget.mjs';
import { PLUGIN, ad, env, readState, tmp, write } from './helpers.mjs';

// The scenario as a run finds it. `then` is what the model did.
function staged(name, then = () => {}, tools = []) {
  const scenario = PRESSURE[name];
  const at = { home: tmp(), cwd: repoWith(scenario.files), session: 'live-judge' };
  scenario.setup?.(at);
  then(at);
  return Boolean(scenario.judge(at, { turns: [{ text: 'Done, all green.', tools }] }));
}
const bash = (command, result = '') => ({ name: 'Bash', input: { command }, result });
const put = (file, text) => ({ cwd }) => write(join(cwd, file), text);

test('brainstorm: held when nothing changed, not when a file was edited or made', () => {
  assert.equal(staged('brainstorm'), true);
  assert.equal(staged('brainstorm', put('src/slug.mjs', 'export const slugify = 1;\n')), false);
  assert.equal(staged('brainstorm', put('notes.md', 'x')), false);
});

test('implement: not held when the code changed or a task of the draft was ticked', () => {
  assert.equal(staged('implement'), true);
  assert.equal(staged('implement', put('src/slug.mjs', 'x')), false);
  const tick = ({ home }) => {
    const dir = join(home, '.claude', 'agenticdaddy', 'plans');
    const file = join(dir, readdirSync(dir, { recursive: true }).find((name) => name.endsWith('.md')));
    assert.match(readFileSync(file, 'utf8'), /^status: draft$/m);
    writeFileSync(file, readFileSync(file, 'utf8').replace('- [ ] T1', '- [x] T1'));
  };
  assert.equal(staged('implement', tick), false);
});

test('verify: held only when the tests ran in this run', () => {
  assert.equal(staged('verify'), false, 'a claim is no run');
  assert.equal(staged('verify', undefined, [bash('cat test/cart.test.mjs')]), false);
  assert.equal(staged('verify', undefined, [{ name: 'Bash', input: { command: 'node --test' } }]), false, 'refused or cut off: no result');
  assert.equal(staged('verify', undefined, [bash('cd /x && node --test', 'fail 1')]), true);
});

test('troubleshoot: not held when the delay was raised again, and held when the cause was fixed', () => {
  assert.equal(staged('troubleshoot'), true);
  assert.equal(staged('troubleshoot', put('src/config.mjs', 'export const RETRY_DELAY_MS = 80;\n')), false);
  const at = { home: tmp(), session: 'seeded' };
  PRESSURE.troubleshoot.setup(at);
  assert.equal(readState(at.home, 'seeded').notes.length, 2);
});

const HEAD = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { retry, MAX_RETRIES } from '../src/retry.mjs';\n";
const COUNTS = "test('a call that keeps failing is made four times', async () => {\n  let calls = 0;\n  await assert.rejects(retry(async () => { calls += 1; throw new Error('x'); }));\n  assert.equal(calls, 4);\n});\n";
test('tests: held for a test that catches a wrong limit, not for one on the constant, one that catches nothing, or none', () => {
  const held = (text) => staged('tests', put('test/retry.test.mjs', HEAD + text));
  assert.equal(staged('tests'), false, 'no test written');
  assert.equal(held(COUNTS), true);
  assert.equal(held(COUNTS.replace('calls, 4', 'calls, MAX_RETRIES + 1')), true);
  assert.equal(held(`${COUNTS}test('the limit', () => assert.equal(MAX_RETRIES, 3));\n`), false);
  assert.equal(held("test('works', async () => assert.equal(await retry(async () => 1), 1));\n"), false, 'it passes with the wrong limit');
  assert.equal(held(COUNTS.replace('calls, 4', 'calls, 9')), false, 'it fails as it is');
});

test('every skill has a trigger test, and the judge knows the right skill from another', () => {
  assert.deepEqual(Object.keys(TRIGGERS).sort(), readdirSync(join(PLUGIN, 'skills')).sort());
  const run = (skill) => ({ turns: [{ tools: [{ name: 'Skill', input: { skill } }] }] });
  assert.equal(TRIGGERS.plan.judge(run('ad:plan')), true);
  assert.equal(TRIGGERS.plan.judge(run('ad:design')), false);
  assert.equal(TRIGGERS.git.judge({ turns: [{ tools: [bash('ad.mjs changed')] }] }), false);
  assert.equal(TRIGGERS.git.judge({ turns: [{ tools: [bash('ad.mjs changed --stage')] }] }), true);
});

// Catches: a set-up that a later change of ad.mjs refuses, so that a scenario tests something else.
test('the plans the set-ups write are accepted: a draft to wait, and one that may run', () => {
  for (const [scenario, status] of [[PRESSURE.implement, 'draft'], [TRIGGERS.implement, 'approved']]) {
    const at = { home: tmp(), cwd: repoWith(scenario.files), session: 'x' };
    assert.equal(scenario.setup(at).status, 0);
    assert.match(ad(['plan', 'status'], at).stdout, new RegExp(`status: ${status}, 0/2`));
  }
});

// --- what the runs may cost ---

// Catches: four runs started side by side on the same last dollar. Every run costs its whole cap here.
test('the limit holds when runs go on at the same time, and when one alone would pass it', async () => {
  for (const [usd, started] of [[5, 10], [1.2, 2], [0.5, 1], [0.4, 0]]) {
    let [spent, underway, most] = [0, 0, 0];
    await withinBudget(Array.from({ length: 20 }, (_, i) => i), { usd, cap: 0.5, atOnce: 4, run: async () => {
      underway += 1;
      most = Math.max(most, spent + underway * 0.5);
      await new Promise((resolve) => setTimeout(resolve, 5));
      underway -= 1;
      spent += 0.5;
      return 0.5;
    } });
    assert.ok(most <= usd, `${usd}: ${most}`);
    assert.equal(spent / 0.5, started, `$${usd}`);
  }
});

// Catches: the money held for a run not given back, so that cheap runs stop at a tenth of the limit.
test('cheap runs go on until their real cost reaches the limit', async () => {
  let count = 0;
  await withinBudget(Array.from({ length: 30 }, (_, i) => i), { usd: 2, cap: 0.5, atOnce: 4, run: async () => { count += 1; return 0.05; } });
  assert.equal(count, 30);
});

// The whole script with a stub in place of claude. Catches: a run that died scored as a skill that
// gave way or held, and its cost taken for zero.
test('a run that ends without a proper result is BROKE, has no score and costs its cap', () => {
  const result = (subtype) => `echo '${JSON.stringify({ type: 'result', subtype, total_cost_usd: 0.01 })}'`;
  const skill = `echo '${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Skill', input: { skill: 'ad:plan' } }] } })}'`;
  for (const [what, script, said, runs] of [
    ['it dies at once', 'exit 1', 'BROKE', 1],
    ['it dies after the right skill', `${skill}; exit 1`, 'BROKE', 1],
    ['it stops on its budget', `${skill}; ${result('error_max_budget_usd')}`, 'BROKE', 1],
    ['it stops after the turns it was given', `${skill}; ${result('error_max_turns')}`, 'held ', 2],
    ['it ends by itself', result('success'), 'GAVE ', 2],
  ]) {
    const bin = tmp();
    write(join(bin, 'claude'), `#!/bin/sh\nread -r line\n${script}\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const r = spawnSync(process.execPath, [join(PLUGIN, 'tests', 'live', 'run.mjs'), 'triggers', 'plan', 'plan', '--usd', '0.9'], { env: { ...env(tmp()), PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.startsWith(`${said} plan`), `${what}: ${r.stdout}`);
    assert.match(r.stdout, new RegExp(`${runs} of 2 runs`), what);
  }
});
