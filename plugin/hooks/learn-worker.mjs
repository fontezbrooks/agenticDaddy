#!/usr/bin/env node
// The learning worker (plugin spec 10.3, hooks spec 5.6):
//   node learn-worker.mjs '<the hook event as JSON>' [--locked]
// The learn rule starts it detached and is gone before it does anything. It reads the part
// of the transcript learning has not read, cuts it to a digest with no model, asks one
// tool-less `claude -p` run whether the digest holds a pattern worth keeping, and hands the
// reply to saveLearned(), which checks it and writes the skill. Node writes the file, never
// the model.
// It can't block anything: it prints nothing, always exits 0, and every path ends with one
// line in learn.log and the session's lock removed. The log holds no transcript text and no
// reply text.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { root, project } from './lib/state.mjs';
import { rulesFor } from './lib/flags.mjs';
import { readFrom, digest } from './lib/transcript.mjs';
import { brief, SCHEMA } from './lib/learn-brief.mjs';
import { saveLearned, listLearned, readLearn, writeLearn, atLimit, lockPath, logPath, takeLock, releaseLock, archiveDue, archiveUnused, isVisibleFrom, ORIGIN } from './lib/learned.mjs';

const started = Date.now();
const env = process.env;
const BUDGET_USD = '0.50';
const MIN_PROMPTS_AT_END = 5;
const MIN_DIGEST_AT_COMPACTION = 2000;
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

function model() {
  const name = env.AGENTICDADDY_LEARN_MODEL ?? env.CLAUDE_PLUGIN_OPTION_LEARN_MODEL ?? '';
  return MODEL_NAME.test(name) ? name : DEFAULT_MODEL;
}

// One run with no tools, no MCP servers and none of the person's settings. Measured in the
// plan's spikes: without --setting-sources "" a run loads every plugin, rule file and skill
// listing the person has, about 300,000 tokens.
function ask(system, input) {
  const args = [
    '-p', '--model', model(), '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence',
    '--max-budget-usd', BUDGET_USD, '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA), '--system-prompt', system,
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

// What the run came to: { result, name?, cost?, detail?, moved }. `moved` says whether the
// marker goes on (plan, decision 10): not when the run itself failed, so the next run tries
// the stretch again, and yes on a skill, on "nothing worth keeping" and on a reply that
// fails a check, so a bad stretch can't fail for ever.
async function learn(event) {
  const session = event.session_id;
  const read = readFrom(event.transcript_path, readLearn(session).offset);
  const stretch = digest(read.records);
  const isEnd = event.hook_event_name === 'SessionEnd';
  if (isEnd ? stretch.prompts < MIN_PROMPTS_AT_END : stretch.text.length < MIN_DIGEST_AT_COMPACTION) return { result: 'short' };
  if (atLimit(session)) return { result: 'limit' };

  const tag = `session-digest-${randomInt(100000, 2 ** 31)}`; // a line in the transcript can't close a tag it can't know
  // The skills this run may update: global ones and this project's own.
  const projectName = project(event.cwd);
  const skills = listLearned().filter((skill) => skill.origin === ORIGIN && isVisibleFrom(skill, projectName));
  mkdirSync(root(), { recursive: true });
  const ran = await ask(brief({ tag, skills }), `<${tag}>\n${stretch.text}</${tag}>\n`);

  if (ran.error) return { result: 'failed', detail: `claude could not be started: ${ran.error.code ?? 'error'}` };
  if (ran.timedOut) return { result: 'failed', detail: 'timed out' };
  const reply = parse(ran.stdout);
  const cost = typeof reply?.total_cost_usd === 'number' ? reply.total_cost_usd : undefined;
  const subtype = typeof reply?.subtype === 'string' && /^[a-z_]{1,40}$/.test(reply.subtype) ? ` (${reply.subtype})` : '';
  if (ran.status !== 0) return { result: 'failed', cost, detail: `claude exited ${ran.status}${subtype}` };
  if (reply === undefined || reply === null || typeof reply !== 'object') return { result: 'refused', detail: 'the reply is not JSON', moved: read.offset };
  const answer = reply.structured_output;
  if (answer === null || typeof answer !== 'object') return { result: 'failed', cost, detail: `the reply has no structured_output${subtype}` };
  if (answer.skip === true) return { result: 'skip', cost, moved: read.offset };

  const saved = saveLearned(answer, { session, project: projectName });
  if (saved.result === 'busy') return { result: 'busy', cost };
  // A refusal's reason names the field and the rule. It never quotes the reply.
  if (saved.result === 'refused') return { result: 'refused', cost, detail: saved.reason, moved: read.offset };
  return { result: saved.result, name: saved.name, cost, moved: read.offset };
}

function log(event, outcome) {
  const line = {
    at: new Date().toISOString(),
    session: event.session_id,
    event: event.hook_event_name,
    trigger: event.trigger ?? event.reason ?? '',
    result: outcome.result,
    name: outcome.name ?? '',
    cost: outcome.cost ?? 0,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    detail: outcome.detail ?? '',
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
    const { default: save } = await import('./rules/save.mjs');
    save(event, { env, event: 'SessionEnd' });
  } catch {
    // the skill is written and announced; the record keeps what it had
  }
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
  }, WAIT_MS + TIMEOUT_MS + HARD_STOP_MS).unref();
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
    if (outcome.name && event.hook_event_name === 'SessionEnd') await recordAgain(event);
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
