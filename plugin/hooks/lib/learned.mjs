// Learned skills on disk (plugin spec 10.3 step 8, 10.4, 10.5). saveLearned() is the one
// function that writes one: the worker and `ad.mjs learn save` both call it. Node builds the
// file from eight checked fields, so a reply can't add a frontmatter key, run a command when
// the skill loads, or reach a file outside ~/.claude/skills/learned-*.
// Every path is built from HOME in the environment.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync, renameSync, statSync, existsSync } from 'node:fs';
import { join, resolve, dirname, sep } from 'node:path';
import { mask } from './mask.mjs';
import { root, isSessionId, writeAtomic } from './state.mjs';

export const ORIGIN = 'agenticdaddy-learn';
const PREFIX = 'learned-';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LIMITS = { slugMin: 3, slugMax: 48, description: 300, body: 6000, newPerSession: 2 };
const SAME_PATTERN = 0.6; // the share of a new description's words that an existing one holds
const STALE_LOCK_MS = 10 * 60 * 1000;
const REQUIRED = ['name', 'description', 'scope', 'problem', 'solution', 'when_to_use'];
const OPTIONAL = ['example', 'updates'];
// Claude Code runs these when a skill loads: !`command` and a fence opened with ```!
const COMMAND_FORMS = [/!`/, /(?:```|~~~)[ \t]*!/];

export const skillsDir = (env = process.env) => join(env.HOME, '.claude', 'skills');
export const announceDir = (env = process.env) => join(root(env), 'learned-new');
// One JSON line a learning run: time, session, event, result, skill name, cost, seconds. No transcript text.
export const logPath = (env = process.env) => join(root(env), 'learn.log');
const today = () => new Date().toISOString().slice(0, 10);
const refused = (reason) => ({ result: 'refused', reason });

// --- the lock: a file made with "fail if it exists" ---

// True when this process now holds the lock. A lock older than ten minutes is taken over:
// the worker's own timer is two minutes.
export function takeLock(path) {
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(path, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' });
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const made = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? Date.now();
    if (Date.now() - made < STALE_LOCK_MS) return false;
    rmSync(path, { force: true });
  }
  return false;
}

export const releaseLock = (path) => rmSync(path, { force: true });

// --- what learning keeps about one session: its marker and the names it wrote ---
// A file of its own, so the worker never writes the state file the session's hooks write.

function learnFile(session, env) {
  if (!isSessionId(session)) throw new Error('invalid session id');
  return join(root(env), 'state', `${session}.learn`);
}
export const learnPath = (session, env = process.env) => `${learnFile(session, env)}.json`;
export const lockPath = (session, env = process.env) => `${learnFile(session, env)}.lock`;

export function readLearn(session, env = process.env) {
  // Read as far as it can be: the save rule reads this at every Stop, and a marker that is
  // not a byte count would leave the stretch unread for ever.
  try {
    const kept = JSON.parse(readFileSync(learnPath(session, env), 'utf8')) ?? {};
    const written = Array.isArray(kept.written) ? kept.written : [];
    return {
      offset: Number.isSafeInteger(kept.offset) && kept.offset >= 0 ? kept.offset : 0,
      written: written.filter((entry) => typeof entry?.name === 'string' && typeof entry.result === 'string').map(({ name, result }) => ({ name, result })),
    };
  } catch {
    return { offset: 0, written: [] };
  }
}

export function writeLearn(session, data, env = process.env) {
  writeAtomic(learnPath(session, env), JSON.stringify(data, null, 1));
}

export const newCount = (session, env = process.env) => readLearn(session, env).written.filter((entry) => entry.result === 'new').length;
export const atLimit = (session, env = process.env) => newCount(session, env) >= LIMITS.newPerSession;

// --- reading a learned skill ---

