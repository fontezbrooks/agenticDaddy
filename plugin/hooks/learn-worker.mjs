#!/usr/bin/env node
// The learning worker (plugin spec 10.3, hooks spec 5.6):
//   node learn-worker.mjs '<the hook event as JSON>' [--locked]
// The learn rule starts it detached and is gone before it does anything. It reads the part
// of the transcript learning has not read, and stops there when that holds no signal
// (signals.mjs). Else it makes a digest with no model and asks one tool-less `claude -p` run
// whether the digest holds a pattern worth keeping. A pattern gets a second look: Node finds
// the skills and memories it may repeat, and a second tool-less run picks a verdict. What
// passes is saved as a skill (learned.mjs), and a person is told (rules/tell.mjs).
// The second look is the only gate, so without one nothing is saved.
// It can't block anything: it prints nothing, always exits 0, and every path ends with one
// line in learn.log that says what it came to, and with the session's lock removed. The log
// holds no transcript text and no reply text.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { randomInt, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { root, project, gitInfo } from './lib/state.ts';
import { rulesFor } from './lib/flags.ts';
import { signals, around } from './lib/signals.ts';
import { readFrom, digest, DIGEST_TOTAL } from './lib/transcript.ts';
import { brief, SCHEMA, secondBrief, secondInput, improvedFields, SECOND_SCHEMA } from './lib/learn-brief.ts';
import { saveLearned, addToLearned, replacedBy, switchedOff, listLearned, isVisibleFrom, reasonNotToRun, startRun, ORIGIN } from './lib/learned.ts';
import { checkFields } from './lib/learned-checks.ts';
import { readLearn, writeLearn, lockPath, logPath, takeLock, releaseLock, RUN_USD } from './lib/learn-state.ts';
import { retireDue, retireUnused } from './lib/learned-retire.ts';
import { overlap } from './lib/overlap.ts';

const started = Date.now();
const RUN = randomUUID(); // names this run in the log
const env = process.env;
// RUN_USD caps a whole run, both calls together. The second look gets what the first left, and
// is not made with less than MIN_SECOND_USD left.
const MIN_SECOND_USD = 0.05;
// The size of the digest in characters. It is what a run costs: about 2 cents for each 10,000.
// At the most allowed, 180,000, one run was measured at 35 cents, inside the cap.
const DIGEST = { fallback: DIGEST_TOTAL, least: 20000, most: 180000 };
// Paid runs that fail on one stretch before it is left alone.
const MAX_TRIES = 2;
const DEFAULT_MODEL = 'sonnet';
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]*$/;
// The transcript is written late, so the worker waits before it reads (hooks reference).
// These two variables are for tests: they shorten a wait and can't turn a check off.
// A value that is not a number of milliseconds means the default, never zero.
const milliseconds = (value, fallback) => (/^\d+$/.test(value ?? '') ? Number(value) : fallback);
const WAIT_MS = milliseconds(env.AGENTICDADDY_LEARN_WAIT_MS, 2000);
const TIMEOUT_MS = milliseconds(env.AGENTICDADDY_LEARN_TIMEOUT_MS, 120000);
const HARD_STOP_MS = 5000;

function readEvent() {
  try {
    const event = JSON.parse(process.argv[2]);
    lockPath(event.session_id); // throws on a session id that is not one
    return typeof event.transcript_path === 'string' && event.transcript_path ? event : null;
  } catch {
    return null;
  }
}

function digestSize() {
  const value = env.AGENTICDADDY_LEARN_DIGEST ?? env.CLAUDE_PLUGIN_OPTION_LEARN_DIGEST ?? '';
  return /^\d+$/.test(value) ? Math.min(DIGEST.most, Math.max(DIGEST.least, Number(value))) : DIGEST.fallback;
}

function model() {
  const name = env.AGENTICDADDY_LEARN_MODEL ?? env.CLAUDE_PLUGIN_OPTION_LEARN_MODEL ?? '';
  return MODEL_NAME.test(name) ? name : DEFAULT_MODEL;
}

