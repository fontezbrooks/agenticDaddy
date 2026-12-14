// Rule packs: the folders the plugin ships under rules/, and the copies a person asked for
// under <scope>/rules/agenticdaddy/, where Claude Code loads them. A plugin cannot ship rules
// that load by themselves, so they are copied (plugin/rules/README.md).
// Everything here plans first and reads only. apply() and applyUninstall() are the only writers.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync, realpathSync, rmSync, rmdirSync } from 'node:fs';
import { join, dirname, basename, extname, sep } from 'node:path';
import { writeAtomic } from '../../hooks/lib/state.mjs';

export const NAMESPACE = 'agenticdaddy';
export const BASE_PACK = 'common';
const RECORD = 'installed.json';
// A pack is named by its folder. Nothing that could be read as a path gets past this.
const PACK_NAME = /^[a-z0-9][a-z0-9-]*$/;
// A rule file is named by one path segment. The record is read from disk, so its names are checked too.
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;
const HASH = /^[a-f0-9]{64}$/;

// A refusal. The message is the reason, for the person.
export class RulesError extends Error {}

export const isPackName = (name) => PACK_NAME.test(name);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hashOf = (path) => sha256(readFileSync(path));
const tokens = (bytes) => Math.round(bytes / 4);

// What is at `path`, without following a link: 'file', 'dir', 'link' or null.
function kind(path) {
  try {
    const stat = lstatSync(path);
    return stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'dir' : 'file';
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fallback;
  }
}

// A rule file with `paths:` in its front matter loads only when a matching file is touched.
function isScoped(bytes) {
  const text = bytes.toString('utf8');
  if (!text.startsWith('---\n')) return false;
  const end = text.indexOf('\n---', 3);
  return end > 0 && /^paths:/m.test(text.slice(4, end));
}

// --- the packs the plugin ships ---

// AGENTICDADDY_RULES_DIR replaces the folder, for tests.
export const sourceDir = (env = process.env) => env.AGENTICDADDY_RULES_DIR || join(import.meta.dirname, '..', '..', 'rules');

function readPack(dir, name) {
  const meta = readJson(join(dir, name, 'pack.json'), {});
  const files = Object.fromEntries(readdirSync(join(dir, name)).filter((file) => FILE_NAME.test(file)).sort().map((file) => {
    const bytes = readFileSync(join(dir, name, file));
    return [file, { bytes, hash: sha256(bytes), scoped: isScoped(bytes) }];
  }));
  const size = (scoped) => tokens(Object.values(files).filter((file) => file.scoped === scoped).reduce((sum, file) => sum + file.bytes.length, 0));
  return {
    name,
    summary: String(meta.summary ?? ''),
    detect: meta.detect ?? {},
    extends: (Array.isArray(meta.extends) ? meta.extends : []).filter(isPackName), // packs its files build on; install brings them along
    scope: meta.scope ?? null, // 'project' for a pack whose paths also match other frameworks' files
    files,
    tokens: { always: size(false), scoped: size(true) },
  };
}

// name -> pack, in name order. A folder is a pack; adding one is all it takes.
export function shipped(env = process.env) {
  const dir = sourceDir(env);
  const names = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && isPackName(entry.name)).map((entry) => entry.name).sort();
  return new Map(names.map((name) => [name, readPack(dir, name)]));
}

// --- where rules are installed ---

// Claude Code reads user rules from its config folder and project rules from <project>/.claude.
export function rulesDir(scope, { env = process.env, worktree }) {
  return join(scope === 'project' ? join(worktree, '.claude') : env.CLAUDE_CONFIG_DIR || join(env.HOME, '.claude'), 'rules');
}

export const baseDir = (dir) => join(dir, NAMESPACE);