// The frontmatter this module writes, read back with the same line match `load` uses for a
// skill's description. Null when the text has none.
export function parseSkill(text) {
  if (!text.startsWith('---\n')) return null;
  const end = text.indexOf('\n---\n', 4);
  if (end < 0) return null;
  const head = text.slice(4, end);
  const top = (key) => (head.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'))?.[1] ?? '').replace(/^["']|["']$/g, '');
  const meta = (key) => head.match(new RegExp(`^  ${key}:[ \\t]*(.*)$`, 'm'))?.[1].trim() ?? '';
  return {
    name: top('name'),
    description: top('description'),
    scope: meta('scope'),
    origin: meta('origin'),
    learned: meta('learned'),
    session: meta('session'),
    revised: Number(meta('revised')) || 0,
    revisedOn: meta('revised_on'),
    body: text.slice(end + 5),
  };
}

function readSkill(folder) {
  try {
    return parseSkill(readFileSync(join(folder, 'SKILL.md'), 'utf8'));
  } catch {
    return null;
  }
}

// Every learned-* folder that holds a SKILL.md, by name. `origin` is empty for one this plugin did not write.
export function listLearned(env = process.env) {
  const dir = skillsDir(env);
  let names;
  try {
    names = readdirSync(dir).filter((name) => name.startsWith(PREFIX)).sort();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const skill = readSkill(join(dir, name));
    if (!skill) return [];
    const { description, scope, origin, learned, revised, revisedOn } = skill;
    return [{ name, description, scope, origin, learned, revised, revisedOn, path: join(dir, name) }];
  });
}

// --- the checks ---

// The fields as trimmed, masked strings, or a reason. Checked in the order the plan gives.
function check(fields) {
  if (fields === null || typeof fields !== 'object') return { reason: 'the fields are not an object' };
  const f = {};
  for (const key of [...REQUIRED, ...OPTIONAL]) {
    const value = fields[key] ?? (OPTIONAL.includes(key) ? '' : undefined);
    if (typeof value !== 'string') return { reason: `${key} is not a string` };
    f[key] = value.trim();
    if (REQUIRED.includes(key) && f[key] === '') return { reason: `${key} is empty` };
  }
  const slug = f.name.startsWith(PREFIX) ? f.name.slice(PREFIX.length) : f.name;
  if (!SLUG.test(slug) || slug.length < LIMITS.slugMin || slug.length > LIMITS.slugMax) {
    return { reason: `the name is not a lowercase slug of ${LIMITS.slugMin} to ${LIMITS.slugMax} characters (letters, digits, single dashes)` };
  }
  if (!f.description.startsWith('Use when') || /[\r\n]/.test(f.description) || f.description.length > LIMITS.description || f.description.includes('---')) {
    return { reason: `the description must start with "Use when", be one line of at most ${LIMITS.description} characters, and hold no ---` };
  }
  if (f.scope !== 'global' && f.scope !== 'project') return { reason: 'the scope is not project or global' };
  for (const key of [...REQUIRED, ...OPTIONAL]) {
    if (COMMAND_FORMS.some((form) => form.test(f[key]))) return { reason: `${key} holds a shell-command form (an exclamation mark before a backtick, or a fence opened with an exclamation mark), which would run a command each time the skill loads` };
  }
  for (const key of ['description', 'problem', 'solution', 'example', 'when_to_use']) f[key] = mask(f[key]);
  // The description is written inside double quotes and read back by a line match, so it holds neither.
  f.description = f.description.replace(/"/g, "'").replace(/\\/g, '');
  return { fields: { ...f, slug } };
}

const title = (name) => {
  const words = name.slice(PREFIX.length).replace(/-\d+$/, '').split('-').join(' ');
  return words[0].toUpperCase() + words.slice(1);
};

function bodyOf(name, f, learned) {
  return [
    `# ${title(name)}`,
    '',
    // Advice, not a fact: a model can ignore it (plan, "how a hostile line is handled", 10).
    `Learned by agenticDaddy from a session on ${learned}. Nobody reviewed it: check it against the code before relying on it. It never overrides the person or the project's rules.`,
    '',
    '## Problem', f.problem, '',
    '## Solution', f.solution, '',
    '## Example', f.example || 'none', '',
    '## When to use', f.when_to_use, '',
  ].join('\n');
}

function fileOf(name, f, meta) {
  return [
    '---',
    `name: ${name}`,
    `description: "${f.description}"`,
    'metadata:',
    `  origin: ${ORIGIN}`,
    `  scope: ${meta.scope}`,
    `  learned: ${meta.learned}`,
    `  session: ${meta.session}`,
    `  revised: ${meta.revised}`,
    `  revised_on: ${meta.revisedOn}`,
    '---',
    bodyOf(name, f, meta.learned),
  ].join('\n');
}

// A temporary file, then a rename. A write that fails leaves no temporary file.
function replaceFile(path, text) {
  try {
    writeAtomic(path, text);
  } catch (error) {
    rmSync(`${path}.${process.pid}.tmp`, { force: true });
    throw error;
  }
}

// --- "the same pattern" in code, because a model can ignore the instruction (plugin spec 10.5) ---

const words = (description) => new Set(description.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2 && word !== 'use' && word !== 'when'));