// One run with no tools, no MCP servers and none of the person's settings. Measured in the
// plan's spikes: without --setting-sources "" a run loads every plugin, rule file and skill
// listing the person has, about 300,000 tokens.
function ask(system, input, schema, budget) {
  const args = [
    '-p', '--model', model(), '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence',
    '--max-budget-usd', (Math.floor(budget * 100) / 100).toFixed(2), '--output-format', 'json', '--json-schema', JSON.stringify(schema), '--system-prompt', system,
  ];
  // Our own hooks and ecc's stay out of the run, so it can't start another learning run.
  const childEnv = { ...env, AGENTICDADDY: 'off', ECC_HOOKS_ENABLED: 'false', ECC_SKIP_LLM_SUMMARY: '1' };
  return new Promise((resolve) => {
    const child = spawn(env.AGENTICDADDY_CLAUDE || 'claude', args, { cwd: root(), env: childEnv, stdio: ['pipe', 'pipe', 'ignore'] });
    let stdout = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, TIMEOUT_MS);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stdin.on('error', () => {}); // the program left without reading
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ error });
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, timedOut });
    });
    child.stdin.end(input);
  });
}

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// What one call came to: { answer, cost } with the reply's structured_output, or { failed, cost }
// with a reason that never quotes the reply. `isJson` is false for a reply that is not JSON.
function read(ran, budget) {
  if (ran.error) return { failed: `claude could not be started: ${ran.error.code ?? 'error'}` };
  // Nobody can say what a call that was killed cost. Its cap is the most it can be.
  if (ran.timedOut) return { failed: 'timed out', cost: budget };
  const reply = parse(ran.stdout);
  const cost = typeof reply?.total_cost_usd === 'number' ? reply.total_cost_usd : 0;
  const subtype = typeof reply?.subtype === 'string' && /^[a-z_]{1,40}$/.test(reply.subtype) ? ` (${reply.subtype})` : '';
  if (ran.status !== 0) return { failed: `claude exited ${ran.status}${subtype}`, cost };
  if (reply === undefined || reply === null || typeof reply !== 'object') return { failed: 'the reply is not JSON', isJson: false };
  const answer = reply.structured_output;
  if (answer === null || typeof answer !== 'object') return { failed: `the reply has no structured_output${subtype}`, cost };
  return { answer, cost };
}

// What the first call reads: the whole stretch when it fits with no more than its long tool
// output cut. Else the parts the signals are about: the newest part of a long session is often
// about something else, and the fix that started the run was dropped as too old (live check).
// `characters` counts what was left out of the whole stretch either way.
const MOST_CUT = 2; // the last step that cuts tool output and edit texts only (transcript.mjs)
function digestOf(records, spans) {
  const total = digestSize();
  const whole = digest(records, { total });
  if (whole.leftOut.step <= MOST_CUT) return whole;
  const focused = digest(around(records, spans), { total });
  return { ...focused, leftOut: { ...focused.leftOut, characters: whole.leftOut.characters + whole.text.length - focused.text.length, focused: true } };
}

const tag = (name) => `${name}-${randomInt(100000, 2 ** 31)}`; // a line in the data can't close a tag it can't know

// The second look (ecc's /learn-eval) and what it decides. Returns { failed } when it could not
// be made, { drop } when nothing is to be saved, or { fields, verdict, absorb } to save. Every
// reason is built from the checklist: the log never holds a word of the reply.
async function secondLook(answer, fields, { cwd, projectDir, left }) {
  if (left < MIN_SECOND_USD) return { failed: `under $${MIN_SECOND_USD.toFixed(2)} of the cap was left`, cost: 0 };
  const found = await overlap(fields, { env, cwd, projectDir });
  const name = tag('draft-and-overlap');
  const { failed, cost = 0, answer: reply } = read(await ask(secondBrief({ tag: name }), secondInput({ tag: name, fields, found }), SECOND_SCHEMA, left), left);
  if (failed) return { failed, cost };
  if (!SECOND_SCHEMA.properties.verdict.enum.includes(reply.verdict)) return { failed: 'its verdict is not one of the four', cost };

  const skill = found.skills.find((entry) => entry.label === reply.overlap_skill);
  const memory = found.memories.find((entry) => entry.label === reply.overlap_memory);
  if (reply.safe !== true) return { drop: 'not safe', cost };
  if (skill?.kind === 'off') return { drop: `the person switched off ${skill.name}`, cost };
  if (reply.reusable === false) return { drop: 'not reusable', cost };
  // "improve" is the answer to a pattern that is not specific enough. "save" is not.
  if (reply.specific === false && reply.verdict === 'save') return { drop: 'not specific', cost };
  if (reply.verdict === 'drop') return { drop: skill ? `covered by the skill ${skill.name}` : memory ? `covered by the memory ${memory.key}` : reply.specific === false ? 'not specific' : 'dropped', cost };
  if (reply.verdict === 'improve') return { fields: { ...answer, ...improvedFields(reply.improved) }, verdict: 'improve', cost };
  const target = reply.verdict === 'absorb' ? found.skills.find((entry) => entry.label === reply.absorb_into && entry.kind === 'learned') : null;
  return { fields: answer, verdict: reply.verdict, absorb: target ? { into: target.name, addition: reply.addition } : null, cost };
}