// The real path of `path`, through the nearest folder above it that exists.
function realNearest(path) {
  try {
    return realpathSync(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(realNearest(up), basename(path));
  }
}

// A project's rules folder, for writing. The repo may be someone else's: a .claude or rules folder
// in it that links out of the repo is not followed. (Your own ~/.claude/rules may link where you like.)
export function projectRulesDir(worktree) {
  const dir = rulesDir('project', { worktree });
  const real = realNearest(dir);
  const root = realpathSync(worktree);
  if (real !== root && !real.startsWith(root + sep)) throw new RulesError(`${dir} leads to ${real}, outside this project. Nothing was changed.`);
  return dir;
}

// Nothing at or under rules/agenticdaddy may be a link: a write or a delete through one could
// land outside the rules folder. The rules folder itself may be one, when the person made it so.
function refuseLinks(base, paths) {
  for (const path of [base, join(base, RECORD), ...paths]) {
    if (kind(path) === 'link') throw new RulesError(`${path} is a link. Nothing was changed. Remove the link, or put the folder it points to in its place.`);
  }
  if (kind(base) === 'file') throw new RulesError(`${base} is a file, not a folder. Nothing was changed.`);
}

// The record, after checking that none of `paths` is a link. Null when nothing was installed.
// { version, made: { rules, parent }, packs: { <pack>: { <file>: <sha256 as installed> } } }
function readRecord(base, paths) {
  refuseLinks(base, paths);
  const path = join(base, RECORD);
  if (kind(path) === null) return null;
  const record = readJson(path, null);
  const isMap = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
  const sound = isMap(record) && isMap(record.packs) && Object.entries(record.packs).every(([pack, files]) => isPackName(pack) && isMap(files)
    && Object.entries(files).every(([file, hash]) => FILE_NAME.test(file) && typeof hash === 'string' && HASH.test(hash)));
  if (!sound) {
    throw new RulesError(`${path} cannot be read or holds something other than pack names, file names and hashes, so there is no telling which files were installed and which are yours. Nothing was changed. Fix or delete that file: without it, every file in that folder is treated as yours and kept.`);
  }
  return record;
}

const writeRecord = (base, record) => writeAtomic(join(base, RECORD), `${JSON.stringify(record, null, 1)}\n`);

// --- install ---

// What installing `wanted` (packs) into `dir` would do. Reads only.
// An action is add, update, remove, current or keep. `record` is the record afterwards.
export function planInstall(dir, wanted, { force = false } = {}) {
  const base = baseDir(dir);
  const was = readRecord(base, wanted.flatMap((pack) => [join(base, pack.name), ...Object.keys(pack.files).map((file) => join(base, pack.name, file))]));
  // Which folders this install makes, so that uninstall can take them away again.
  const made = was?.made ?? { rules: kind(dir) === null, parent: kind(dirname(dir)) === null };
  const packs = { ...(was?.packs ?? {}) };
  const actions = [];

  for (const pack of wanted) {
    if (kind(join(base, pack.name)) === 'file') throw new RulesError(`${join(base, pack.name)} is a file, not a folder. Nothing was changed.`);
    const recorded = packs[pack.name] ?? {};
    const next = {};
    for (const [file, source] of Object.entries(pack.files)) {
      const dest = join(base, pack.name, file);
      const there = kind(dest);
      const now = there === 'file' ? hashOf(dest) : null;
      let action = 'keep'; // edited since install, or not ours: left alone
      if (there === null) action = 'add';
      else if (now === source.hash) action = 'current';
      else if (now !== null && (now === recorded[file] || force)) action = 'update';
      if (action !== 'keep') next[file] = source.hash;
      else if (recorded[file]) next[file] = recorded[file]; // still "edited" the next time
      actions.push({ pack: pack.name, file, dest, action, bytes: source.bytes });
    }
    // A file a newer plugin dropped from the pack: removed if untouched, else kept and still recorded.
    for (const file of Object.keys(recorded).filter((name) => !pack.files[name])) {
      const dest = join(base, pack.name, file);
      refuseLinks(base, [dest]);
      const there = kind(dest);
      if (there === null) continue;
      const action = there === 'file' && (force || hashOf(dest) === recorded[file]) ? 'remove' : 'keep';
      if (action === 'keep') next[file] = recorded[file];
      actions.push({ pack: pack.name, file, dest, action });
    }
    // A pack with no file of ours (all were there already) is not installed.
    if (Object.keys(next).length > 0) packs[pack.name] = next;
    else delete packs[pack.name];
  }

  const record = { version: 1, made, packs };
  return { dir, base, actions, record, recordChanged: JSON.stringify(record) !== JSON.stringify(was) };
}

export function apply(plan) {
  for (const action of plan.actions) {
    if (action.action === 'add' || action.action === 'update') writeAtomic(action.dest, action.bytes);
    if (action.action === 'remove') rmSync(action.dest);
  }
  if (plan.recordChanged) writeRecord(plan.base, plan.record);
}

// --- uninstall ---

// What removing `names` (null: every installed pack) from `dir` would do. Reads only.
// Only files the record names are touched, and only while they still hold what was installed.
// `extendsOf(name)` gives the packs a pack builds on; one of those cannot go while it stays.
export function planUninstall(dir, names, { force = false, extendsOf = () => [] } = {}) {
  const base = baseDir(dir);
  const was = readRecord(base, []);
  const installed = was?.packs ?? {};
  const going = (names ?? Object.keys(installed)).filter((name) => installed[name]);
  const staying = Object.keys(installed).filter((name) => !going.includes(name));
  for (const name of going) {
    const needing = staying.filter((other) => name === BASE_PACK || extendsOf(other).includes(name));
    if (needing.length > 0) throw new RulesError(`${name} stays while packs that extend it are installed: ${needing.join(', ')}. Name them too, or use --all.`);
  }
  refuseLinks(base, going.flatMap((name) => [join(base, name), ...Object.keys(installed[name]).map((file) => join(base, name, file))]));

  const actions = going.flatMap((name) => Object.entries(installed[name]).map(([file, hash]) => {
    const dest = join(base, name, file);
    const there = kind(dest);
    const action = there === null ? 'gone' : there === 'file' && (force || hashOf(dest) === hash) ? 'remove' : 'keep';
    return { pack: name, file, dest, action };
  }));
  // A kept file stays in the record: it is still one this command installed, and --force can remove it later.
  const keptOf = (name) => Object.fromEntries(actions.filter((a) => a.pack === name && a.action === 'keep').map((a) => [a.file, installed[name][a.file]]));
  const packs = Object.fromEntries([...staying.map((name) => [name, installed[name]]), ...going.map((name) => [name, keptOf(name)]).filter(([, files]) => Object.keys(files).length > 0)]);
  return { dir, base, actions, going, notInstalled: (names ?? []).filter((name) => !installed[name]), record: { ...was, packs }, made: was?.made ?? {} };
}

// Removes a folder only when it is empty.
function removeIfEmpty(path) {
  try {
    rmdirSync(path);
  } catch {
    // not empty, or not there: both mean "leave it"
  }
}

export function applyUninstall(plan) {
  if (plan.going.length === 0) return;
  for (const action of plan.actions) if (action.action === 'remove') rmSync(action.dest);
  for (const name of plan.going) removeIfEmpty(join(plan.base, name));
  if (Object.keys(plan.record.packs).length > 0) {
    writeRecord(plan.base, plan.record);
    return;
  }
  // Nothing of ours is left: take away the record, and every folder install made if it is empty.
  rmSync(join(plan.base, RECORD), { force: true });
  removeIfEmpty(plan.base);
  if (plan.made.rules) removeIfEmpty(plan.dir);
  if (plan.made.parent) removeIfEmpty(dirname(plan.dir));
}

// --- what is installed, for list ---

// Null when the pack is not installed in `dir`, else { edited, update }.
// Throws RulesError when the record cannot be trusted.
export function installedState(dir, name, pack) {
  const base = baseDir(dir);
  const recorded = readRecord(base, [])?.packs?.[name];
  if (!recorded) return null;
  let edited = 0;
  let update = false;
  for (const [file, hash] of Object.entries(recorded)) {
    const dest = join(base, name, file);
    if (kind(dest) !== 'file' || hashOf(dest) !== hash) edited += 1;
    else if (pack && pack.files[file]?.hash !== hash) update = true;
  }
  if (pack && Object.keys(pack.files).some((file) => !recorded[file] && kind(join(base, name, file)) === null)) update = true;
  return { edited, update };
}

// --- which packs a project shows ---

const SKIPPED = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', 'venv', '__pycache__']);
const SCAN_DEPTH = 2;
const SCAN_LIMIT = 5000;

// The names and extensions of a project's files, and the dependency names in its package.json
// files. ponytail: looks two folders deep and at 5,000 entries at most, so a package deeper in
// a monorepo is not seen. Walk further, or read the workspaces field, if suggestions miss one.
export function scan(root) {
  const names = new Set();
  const exts = new Set();
  const deps = new Set();
  let seen = 0;
  const walk = (dir, depth) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // a folder that cannot be listed has nothing to say
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || SKIPPED.has(entry.name)) continue;
      seen += 1;
      if (seen > SCAN_LIMIT) return;
      names.add(entry.name);
      if (entry.isDirectory()) {
        if (depth < SCAN_DEPTH) walk(join(dir, entry.name), depth + 1);
        continue;
      }
      exts.add(extname(entry.name));
      if (entry.name !== 'package.json') continue;
      const manifest = readJson(join(dir, entry.name), {});
      for (const key of ['dependencies', 'devDependencies', 'peerDependencies']) Object.keys(manifest?.[key] ?? {}).forEach((dep) => deps.add(dep));
    }
  };
  walk(root, 0);
  return { names, exts, deps };
}

const list = (value) => (Array.isArray(value) ? value : []);

// Whether a project with these facts has a use for the pack, by the pack's own pack.json.
export function shows(pack, facts) {
  const { files, deps, ext } = pack.detect;
  return list(files).some((name) => facts.names.has(name)) || list(deps).some((dep) => facts.deps.has(dep)) || list(ext).some((e) => facts.exts.has(e));
}
