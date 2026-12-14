// ad.mjs memory list | load | migrate (plugin spec 8.1, 8.4). The model reads a memory by
// name here without knowing which backend is in use. list and load read any memory in the
// store, the person's own included. Nothing in this file writes one, except migrate --apply.
import { memory } from '../../memory/index.mjs';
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

const SUBCOMMANDS = { list, load };

export default async function memoryCommand(_name, args) {
  const ctx = context(args, OPTIONS);
  const run = SUBCOMMANDS[ctx.positionals[0]];
  if (!Object.hasOwn(SUBCOMMANDS, ctx.positionals[0] ?? '')) throw new UsageError(USAGE);
  return run(ctx);
}