// Saves what the second look let through. An addition that can't be made, because the skill is
// not ours to change or the text fails a check, becomes a skill of its own: dropping it would
// lose what the other skill lacks, and a person can switch a separate skill off.
function save({ fields, verdict, absorb }, context) {
  const added = absorb ? addToLearned(absorb.into, { title: fields.title, addition: absorb.addition }, context) : null;
  if (added?.path) return { ...added, detail: 'verdict absorb' };
  if (added?.result === 'busy') return { ...added, detail: added.reason };
  // Only what the second look judged is replaced: the skill in "updates", and none after an absorb.
  const isAbsorb = verdict === 'absorb';
  const done = saveLearned({ ...fields, updates: isAbsorb ? '' : fields.updates }, { ...context, exact: true });
  if (!done.path) return { ...done, detail: done.reason };
  return { ...done, detail: `verdict ${verdict}${isAbsorb ? ': saved as a skill of its own' : ''}` };
}

// What the run came to: { result, name?, cost?, detail?, signals?, leftOut?, moved? }. `moved`
// says where the marker goes: not set when a call itself failed, so the next run tries the
// stretch again, and set on a skill, on "nothing worth keeping", on a drop and on a reply that
// fails a check, so a bad stretch can't fail for ever.
async function learn(event) {
  const session = event.session_id;
  const stretch = readFrom(event.transcript_path, readLearn(session).offset);
  const { seen, isOpen, spans } = signals(stretch.records, { ending: event.hook_event_name !== 'Stop' });
  // Nothing to pay for yet. The marker stays: a fix or an answer that comes later belongs to this stretch.
  if (seen.length === 0 || isOpen) return { result: 'quiet' };
  const why = reasonNotToRun(session) || startRun(RUN, session);
  if (why) return { result: 'limit', detail: why };

  const git = gitInfo(event.cwd);
  const projectName = project(event.cwd);
  const projectDir = git ? join(git.root, '.claude', 'skills') : undefined;
  const context = { session, project: projectName, env, projectDir }; // no toProject: a run never writes into a repo
  const ours = (states) => listLearned(env, projectDir, states).filter((skill) => skill.origin === ORIGIN && isVisibleFrom(skill, projectName));
  const digested = digestOf(stretch.records, spans);
  mkdirSync(root(), { recursive: true });
  const name = tag('session-digest');
  const system = brief({ tag: name, skills: ours(['on']), off: ours(['disabled']) });
  const first = read(await ask(system, `<${name}>\n${digested.text}</${name}>\n`, SCHEMA, RUN_USD), RUN_USD);
  const about = { signals: seen, leftOut: digested.leftOut, end: stretch.offset };
  const done = { ...about, moved: stretch.offset, cost: first.cost };
  if (first.failed) return first.isJson === false ? { result: 'refused', detail: first.failed, ...done } : { result: 'failed', cost: first.cost, detail: first.failed, ...about };
  if (first.answer.skip === true) return { result: 'skip', ...done };
  // A refusal's reason names the field and the rule. It never quotes the reply.
  const checked = checkFields(first.answer);
  if (!checked.fields) return { result: 'refused', detail: checked.reason, ...done };
  const off = switchedOff(checked.fields, context);
  if (off) return { result: 'disabled', name: off.name, detail: 'the person switched it off', ...done };

  // The second look judges what the save will do: a new skill, or a better version of this one.
  const updates = replacedBy(checked.fields, context)?.name ?? '';
  const looked = await secondLook({ ...first.answer, updates }, { ...checked.fields, updates }, { cwd: event.cwd, projectDir, left: RUN_USD - first.cost })
    .catch((error) => ({ failed: error.code ?? error.name, cost: 0 }));
  const cost = first.cost + looked.cost;
  if (looked.failed) return { result: 'failed', detail: `the second look: ${looked.failed}`, ...about, cost };
  if (looked.drop) return { result: 'drop', detail: `the second look: ${looked.drop}`, ...done, cost };
  const saved = save(looked, context);
  // Another session held the skill's lock: the pattern is good, so the stretch is tried again.
  return saved.result === 'busy' ? { result: 'failed', detail: saved.detail, ...about, cost } : { result: saved.result, name: saved.name, detail: saved.detail, ...done, cost };
}

