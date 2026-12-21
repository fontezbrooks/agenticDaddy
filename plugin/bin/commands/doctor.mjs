// ad.mjs doctor (plugin spec 13): is the plugin installed, and does it work here? One line a
// check, and under each that fails one line that says what to do. It reads and it asks a hook
// one question. It writes nothing, starts no model, and works before the first session.
//   ok    works        FAIL  needs something from you        note  a fact, or nothing to judge yet
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { root } from '../../hooks/lib/state.ts';
import { readLog, logPath, spentThisMonth, monthLimit } from '../../hooks/lib/learn-state.ts';
import { memory } from '../../memory/index.ts';
import { fileStore } from '../../memory/store.ts';
import { context, UsageError, EXIT } from './context.mjs';

const PLUGIN_ROOT = join(import.meta.dirname, '..', '..');
const KEY = 'ad@agenticdaddy';
const INSTALL = 'In a terminal: claude plugin install ad --marketplace fontezbrooks/agenticDaddy. Then start a new session.';
const LEAST_NODE = [22, 18]; // runs a .ts file with no flag
const RUNS = 10;
const FAILURES = 3;
// A look that made no call says nothing about whether the runs work (rules/load.mjs).
const NO_CALL = new Set(['quiet', 'limit', 'busy']);

const ok = (text) => ({ status: 'ok', text });
const note = (text) => ({ status: 'note', text });
const fail = (text, advice) => ({ status: 'FAIL', text, advice });

const tilde = (text) => text.replaceAll(`${process.env.HOME}/`, '~/');
const configDir = () => process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME, '.claude');
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) ?? {};
  } catch {
    return {};
  }
};
const installed = () => readJson(join(configDir(), 'plugins', 'installed_plugins.json')).plugins ?? {};

export function isNewEnough(version) {
  const [major, minor] = version.split('.').map(Number);
  return major > LEAST_NODE[0] || (major === LEAST_NODE[0] && minor >= LEAST_NODE[1]);
}

function node() {
  return isNewEnough(process.versions.node) ? ok(process.version) : fail(`${process.version} is too old, and then every hook is silent.`, `Install Node ${LEAST_NODE.join('.')} or newer.`);
}