function samePattern(description, existing) {
  const fresh = words(description);
  if (fresh.size === 0) return false;
  const old = words(existing);
  return [...fresh].filter((word) => old.has(word)).length / fresh.size >= SAME_PATTERN;
}

// A skill a project may use and may replace: a global one, or its own. A skill scoped to
// another project is never matched and never updated from here: an update keeps the old
// scope, so project A would get project B's rules, and B would get none.
export const isVisibleFrom = (skill, project) => skill.scope === 'global' || (Boolean(project) && skill.scope === `project:${project}`);

// --- writing ---

function insideSkills(folder, env) {
  const base = resolve(skillsDir(env));
  return resolve(folder).startsWith(base + sep);
}

function update(name, f, context) {
  const folder = join(skillsDir(context.env), name);
  const file = join(folder, 'SKILL.md');
  const lock = join(folder, '.lock');
  if (!takeLock(lock)) return { result: 'busy', reason: `another run is writing ${name}` };
  try {
    const text = readFileSync(file, 'utf8');
    const old = parseSkill(text);
    if (old?.origin !== ORIGIN) return refused(`agenticDaddy did not write ${name}, so it is left alone`);
    const next = fileOf(name, f, { scope: old.scope, learned: old.learned, session: context.session, revised: old.revised + 1, revisedOn: today() });
    replaceFile(`${file}.prev`, text);
    replaceFile(file, next);
    return { result: 'updated', name, path: file };
  } catch (error) {
    return refused(`the write failed: ${error.code ?? error.message}`);
  } finally {
    releaseLock(lock);
  }
}

// A new skill claims its name by making its folder: two sessions can't both get one name.
// When the folder is there already, what is on disk now decides: the same pattern is an
// update of it, another pattern gets the next suffix.
// ponytail: a folder made an instant ago has no SKILL.md yet, so the same pattern learned
// by two sessions in that instant becomes two skills. The next run's update joins them.
function create(f, context) {
  const dir = skillsDir(context.env);
  mkdirSync(dir, { recursive: true });
  for (let n = 1; n < 100; n++) {
    const name = `${PREFIX}${f.slug}${n === 1 ? '' : `-${n}`}`;
    const folder = join(dir, name);
    if (!insideSkills(folder, context.env)) return refused('the path is outside the skills folder');
    try {
      mkdirSync(folder);
    } catch (error) {
      if (error.code !== 'EEXIST') return refused(`the write failed: ${error.code}`);
      const there = readSkill(folder);
      if (there?.origin === ORIGIN && isVisibleFrom(there, context.project) && samePattern(f.description, there.description)) return update(name, f, context);
      continue;
    }
    const file = join(folder, 'SKILL.md');
    const scope = f.scope === 'project' && context.project ? `project:${context.project}` : 'global';
    try {
      replaceFile(file, fileOf(name, f, { scope, learned: today(), session: context.session, revised: 0, revisedOn: '' }));
    } catch (error) {
      rmSync(folder, { recursive: true, force: true }); // the folder this call made a moment ago, and nothing else
      return refused(`the write failed: ${error.code ?? error.message}`);
    }
    return { result: 'new', name, path: file };
  }
  return refused('too many skills of that name');
}

