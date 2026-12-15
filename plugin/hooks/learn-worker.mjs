#!/usr/bin/env node
// The learning worker (plugin spec 10.3, hooks spec 5.6):
//   node learn-worker.mjs '<the hook event as JSON>' [--locked]
// The learn rule starts it detached and is gone before it does anything. It reads the part
// of the transcript learning has not read, makes a digest of it with no model, and asks one
// tool-less `claude -p` run whether the digest holds a pattern worth keeping. A pattern gets
// a second look: Node finds the skills and memories it may repeat, and a second tool-less
// run picks a verdict. What is left is written as a draft (drafts.mjs).
// It never writes a skill: a draft becomes one only after a person typed the command.
// It can't block anything: it prints nothing, always exits 0, and every path ends with one
// line in learn.log and the session's lock removed. The log holds no transcript text and no
// reply text.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { root, project } from './lib/state.mjs';
import { join } from 'node:path';
import { gitInfo } from './lib/state.mjs';
import { readFrom, digest, DIGEST_TOTAL } from './lib/transcript.mjs';
import { brief, SCHEMA, secondBrief, secondInput, improvedFields, SECOND_SCHEMA } from './lib/learn-brief.mjs';
import { checkFields, checkAddition, listLearned, readLearn, writeLearn, lockPath, logPath, takeLock, releaseLock, archiveDue, archiveUnused, isVisibleFrom, ORIGIN } from './lib/learned.mjs';
import { writeDraft, waiting, DRAFT_LIMIT, DRAFTS_PER_SESSION } from './lib/drafts.mjs';
import { overlap } from './lib/overlap.mjs';

const started = Date.now();
const env = process.env;
// The cap of a whole run, both calls together. The second look gets what the first left, and
// is not made with less than MIN_SECOND_USD left.
const BUDGET_USD = 0.5;
const MIN_SECOND_USD = 0.05;
// The size of the digest in characters. It is what a run costs: about 2 cents for each 10,000.
// At the most allowed, 180,000, one run was measured at 35 cents, inside the cap.
const DIGEST = { fallback: DIGEST_TOTAL, least: 20000, most: 180000 };
const MIN_PROMPTS_AT_END = 5;
const MIN_TALK_AT_COMPACTION = 2000;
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
function read(ran) {
  if (ran.error) return { failed: `claude could not be started: ${ran.error.code ?? 'error'}` };
  if (ran.timedOut) return { failed: 'timed out' };
  const reply = parse(ran.stdout);
  const cost = typeof reply?.total_cost_usd === 'number' ? reply.total_cost_usd : 0;
  const subtype = typeof reply?.subtype === 'string' && /^[a-z_]{1,40}$/.test(reply.subtype) ? ` (${reply.subtype})` : '';
  if (ran.status !== 0) return { failed: `claude exited ${ran.status}${subtype}`, cost };
  if (reply === undefined || reply === null || typeof reply !== 'object') return { failed: 'the reply is not JSON', cost, isJson: false };
  const answer = reply.structured_output;
  if (answer === null || typeof answer !== 'object') return { failed: `the reply has no structured_output${subtype}`, cost };
  return { answer, cost };
}

const tag = (name) => `${name}-${randomInt(100000, 2 ** 31)}`; // a line in the data can't close a tag it can't know

// The second look (ecc's /learn-eval): what the draft's fields became, the verdict, and what
// a person is told. A second look that can't be made leaves the draft as it was, marked
// "unchecked": the first call was paid for. Returns { drop } when the verdict is to drop.
const unchecked = (answer, why, cost = 0) => ({ fields: answer, verdict: 'unchecked', reason: '', checklist: {}, cost, note: why });
async function secondLook(answer, fields, { event, projectDir, left }) {
  if (left < MIN_SECOND_USD) return unchecked(answer, `the second look was not made: under $${MIN_SECOND_USD.toFixed(2)} of the cap was left`);
  const found = await overlap(fields, { env, cwd: event.cwd, projectDir });
  const name = tag('draft-and-overlap');
  const look = read(await ask(secondBrief({ tag: name }), secondInput({ tag: name, fields, found }), SECOND_SCHEMA, left));
  const cost = look.cost ?? 0;
  if (look.failed) return unchecked(answer, `the second look failed: ${look.failed}`, cost);
  const reply = look.answer;
  if (!SECOND_SCHEMA.properties.verdict.enum.includes(reply.verdict)) return unchecked(answer, 'the second look failed: its verdict is not one of the four', cost);

  const skill = found.skills.find((entry) => entry.label === reply.overlap_skill);
  const memory = found.memories.find((entry) => entry.label === reply.overlap_memory);
  const checklist = { skill: skill?.name ?? '', memory: memory ? `${memory.scope} ${memory.key}` : '', reusable: reply.reusable !== false, specific: reply.specific !== false };
  if (reply.verdict === 'drop') {
    // Built from the checklist: the log never holds a word of the reply.
    const why = skill ? `covered by the skill ${skill.name}` : memory ? `covered by the memory ${memory.key}` : !checklist.reusable ? 'not reusable' : !checklist.specific ? 'not specific' : 'dropped';
    return { drop: `the second look: ${why}`, cost };
  }
  const kept = { fields: answer, verdict: reply.verdict, reason: reply.reason, checklist, cost };
  if (reply.verdict === 'improve') {
    const better = { ...answer, ...improvedFields(reply.improved) };
    return checkFields(better).fields ? { ...kept, fields: better } : { ...kept, verdict: 'save', note: 'the improved fields failed a check' };
  }
  if (reply.verdict === 'absorb') {
    const target = found.skills.find((entry) => entry.label === reply.absorb_into);
    if (target?.editable) {
      if (!checkAddition(reply.addition).text) return { ...kept, verdict: 'save', note: 'the addition failed a check' };
      return { ...kept, absorb: { into: target.path, addition: reply.addition } };
    }
    const why = target ? `Not added to ${target.name}: ${target.kind === 'draft' ? 'it is a draft itself' : 'a plugin\'s files are never changed'}.` : 'Not added to another skill: the one it named was not among those shown.';
    return { ...kept, verdict: 'save', reason: `${why} ${reply.reason ?? ''}` };
  }
  return kept;
}