function plugin(ctx) {
  const { version } = readJson(join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'));
  const name = `ad ${version}`;
  if (ctx.session) {
    // The load rule writes both when the session starts.
    if (!ctx.state.kind) return fail(`${name}: no hook of it has run in this session.`, `Start a new session. Still the same: /plugin shows whether ad is there and enabled, and AGENTICDADDY=off in the environment switches it off.`);
    const { profile = 'unknown', off = [] } = ctx.state.setup ?? {};
    const observes = profile === 'observe' ? ': guard, verify and the enhancer only write down what they would have done' : '';
    return ok(`${name}, loaded in this session. Profile ${profile}${observes}.${off.length ? ` Off: ${off.join(', ')}.` : ''}`);
  }
  if (!installed()[KEY]) return fail(`${name} is not installed for this user.`, INSTALL);
  if (readJson(join(configDir(), 'settings.json')).enabledPlugins?.[KEY] !== true) return fail(`${name} is installed and not enabled.`, `In Claude Code, type /plugin enable ${KEY}.`);
  return ok(`${name}, installed and enabled. Run this in a session to see whether it loads there.`);
}

// Runs the command hooks.json names, the way Claude Code does, and asks guard about a forced push
// to main. Guard answers that from the words alone: no process, no file, nothing pushed.
function hooks() {
  const advice = 'Run /plugin and install the plugin again. "node" has to be on the PATH Claude Code was started with.';
  const events = readJson(join(PLUGIN_ROOT, 'hooks', 'hooks.json')).hooks ?? {};
  const command = events.PreToolUse?.[0]?.hooks?.[0]?.command;
  if (!command) return fail('hooks.json names no hook for a command.', advice);
  const input = JSON.stringify({ session_id: 'doctor', cwd: PLUGIN_ROOT, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git push --force origin main' } });
  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, AGENTICDADDY: 'on', AGENTICDADDY_PROFILE: 'standard', AGENTICDADDY_DISABLED: '' };
  const r = spawnSync('sh', ['-c', command], { input, env, encoding: 'utf8' });
  // Guard's own reason: when guard is broken the dispatcher denies as well, with another one.
  if (!/guard: A forced push to main/.test(r.stdout ?? '')) return fail(`guard did not answer a test question${r.stderr ? `: ${r.stderr.trim().split('\n').find((l) => /Error/.test(l)) ?? `exit ${r.status}`}` : '.'}`, advice);
  return ok(`${Object.keys(events).length} events registered, and guard denied a forced push to main in a test.`);
}

function stateFolders() {
  const broken = ['state', 'sessions', 'plans'].map((name) => fileStore(join(root(), name)).health()).filter((health) => !health.ok);
  if (broken.length) return fail(tilde(broken.map((health) => health.detail).join('; ')), 'Look at the owner and the rights of that folder. Without it nothing is kept from one session to the next.');
  return ok(`${tilde(root())} ${existsSync(root()) ? 'can be written' : 'is made by the first session'}.`);
}

async function memoryStore() {
  const advice = 'Look at the owner and the rights of that folder, or choose the other backend: the plugin option memory_backend, serena or files.';
  try {
    const store = await memory({ cwd: process.cwd() });
    const { ok: isOk, detail } = await store.health();
    return isOk ? ok(`${store.name}, in ${tilde(store.ownDirs.project)}.`) : fail(`${store.name}: ${detail}`, advice);
  } catch (error) {
    return fail(error.message, advice);
  }
}

// The newest session before this one, by its state file, and the record the save rule made of it.
function lastSession(ctx) {
  const list = (dir) => (existsSync(dir) ? readdirSync(dir) : []);
  const dir = join(root(), 'state');
  const last = list(dir).filter((name) => /^[\w-]+\.json$/.test(name) && name !== `${ctx.session}.json`)
    .map((name) => ({ id: name.slice(0, -5), at: statSync(join(dir, name)).mtimeMs }))
    .sort((a, b) => b.at - a.at)[0];
  if (!last) return note('none yet. A record is written at the end of each turn.');
  const sessions = join(root(), 'sessions');
  const record = list(sessions).flatMap((project) => list(join(sessions, project)).filter((name) => name.endsWith(`-${last.id}.md`)).map((name) => join(sessions, project, name)))[0];
  if (record) return ok(`a record from ${new Date(statSync(record).mtimeMs).toISOString().slice(0, 10)}: ${tilde(record)}`);
  if (readJson(join(dir, `${last.id}.json`)).ended) return fail(`${last.id} ended without a record.`, 'See whether save is switched off: the plugin option disabled, or AGENTICDADDY_DISABLED.');
  return note(`${last.id} has no record yet. It is open, or was closed before its first turn ended.`);
}

const isOnPath = (name) => (process.env.PATH ?? '').split(delimiter).some((dir) => dir && existsSync(join(dir, name)));

function learning() {
  const runs = readLog().filter((entry) => !NO_CALL.has(entry.result)).slice(-RUNS);
  const spent = `$${spentThisMonth().toFixed(2)} of $${monthLimit().toFixed(2)} spent this month.`;
  const newest = runs.slice(-FAILURES);
  if (newest.length === FAILURES && newest.every((entry) => entry.result === 'failed')) {
    return fail(`failed three times in a row: ${newest.at(-1).detail || 'no reason given'}. ${spent}`, `Each run has a line in ${tilde(logPath())}. When it says that claude exited, type /login in Claude Code.`);
  }
  if (!process.env.AGENTICDADDY_CLAUDE && !isOnPath('claude')) return fail('claude is not on the PATH, and a learning run starts it.', 'Put the folder of the claude program on the PATH.');
  if (runs.length === 0) return note('no run yet. One starts by itself after a session that held something to learn.');
  const counts = runs.reduce((all, { result }) => all.set(result, (all.get(result) ?? 0) + 1), new Map());
  return ok(`last ${runs.length} runs: ${[...counts].map(([result, n]) => `${n} ${result}`).join(', ')}. Last on ${String(runs.at(-1).at).slice(0, 10)}. ${spent}`);
}

function superClaude() {
  const dir = join(configDir(), 'commands', 'sc');
  const commands = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.md')).length : 0;
  return note(commands ? `${commands} /sc: command${commands === 1 ? '' : 's'} in ${tilde(dir)}. They work beside /ad:.` : 'not found.');
}

function ecc() {
  const key = Object.keys(installed()).find((name) => name.startsWith('ecc@'));
  const rules = join(configDir(), 'rules', 'ecc');
  const found = [key && `plugin ${installed()[key][0]?.version ?? ''}`.trim(), existsSync(rules) && `rules in ${tilde(rules)}`].filter(Boolean);
  return note(found.length ? `${found.join(', ')}. Its hooks and rules work beside this plugin's, so some advice comes twice.` : 'not found.');
}

const CHECKS = [['Node', node], ['Plugin', plugin], ['Hooks', hooks], ['State folders', stateFolders], ['Memory', memoryStore], ['Last session', lastSession], ['Learning', learning], ['SuperClaude', superClaude], ['ecc', ecc]];

// A check that throws fails with the reason, and the ones after it are still made.
async function safely(check, ctx) {
  try {
    return await check(ctx);
  } catch (error) {
    return fail(`could not be checked: ${tilde(error.message)}.`, 'Look at the owner and the rights of that file or folder.');
  }
}

export default async function doctor(_name, args) {
  const ctx = context(args);
  if (ctx.positionals.length) throw new UsageError('Usage: ad.mjs doctor');
  let failed = 0;
  for (const [name, check] of CHECKS) {
    const { status, text, advice } = await safely(check, ctx);
    console.log(`${status.padEnd(4)} ${name}: ${text}${advice ? `\n     -> ${advice}` : ''}`);
    if (status === 'FAIL') failed += 1;
  }
  console.log(failed ? `${failed} check${failed === 1 ? '' : 's'} failed.` : 'Everything the plugin needs works.');
  return failed ? EXIT.refused : EXIT.ok;
}