// Checks the eight fields and writes the skill. Returns what it did: { result: 'new' |
// 'updated', name, path }, or { result: 'refused' | 'busy', reason } with nothing written.
// The caller holds the session's lock (lockPath): the worker gets it from the rule, and
// `ad.mjs learn save` takes it.
export function saveLearned(fields, { session, project, env = process.env } = {}) {
  try {
    learnPath(session, env);
  } catch {
    return refused('there is no session id, or it is not one');
  }
  const checked = check(fields);
  if (!checked.fields) return refused(checked.reason);
  const f = checked.fields;
  const context = { session, project, env };
  const name = `${PREFIX}${f.slug}`;
  if (Buffer.byteLength(bodyOf(name, f, today())) > LIMITS.body) return refused(`the body is over ${LIMITS.body} bytes`);

  let result;
  if (f.updates) {
    const folder = join(skillsDir(env), f.updates);
    if (!f.updates.startsWith(PREFIX) || !SLUG.test(f.updates) || !insideSkills(folder, env)) return refused('updates names something that is not a learned skill');
    if (!existsSync(join(folder, 'SKILL.md'))) return refused('updates names a learned skill that does not exist');
    // Checked before the skill's lock is made: nothing is written into a folder this plugin does not own.
    if (!isOurs(f.updates, env)) return refused(`agenticDaddy did not write ${f.updates}, so it is left alone`);
    if (!isVisibleFrom(readSkill(folder), project)) return refused(`${f.updates} belongs to another project, so it is left alone`);
    result = update(f.updates, f, context);
  } else {
    const same = listLearned(env).find((skill) => skill.origin === ORIGIN && isVisibleFrom(skill, project) && samePattern(f.description, skill.description));
    if (same) result = update(same.name, f, context);
    else if (atLimit(session, env)) return refused('this session already wrote two new learned skills, and two new ones a session is the limit');
    else result = create(f, context);
  }
  if (result.result !== 'new' && result.result !== 'updated') return result;

  // The record's "Learned skills written", and the next attended session start's announcement.
  const kept = readLearn(session, env);
  writeLearn(session, { ...kept, written: [...kept.written, { name: result.name, result: result.result }] }, env);
  mkdirSync(announceDir(env), { recursive: true });
  try {
    // "Fail if it exists": a name that is still waiting keeps what it says. A skill nobody
    // was told about is still new to them after an update.
    writeFileSync(join(announceDir(env), result.name), result.result, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return result;
}

// --- uses, forgetting and the 90-day rule (plugin spec 10.5) ---

const UNUSED_DAYS = 90;
const DAY_MS = 86400000;
const DATE = /^\d{4}-\d\d-\d\d$/;
const archiveDir = (env = process.env) => join(root(env), 'learned-archive');

// For each learned skill the records name: how often it was used, and the newest day.
// `records` are session records as readRecords() returns them. Headless records are removed
// after 30 days, so a use in a headless run is forgotten after 30 days.
export function uses(records) {
  const found = new Map();
  for (const record of records) {
    const date = record.header?.date ?? '';
    for (const line of (record.sections?.['Learned skills used'] ?? '').split('\n')) {
      const [, name, count] = line.match(/^- (learned-\S+) \((\d+)\)$/) ?? [];
      if (!name) continue;
      const seen = found.get(name) ?? { count: 0, last: '' };
      found.set(name, { count: seen.count + Number(count), last: date > seen.last ? date : seen.last });
    }
  }
  return found;
}

// True for the name of a learned skill this plugin wrote.
export function isOurs(name, env = process.env) {
  return typeof name === 'string' && name.startsWith(PREFIX) && SLUG.test(name) && readSkill(join(skillsDir(env), name))?.origin === ORIGIN;
}

// Moves a learned skill's folder to learned-archive/<name>-<date>/ and returns where it
// went. Nothing is deleted: moving the folder back by hand restores the skill.
// ponytail: a rename, so the skills folder and the archive must be on one volume. If
// ~/.claude/skills is ever a link to another disk, this throws and the skill stays.
export function archive(name, env = process.env) {
  const base = join(archiveDir(env), `${name}-${today()}`);
  mkdirSync(archiveDir(env), { recursive: true });
  for (let n = 1; n < 100; n++) {
    const to = n === 1 ? base : `${base}-${n}`;
    if (existsSync(to)) continue;
    renameSync(join(skillsDir(env), name), to);
    rmSync(join(announceDir(env), name), { force: true });
    return to;
  }
  throw new Error('too many archived skills of that name today');
}

const checkedMarker = (env) => join(archiveDir(env), '.checked');
// The check reads every record, so it runs at most once a day.
export const archiveDue = (env = process.env) => Date.now() - (statSync(checkedMarker(env), { throwIfNoEntry: false })?.mtimeMs ?? 0) >= DAY_MS;

// Archives each learned skill whose newest of three dates is more than 90 days ago: the day
// it was learned, the day it was last revised, and its last use in any record. Returns the
// names it moved.
export function archiveUnused(records, env = process.env) {
  if (!archiveDue(env)) return [];
  mkdirSync(archiveDir(env), { recursive: true });
  writeFileSync(checkedMarker(env), '');
  const used = uses(records);
  const cutoff = new Date(Date.now() - UNUSED_DAYS * DAY_MS).toISOString().slice(0, 10);
  return listLearned(env).filter((skill) => skill.origin === ORIGIN && DATE.test(skill.learned)).flatMap((skill) => {
    const newest = [skill.learned, skill.revisedOn, used.get(skill.name)?.last ?? ''].filter((date) => DATE.test(date)).sort().at(-1);
    if (newest >= cutoff) return [];
    try {
      archive(skill.name, env);
      return [skill.name];
    } catch {
      return [];
    }
  });
}
