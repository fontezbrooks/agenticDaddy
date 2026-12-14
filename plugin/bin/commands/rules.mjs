// ad.mjs rules: install, list and uninstall the coding-rule packs the plugin ships
// (plugin/rules/README.md). It installs only what is named, and only when it is called.
// Exit 0 on success, 1 for a refusal or when uninstall had to keep a file, 2 for a wrong call.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { context, refuse, UsageError, EXIT } from './context.mjs';
import { shipped, rulesDir, projectRulesDir, baseDir, planInstall, apply, planUninstall, applyUninstall, installedState, scan, shows, isPackName, RulesError, BASE_PACK } from './rulepacks.mjs';

const USAGE = [
  'Usage: ad.mjs rules [list]',
  '       ad.mjs rules install <pack>... [--project] [--dry-run] [--force]',
  '       ad.mjs rules uninstall <pack>... | --all [--project] [--dry-run] [--force]',
  'Without --project the packs go to your user rules. --force replaces or removes a file you edited.',
].join('\n');

const README = 'plugin/rules/README.md';

function packNames(names) {
  const bad = names.find((name) => !isPackName(name));
  if (bad !== undefined) throw new UsageError(`not a pack name: ${bad}\n${USAGE}`);
  return [...new Set(names)];
}

// "2 added, 1 kept" from the actions of one pack, in a fixed order. `words` maps action to word.
function counts(actions, words) {
  const parts = Object.entries(words).map(([action, word]) => [actions.filter((a) => a.action === action).length, word]).filter(([n]) => n > 0);
  return parts.map(([n, word]) => `${n} ${word}`).join(', ');
}

const column = (names) => Math.max(...names.map((name) => name.length));
const kept = (actions) => actions.filter((a) => a.action === 'keep').map((a) => `  ${a.pack}/${a.file}`);

function eccLine(dirs) {
  const found = dirs.filter((dir) => existsSync(join(dir, 'ecc')));
  return found.length ? [`ECC's rules are also installed in ${found.map((dir) => `${dir}/ecc`).join(' and ')}. Both sets load, and neither overrides the other: see ${README}.`] : [];
}

function install(ctx, dir, all) {
  const names = packNames(ctx.positionals);
  // --all belongs to uninstall. Install takes names, so that nothing is installed that was not asked for.
  if (names.length === 0 || ctx.values.all) throw new UsageError(USAGE);
  const unknown = names.filter((name) => !all.has(name));
  if (unknown.length) return refuse(`unknown pack: ${unknown.join(', ')}. The packs are: ${[...all.keys()].join(', ')}.`);
  // Every pack extends common, so common comes along, as in ECC. So does any pack a named one extends.
  const closure = new Set();
  const add = (name) => {
    if (closure.has(name) || !all.has(name)) return;
    closure.add(name);
    all.get(name).extends.forEach(add);
  };
  [BASE_PACK, ...names].forEach(add);
  const wanted = [...closure].sort().map((name) => all.get(name));
  const dry = ctx.values['dry-run'];
  const plan = planInstall(dir, wanted, { force: ctx.values.force });
  const changes = plan.actions.some((a) => a.action === 'add' || a.action === 'update' || a.action === 'remove');
  if (!dry) apply(plan);

  const words = dry ? { add: 'to add', update: 'to update', remove: 'to remove', keep: 'kept' } : { add: 'added', update: 'updated', remove: 'removed', keep: 'kept' };
  const width = column(wanted.map((pack) => pack.name));
  const lines = [];
  if (dry) lines.push('Dry run. Nothing was written.');
  const keeping = kept(plan.actions);
  if (!changes && !plan.recordChanged) lines.push(keeping.length ? 'Nothing was written.' : 'Everything is current. Nothing was written.');
  lines.push(`${dry ? 'Would install' : 'Installed'} in ${plan.base}:`);
  for (const pack of wanted) lines.push(`  ${pack.name.padEnd(width)}  ${counts(plan.actions.filter((a) => a.pack === pack.name), words) || 'current'}`);
  if (keeping.length) lines.push('Kept, because it was edited after install or was not installed by this command (--force replaces it):', ...keeping);
  if (!ctx.values.project) {
    const narrow = wanted.filter((pack) => pack.scope === 'project' && names.includes(pack.name)).map((pack) => pack.name);
    if (narrow.length) lines.push(`Note: ${narrow.join(', ')} ${narrow.length > 1 ? 'are' : 'is'} written for one framework. In your user rules ${narrow.length > 1 ? 'they load' : 'it loads'} in every project whose files match; --project keeps ${narrow.length > 1 ? 'them' : 'it'} to one.`);
  }
  lines.push(...eccLine([dir]));
  console.log(lines.join('\n'));
  return EXIT.ok;
}