// What the run came to: { result, name?, cost?, detail?, leftOut?, moved }. `moved` says
// whether the marker goes on: not when the first call itself failed, so the next run tries
// the stretch again, and yes on a draft, on "nothing worth keeping", on a drop and on a
// reply that fails a check, so a bad stretch can't fail for ever.
async function learn(event) {
  const session = event.session_id;
  const stretch = readFrom(event.transcript_path, readLearn(session).offset);
  const digested = digest(stretch.records, { total: digestSize() });
  const isEnd = event.hook_event_name === 'SessionEnd';
  // What a tool returned does not count here: one large file read is no reason for a paid call.
  if (isEnd ? digested.prompts < MIN_PROMPTS_AT_END : digested.talk < MIN_TALK_AT_COMPACTION) return { result: 'short' };
  if (waiting() >= DRAFT_LIMIT) return { result: 'limit', detail: `${DRAFT_LIMIT} drafts are waiting for review` };
  if (readLearn(session).drafted >= DRAFTS_PER_SESSION) return { result: 'limit', detail: `this session already made ${DRAFTS_PER_SESSION} drafts` };

  const git = gitInfo(event.cwd);
  const projectName = project(event.cwd);
  const worktree = git?.root ?? event.cwd;
  const projectDir = git ? join(git.root, '.claude', 'skills') : undefined;
  // The skills this run may name in `updates`: global ones and this project's own.
  const skills = listLearned(env, projectDir).filter((skill) => skill.origin === ORIGIN && isVisibleFrom(skill, projectName));
  mkdirSync(root(), { recursive: true });
  const name = tag('session-digest');
  const first = read(await ask(brief({ tag: name, skills }), `<${name}>\n${digested.text}</${name}>\n`, SCHEMA, BUDGET_USD));
  const done = { leftOut: digested.leftOut, moved: stretch.offset };
  if (first.failed) return first.isJson === false ? { result: 'refused', detail: first.failed, ...done } : { result: 'failed', cost: first.cost, detail: first.failed, leftOut: digested.leftOut };
  if (first.answer.skip === true) return { result: 'skip', cost: first.cost, ...done };
  // A refusal's reason names the field and the rule. It never quotes the reply.
  const checked = checkFields(first.answer);
  if (!checked.fields) return { result: 'refused', cost: first.cost, detail: checked.reason, ...done };

  const looked = await secondLook(first.answer, checked.fields, { event, projectDir, left: BUDGET_USD - first.cost })
    .catch((error) => unchecked(first.answer, `the second look failed: ${error.code ?? error.name}`));
  const cost = first.cost + looked.cost;
  if (looked.drop) return { result: 'drop', cost, detail: looked.drop, ...done };
  const { fields, verdict, reason, checklist, absorb } = looked;
  const written = writeDraft({ fields, verdict, reason, checklist, absorb, session, project: projectName, worktree, by: 'run' }, { env, projectDir });
  if (written.result !== 'draft') return { result: written.result, cost, detail: written.reason, ...done };
  writeLearn(session, { ...readLearn(session), drafted: readLearn(session).drafted + 1 });
  return { result: 'draft', name: written.id, cost, detail: `verdict ${verdict}${looked.note ? `: ${looked.note}` : ''}`, ...done };
}

function log(event, outcome) {
  const line = {
    at: new Date().toISOString(),
    session: event.session_id,
    event: event.hook_event_name,
    trigger: event.trigger ?? event.reason ?? '',
    result: outcome.result,
    name: outcome.name ?? '',
    cost: Math.round((outcome.cost ?? 0) * 10000) / 10000,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    detail: outcome.detail ?? '',
    // What of the stretch did not go into the digest. Never left out without this line.
    ...(outcome.leftOut ? { left_out: outcome.leftOut } : {}),
  };
  mkdirSync(root(), { recursive: true });
  appendFileSync(logPath(), `${JSON.stringify(line)}\n`);
}

// The 90-day rule (plugin spec 10.5), after a run and at most once a day. It reads every
// session record, which a hook must not do on the way to a compaction.
async function tidy() {
  try {
    if (!archiveDue()) return;
    const { readRecords } = await import('../bin/commands/records.mjs');
    archiveUnused(readRecords());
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
    if (outcome.moved !== undefined) writeLearn(event.session_id, { ...readLearn(event.session_id), offset: outcome.moved });
    log(event, outcome);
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
