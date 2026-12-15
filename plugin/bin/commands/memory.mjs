// ad.mjs memory list | load | migrate (plugin spec 8.1, 8.4). The model reads a memory by
// name here without knowing which backend is in use. list and load read any memory in the
// store, the person's own included. Nothing in this file writes one, except migrate --apply.
import { join } from 'node:path';
import { memory, BACKENDS } from '../../memory/index.mjs';
import { plan, apply, SCOPES } from '../../memory/migrate.mjs';
import { root, sessionKind, writeAtomic } from '../../hooks/lib/state.mjs';
import { readRecords, projectWorktrees } from './records.mjs';
import { context, refuse, UsageError, EXIT } from './context.mjs';

const LOAD_CAP = 20000;
const USAGE = [
  'Usage: ad.mjs memory list [--global | --project <name>]',
  '       ad.mjs memory load <key> [--global | --project <name>]',
  '       ad.mjs memory migrate --to <backend> [--scope project|global] [--apply <id>]',
].join('\n');

const OPTIONS = { global: { type: 'boolean' }, project: { type: 'string' }, to: { type: 'string' }, scope: { type: 'string' }, apply: { type: 'string' } };

// The store and the scope a list or a load means, or a refusal. --project names another
// project: its store is found from the session records, the way search finds it.
async function target(ctx) {
  const { global, project } = ctx.values;
  if (global && project !== undefined) throw new UsageError(`--project and --global can't go together.\n${USAGE}`);
  if (project === undefined || project === ctx.project) return { store: await memory({ cwd: process.cwd() }), scope: global ? 'global' : 'project' };
  const worktrees = projectWorktrees(readRecords());
  if (!worktrees.has(project)) return { refusal: `No session record names a project called ${project}.` };
  if (!worktrees.get(project)) return { refusal: `Every worktree the session records name for ${project} is gone, so its memory can't be found.` };
  return { store: await memory({ cwd: worktrees.get(project) }), scope: 'project' };
}

async function list(ctx) {
  if (ctx.positionals.length !== 1) throw new UsageError(USAGE);
  const { store, scope, refusal } = await target(ctx);
  if (refusal) return refuse(refusal);
  const entries = (await store.list({ scope })).sort((a, b) => (a.key < b.key ? -1 : 1));
  console.log(entries.length ? entries.map((entry) => `${entry.key}  ${entry.updated.slice(0, 10)}`).join('\n') : 'Memory: none');
  return EXIT.ok;
}

async function load(ctx) {
  const [, key] = ctx.positionals;
  if (ctx.positionals.length !== 2) throw new UsageError(USAGE);
  const { store, scope, refusal } = await target(ctx);
  if (refusal) return refuse(refusal);
  let text;
  try {
    text = await store.load({ scope, key });
  } catch (error) {
    if (/invalid memory key/.test(error.message)) throw new UsageError(error.message);
    throw error;
  }
  // A missing memory is a refusal, never an empty text: the model would call the note empty.
  if (text === null) return refuse(`No memory named ${key} in the ${scope} scope.`);
  // The text as it is, with no line break added.
  process.stdout.write(text.length > LOAD_CAP ? `${text.slice(0, LOAD_CAP)}\n[cut: ${text.length - LOAD_CAP} more characters]\n` : text);
  return EXIT.ok;
}

const count = (rows, action) => rows.filter((row) => row.action === action).length;
const named = (rows, action) => rows.filter((row) => row.action === action).map((row) => `${row.scope} ${row.key}`).join(', ');

// Without --apply it is a dry run: it prints what it would copy and writes nothing. It never
// prints a memory's text. --apply takes the id the dry run printed, so it copies only what was shown.
async function migrate(ctx) {
  const { to, scope, apply: id } = ctx.values;
  if (ctx.positionals.length !== 1 || to === undefined || id === '' || (scope !== undefined && !SCOPES.includes(scope))) throw new UsageError(USAGE);
  // Checked here: to memory() an unknown name means Serena, and a typo would copy everything there.
  if (!BACKENDS.includes(to)) throw new UsageError(`Unknown backend: ${to}. The backends are ${BACKENDS.join(', ')}.`);
  const source = await memory({ cwd: process.cwd() });
  if (source.name === to) return refuse(`${to} is the backend in use. There is nothing to migrate.`);
  const target = await memory({ cwd: process.cwd(), backend: to });
  const stores = { source, target };
  const planned = await plan({ ...stores, scopes: scope ? [scope] : SCOPES, project: ctx.project });
  const scopeFlag = scope ? ` --scope ${scope}` : '';

  if (id === undefined) {
    console.log([
      `Migrate agenticDaddy's memories: ${source.name} -> ${to}, project ${ctx.project}`,
      `Target: ${planned.health.detail}${planned.health.ok ? '' : ' (--apply will refuse)'}`,
      ...planned.rows.map((row) => `${row.scope}  ${row.key}  ${row.size} bytes  ${row.action}`),
      `copy ${count(planned.rows, 'copy')}, same ${count(planned.rows, 'same')}, differs ${count(planned.rows, 'differs')}`,
      `Passed over: ${planned.passed} ${planned.passed === 1 ? 'memory' : 'memories'} outside ad/. Not copied, not changed.`,
      `Plan id: ${planned.id}`,
      `To copy what is listed: ad.mjs memory migrate --to ${to}${scopeFlag} --apply ${planned.id}`,
      'Dry run. Nothing was written.',
    ].join('\n'));
    return EXIT.ok;
  }

  // The kind the load rule recorded for this session wins over a variable put in front of the command.
  if (sessionKind(ctx.state) !== 'attended') return refuse('A migration is run by a person, and this is a bot or headless session. Nothing was written. From your own terminal, put AGENTICDADDY_KIND=attended in front of the command.');
  if (id !== planned.id) return refuse(`The id is not ${planned.id}: a store changed since that dry run, or the id is wrong. Nothing was written. Run the dry run again.`);
  if (!planned.health.ok) return refuse(`The target can't be written: ${planned.health.detail}. Nothing was written.`);

  const rows = await apply(planned, stores);
  const time = new Date().toISOString();
  const runFile = join(root(), 'migrations', `${time.replace(/[:.]/g, '-')}-${source.name}-to-${to}.json`);
  // What was done, key by key. No memory text.
  writeAtomic(runFile, `${JSON.stringify({ source: source.name, target: to, project: ctx.project, time, rows }, null, 1)}\n`);
  console.log([
    `Migrated agenticDaddy's memories: ${source.name} -> ${to}, project ${ctx.project}`,
    `copied ${count(rows, 'copied')}, same ${count(rows, 'same')}, differs ${count(rows, 'differs')}, failed ${count(rows, 'failed')}`,
    ...(count(rows, 'differs') ? [`differs (left as it is in both stores): ${named(rows, 'differs')}`] : []),
    ...(count(rows, 'failed') ? [`failed (not copied): ${named(rows, 'failed')}`] : []),
    `Run file: ${runFile}`,
    `Nothing was removed or changed in ${source.name}. Every session still reads ${source.name} until the setting changes: set the plugin option memory_backend, or AGENTICDADDY_MEMORY, to ${to}.`,
  ].join('\n'));
  return count(rows, 'failed') ? EXIT.refused : EXIT.ok;
}

const SUBCOMMANDS = { list, load, migrate };

export default async function memoryCommand(_name, args) {
  const ctx = context(args, OPTIONS);
  const run = SUBCOMMANDS[ctx.positionals[0]];
  if (!Object.hasOwn(SUBCOMMANDS, ctx.positionals[0] ?? '')) throw new UsageError(USAGE);
  return run(ctx);
}