function uninstall(ctx, dir, all) {
  const names = packNames(ctx.positionals);
  if (ctx.values.all ? names.length > 0 : names.length === 0) throw new UsageError(USAGE);
  const dry = ctx.values['dry-run'];
  const plan = planUninstall(dir, ctx.values.all ? null : names, { force: ctx.values.force, extendsOf: (name) => all.get(name)?.extends ?? [] });
  const unknown = plan.notInstalled.filter((name) => !all.has(name));
  if (unknown.length) return refuse(`unknown pack: ${unknown.join(', ')}. Nothing was removed.`);
  if (!dry) applyUninstall(plan);

  const words = dry ? { remove: 'to remove', gone: 'already gone', keep: 'kept' } : { remove: 'removed', gone: 'already gone', keep: 'kept' };
  const shown = [...plan.going, ...plan.notInstalled];
  const width = shown.length ? column(shown) : 0;
  const lines = [];
  if (dry) lines.push('Dry run. Nothing was removed.');
  if (shown.length === 0) lines.push(`No packs are installed in ${plan.base}.`);
  else lines.push(`${dry ? 'Would uninstall' : 'Uninstalled'} from ${plan.base}:`);
  for (const name of plan.going) lines.push(`  ${name.padEnd(width)}  ${counts(plan.actions.filter((a) => a.pack === name), words) || 'nothing to remove'}`);
  for (const name of plan.notInstalled) lines.push(`  ${name.padEnd(width)}  not installed`);
  console.log(lines.join('\n'));
  const keeping = kept(plan.actions);
  if (keeping.length === 0) return EXIT.ok;
  return refuse('Kept, because it was edited after install (--force removes it):', ...keeping);
}

// One scope's state for a pack, as words. A record that cannot be trusted says so in place.
function stateOf(dir, name, pack) {
  try {
    const state = installedState(dir, name, pack);
    if (!state) return null;
    if (state.edited) return `${state.edited} edited`;
    return state.update ? 'update available' : 'installed';
  } catch (error) {
    if (!(error instanceof RulesError)) throw error;
    return 'record unreadable';
  }
}

function costOf(pack) {
  const { always, scoped } = pack.tokens;
  if (scoped === 0) return `~${always} tokens, always loaded`;
  if (always === 0) return `~${scoped} tokens, on matching files`;
  return `~${always} tokens always, ~${scoped} on matching files`;
}

function list(ctx, scopes, all) {
  if (ctx.positionals.length) throw new UsageError(USAGE);
  const names = [...all.keys()];
  const states = new Map(names.map((name) => [name, scopes.map(([label, dir]) => [label, stateOf(dir, name, all.get(name))]).filter(([, state]) => state)]));
  const rows = names.map((name) => [name, all.get(name).summary, costOf(all.get(name)), states.get(name).map(([label, state]) => `${label}: ${state}`).join(', ') || 'not installed']);
  const widths = [0, 1, 2].map((i) => Math.max(...rows.map((row) => row[i].length)));
  const lines = ['Rule packs. A token is counted as 4 bytes.', ...rows.map((row) => `  ${row.map((cell, i) => (i < 3 ? cell.padEnd(widths[i]) : cell)).join('  ')}`)];
  for (const [label, dir] of scopes) lines.push(`${label} rules: ${baseDir(dir)}`);

  const facts = scan(ctx.worktree);
  const suggested = names.filter((name) => name !== BASE_PACK && states.get(name).length === 0 && shows(all.get(name), facts));
  if (suggested.length) lines.push(`This project shows: ${suggested.join(', ')}`, `To install them here: ad.mjs rules install --project ${suggested.join(' ')}`);
  lines.push(...eccLine(scopes.map(([, dir]) => dir)));
  console.log(lines.join('\n'));
  return EXIT.ok;
}

export default function rules(_name, args) {
  const ctx = context(args, { project: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, force: { type: 'boolean' }, all: { type: 'boolean' } });
  const [verb = 'list', ...rest] = ctx.positionals;
  const call = { ...ctx, positionals: rest };
  const all = shipped();
  const user = rulesDir('user', { worktree: ctx.worktree });
  const project = rulesDir('project', { worktree: ctx.worktree });
  try {
    if (verb === 'list') return list(call, user === project ? [['user', user]] : [['user', user], ['project', project]], all);
    if (verb === 'install') return install(call, ctx.values.project ? projectRulesDir(ctx.worktree) : user, all);
    if (verb === 'uninstall') return uninstall(call, ctx.values.project ? projectRulesDir(ctx.worktree) : user, all);
  } catch (error) {
    if (!(error instanceof RulesError)) throw error;
    return refuse(error.message);
  }
  throw new UsageError(USAGE);
}