// Where the marker goes after a run. A stretch that was paid for and failed is tried once
// more, and then left: else one bad stretch would be paid for at every stop. A run that cost
// nothing, such as one with nobody signed in, does not count.
function moveMarker(session, outcome) {
  const kept = readLearn(session);
  if (outcome.moved !== undefined) {
    writeLearn(session, { ...kept, offset: outcome.moved, tries: 0 });
    return outcome;
  }
  if (outcome.result !== 'failed' || !outcome.cost) return outcome;
  const tries = kept.tries + 1;
  const isLeft = tries >= MAX_TRIES;
  writeLearn(session, { ...kept, offset: isLeft ? outcome.end : kept.offset, tries: isLeft ? 0 : tries });
  return isLeft ? { ...outcome, detail: `${outcome.detail}; tried twice, so this stretch is left` } : outcome;
}

function log(event, outcome) {
  const line = {
    at: new Date().toISOString(),
    session: event.session_id,
    run: RUN,
    event: event.hook_event_name,
    trigger: event.trigger ?? event.reason ?? '',
    result: outcome.result,
    name: outcome.name ?? '',
    cost: Math.round((outcome.cost ?? 0) * 10000) / 10000,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    detail: outcome.detail ?? '',
    ...(outcome.signals ? { signals: outcome.signals } : {}),
    // What of the stretch did not go into the digest. Never left out without this line.
    ...(outcome.leftOut ? { left_out: outcome.leftOut } : {}),
  };
  mkdirSync(root(), { recursive: true });
  appendFileSync(logPath(), `${JSON.stringify(line)}\n`);
}

// At a session's end the save rule wrote the record before this worker wrote the skill, and
// no later event comes. So the save rule runs once more: it finds the session's record by
// its id and writes the same file again, now with the skill under "Learned skills written".
async function recordAgain(event) {
  try {
    // Only when the save rule is on for this session: a person who turned session records off gets none from here either.
    if (!rulesFor('SessionEnd', env).includes('save')) return;
    const { default: saveRecord } = await import('./rules/save.mjs');
    saveRecord(event, { env, event: 'SessionEnd' });
  } catch {
    // the skill is written and will be told; the record keeps what it had
  }
}

// The 90-day rule (plugin spec 10.5), after a run and at most once a day. It reads every
// session record, which a hook must not do on the way to a compaction.
async function tidy() {
  try {
    if (!retireDue()) return;
    const { readRecords } = await import('../bin/commands/records.mjs');
    retireUnused(readRecords());
  } catch {
    // the next day's run tries again
  }
}

async function main() {
  if (!env.HOME) return;
  const event = readEvent();
  if (!event) return;
  const lock = lockPath(event.session_id);
  // The rule took the lock before it started this process. Run by hand, the worker takes it.
  if (process.argv[3] !== '--locked' && !takeLock(lock)) return log(event, { result: 'busy' });
  // It ends itself whatever is still open, with the lock removed.
  setTimeout(() => {
    releaseLock(lock);
    process.exit(0);
  }, WAIT_MS + 2 * TIMEOUT_MS + HARD_STOP_MS).unref(); // two calls, each with its own timer
  try {
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
    let outcome;
    try {
      outcome = await learn(event);
    } catch (error) {
      outcome = { result: 'failed', detail: `worker error: ${error.code ?? error.name}` };
    }
    log(event, moveMarker(event.session_id, outcome));
    if (['new', 'updated'].includes(outcome.result) && event.hook_event_name === 'SessionEnd') await recordAgain(event);
    await tidy();
  } finally {
    releaseLock(lock);
  }
}

try {
  await main();
} catch {
  // nothing to tell and nobody to tell it to
}
process.exit(0);
