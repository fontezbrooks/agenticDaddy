// Learned skills on disk (plugin spec 10.3 step 8, 10.4, 10.5). saveLearned() is the one
// function that writes one, and absorb() the one that adds to an existing skill. Both are
// called only by `ad.mjs learn save`, after a person typed the command: a learning run
// writes a draft (drafts.mjs) and never a skill. Node builds the file from ten checked
// fields, so a reply can't add a frontmatter key, run a command when the skill loads, or
// reach a file outside ~/.claude/skills/learned-* and the project's .claude/skills/learned-*.
// Every path is built from HOME in the environment, or from the project folder it is given.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync, renameSync, statSync, existsSync, realpathSync } from 'node:fs';
import { join, resolve, dirname, basename, sep } from 'node:path';
import { mask } from './mask.mjs';
import { root, isSessionId, writeAtomic } from './state.mjs';

export const ORIGIN = 'agenticdaddy-learn';
const PREFIX = 'learned-';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LIMITS = { slugMin: 3, slugMax: 48, title: 80, context: 200, description: 300, body: 6000, addition: 3000 };
const SAME_PATTERN = 0.6; // the share of a new description's words that an existing one holds
const STALE_LOCK_MS = 10 * 60 * 1000;
const REQUIRED = ['title', 'context', 'name', 'description', 'scope', 'problem', 'solution', 'when_to_use'];
// The folder of the 17 files ecc's /learn wrote. Nothing here reads or changes it (Fontez, 14 December 2026).
export const OLD_FOLDER = 'learned';
const OPTIONAL = ['example', 'updates'];
// Claude Code runs these when a skill loads: !`command` and a fence opened with ```!
const COMMAND_FORMS = [/!`/, /(?:```|~~~)[ \t]*!/];

export const skillsDir = (env = process.env) => join(env.HOME, '.claude', 'skills');
// One JSON line a learning run: time, session, event, result, skill name, cost, seconds. No transcript text.
export const logPath = (env = process.env) => join(root(env), 'learn.log');
const today = () => new Date().toISOString().slice(0, 10);
const refused = (reason) => ({ result: 'refused', reason });

// --- the lock: a file made with "fail if it exists" ---

// True when this process now holds the lock. A lock older than ten minutes is taken over:
// the worker ends itself after about four.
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

// --- what learning keeps about one session: its marker, the names it wrote and how many drafts it made ---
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
      drafted: Number.isSafeInteger(kept.drafted) && kept.drafted >= 0 ? kept.drafted : 0,
    };
  } catch {
    return { offset: 0, written: [], drafted: 0 };
  }
}

export function writeLearn(session, data, env = process.env) {
  writeAtomic(learnPath(session, env), JSON.stringify(data, null, 1));
}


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

// Every learned-* folder that holds a SKILL.md: those stored in the project first, when its
// skills folder is given, then the personal ones, each by name. `origin` is empty for one
// this plugin did not write.
export function listLearned(env = process.env, projectDir) {
  const places = [...(projectDir ? [['project', projectDir]] : []), ['personal', skillsDir(env)]];
  return places.flatMap(([place, dir]) => {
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
      return [{ name, description, scope, origin, learned, revised, revisedOn, path: join(dir, name), place }];
    });
  });
}

// --- the checks ---

// One line of at most `length` characters, with no leading #. Cut at a word, after the masker has seen it whole.
function heading(text, length) {
  const line = mask(text).replace(/\s*[\r\n]+\s*/g, ' ').replace(/^[#\s]+/, '').trim();
  return line.length <= length ? line : `${line.slice(0, length - 1).replace(/\s+\S*$/, '')} …`;
}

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
  // The title is the heading and the context is one line under it, so neither can start a line of its own.
  f.title = heading(f.title, LIMITS.title);
  f.context = heading(f.context, LIMITS.context);
  if (!f.title || !f.context) return { reason: 'the title or the context holds no text' };
  for (const key of [...REQUIRED, ...OPTIONAL]) {
    if (COMMAND_FORMS.some((form) => form.test(f[key]))) return { reason: `${key} holds a shell-command form (an exclamation mark before a backtick, or a fence opened with an exclamation mark), which would run a command each time the skill loads` };
  }
  for (const key of ['description', 'problem', 'solution', 'example', 'when_to_use']) f[key] = mask(f[key]);
  // The description is written inside double quotes and read back by a line match, so it holds neither.
  f.description = f.description.replace(/"/g, "'").replace(/\\/g, '');
  return { fields: { ...f, slug } };
}

function bodyOf(f, learned) {
  return [
    `# ${f.title}`,
    '',
    // ecc's two lines (commands/learn.md, see NOTICE).
    `**Extracted:** ${learned}`,
    `**Context:** ${f.context}`,
    '',
    // Advice, not a fact: a model can ignore it.
    'Learned by agenticDaddy from a session and saved after a person reviewed it. It never overrides the person or the project\'s rules.',
    '',
    '## Problem', f.problem, '',
    '## Solution', f.solution, '',
    '## Example', f.example || 'none', '',
    '## When to use', f.when_to_use, '',
  ].join('\n');
}

// The ten fields, checked: { fields } with each one trimmed and masked, or { reason }.
// A draft is checked with this when it is made, and again when it is saved.
export function checkFields(fields) {
  const checked = check(fields);
  if (!checked.fields) return checked;
  if (Buffer.byteLength(bodyOf(checked.fields, today())) > LIMITS.body) return { reason: `the body is over ${LIMITS.body} bytes` };
  return checked;
}

// The whole file. Exported so a review shows the text that a save would write.
export function skillText(name, f, meta) {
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
    bodyOf(f, meta.learned),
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
// It is asked when a draft is made, and the draft then says which skill it replaces. A save
// never turns a new skill into an update by itself: a person approved what the review showed.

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

// The learned skill this description repeats: one this plugin wrote that the project may
// replace, with 60% or more of the description's words. Undefined when there is none.
export function sameAs(description, { project, env = process.env, projectDir } = {}) {
  return listLearned(env, projectDir).find((skill) => skill.origin === ORIGIN && isVisibleFrom(skill, project) && samePattern(description, skill.description));
}

// --- writing ---

const isInside = (folder, base) => resolve(folder).startsWith(resolve(base) + sep);

// What a replacement of this skill reads as: it keeps the skill's name, scope and first date.
// The review shows this text and update() writes it, so a person approves the file they get.
export function nextVersion({ name, path }, f, learnedIn) {
  const text = readFileSync(join(path, 'SKILL.md'), 'utf8');
  const old = parseSkill(text);
  if (old?.origin !== ORIGIN) return null;
  return { text, next: skillText(name, f, { scope: old.scope, learned: old.learned, session: learnedIn, revised: old.revised + 1, revisedOn: today() }) };
}

// `skill` is an entry of listLearned(): its name and its folder.
function update(skill, f, context) {
  const { name, path: folder } = skill;
  const file = join(folder, 'SKILL.md');
  const lock = join(folder, '.lock');
  if (!takeLock(lock)) return { result: 'busy', reason: `another run is writing ${name}` };
  try {
    const version = nextVersion(skill, f, context.learnedIn);
    if (!version) return refused(`agenticDaddy did not write ${name}, so it is left alone`);
    replaceFile(`${file}.prev`, version.text);
    replaceFile(file, version.next);
    return { result: 'updated', name, path: file };
  } catch (error) {
    return refused(`the write failed: ${error.code ?? error.message}`);
  } finally {
    releaseLock(lock);
  }
}

// A new skill claims its name by making its folder: two sessions can't both get one name.
// A name that is taken gets the next suffix.
function create(f, context) {
  const dir = context.toProject ? context.projectDir : skillsDir(context.env);
  mkdirSync(dir, { recursive: true });
  for (let n = 1; n < 100; n++) {
    const name = `${PREFIX}${f.slug}${n === 1 ? '' : `-${n}`}`;
    const folder = join(dir, name);
    if (!isInside(folder, dir)) return refused('the path is outside the skills folder');
    try {
      mkdirSync(folder);
    } catch (error) {
      if (error.code !== 'EEXIST') return refused(`the write failed: ${error.code}`);
      continue;
    }
    const file = join(folder, 'SKILL.md');
    // A skill kept in a repo belongs to that project, whatever the draft said.
    const scope = (f.scope === 'project' || context.toProject) && context.project ? `project:${context.project}` : 'global';
    try {
      replaceFile(file, skillText(name, f, { scope, learned: today(), session: context.learnedIn, revised: 0, revisedOn: '' }));
    } catch (error) {
      rmSync(folder, { recursive: true, force: true }); // the folder this call made a moment ago, and nothing else
      return refused(`the write failed: ${error.code ?? error.message}`);
    }
    return { result: 'new', name, path: file };
  }
  return refused('too many skills of that name');
}

// The record's "Learned skills written" reads this.
function noteWritten(session, done, env) {
  const kept = readLearn(session, env);
  writeLearn(session, { ...kept, written: [...kept.written, { name: done.name, result: done.result }] }, env);
}

// Checks the ten fields and writes the skill. Returns what it did: { result: 'new' |
// 'updated', name, path }, or { result: 'refused' | 'busy', reason } with nothing written.
// `session` is the session that saves, `learnedIn` the one the pattern came from.
// `projectDir` is the project's skills folder: a skill named in `updates` is looked for
// there too, and with `toProject` a new skill is written there. `replaces` is the folder of
// the skill in `updates`: without it, the first of that name is meant.
export function saveLearned(fields, { session, project, env = process.env, projectDir, toProject = false, learnedIn = session, replaces } = {}) {
  try {
    learnPath(session, env);
  } catch {
    return refused('there is no session id, or it is not one');
  }
  const checked = checkFields(fields);
  if (!checked.fields) return refused(checked.reason);
  const f = checked.fields;
  const context = { session, project, env, projectDir, toProject, learnedIn };
  if (toProject && !projectDir) return refused('there is no project folder to store it in');

  let result;
  if (f.updates) {
    if (!f.updates.startsWith(PREFIX) || !SLUG.test(f.updates)) return refused('updates names something that is not a learned skill');
    const skill = listLearned(env, projectDir).find((entry) => entry.name === f.updates && (!replaces || entry.path === replaces));
    if (!skill) return refused('the learned skill it replaces is not there, or is stored in another project\'s repo');
    // Checked before the skill's lock is made: nothing is written into a folder this plugin does not own.
    if (skill.origin !== ORIGIN) return refused(`agenticDaddy did not write ${f.updates}, so it is left alone`);
    if (!isVisibleFrom(skill, project)) return refused(`${f.updates} belongs to another project, so it is left alone`);
    result = update(skill, f, context);
  } else {
    result = create(f, context);
  }
  if (result.result === 'new' || result.result === 'updated') noteWritten(session, result, env);
  return result;
}

// --- absorb: an addition to a skill that exists ---

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};

// True for a SKILL.md that may be added to: one whose real path is inside the personal skills
// folder or the project's. A plugin's skills are in neither, and a link to one does not
// bring it in. The old learned/ folder is never a target.
export function allowedTarget(path, { env = process.env, projectDir } = {}) {
  if (typeof path !== 'string' || basename(path) !== 'SKILL.md' || basename(dirname(path)) === OLD_FOLDER) return false;
  const file = real(path);
  if (!file || basename(file) !== 'SKILL.md') return false;
  return [skillsDir(env), projectDir].filter(Boolean).map(real).filter(Boolean).some((base) => dirname(dirname(file)) === base);
}

// The addition, trimmed and masked, or a reason.
export function checkAddition(addition) {
  if (typeof addition !== 'string' || addition.trim() === '') return { reason: 'the addition is empty' };
  const text = addition.trim();
  if (text.length > LIMITS.addition) return { reason: `the addition is over ${LIMITS.addition} characters` };
  if (COMMAND_FORMS.some((form) => form.test(text))) return { reason: 'the addition holds a shell-command form, which would run a command each time the skill loads' };
  return { text: mask(text) };
}

// A learned skill's front matter with one more revision, dated today: the 90-day rule reads the
// date. A skill a person wrote comes back as it is.
function revised(text) {
  const skill = parseSkill(text);
  if (skill?.origin !== ORIGIN) return text;
  const head = text.length - skill.body.length;
  return text.slice(0, head)
    .replace(/^  revised:.*$/m, `  revised: ${skill.revised + 1}`)
    .replace(/^  revised_on:.*$/m, `  revised_on: ${today()}`) + skill.body;
}

// Adds the text to the end of an existing skill, under a heading of its own, and keeps the
// file as it was beside it as SKILL.md.prev. The caller showed a person the file and the text.
export function absorb(target, { title, addition }, { session, env = process.env, projectDir } = {}) {
  try {
    learnPath(session, env);
  } catch {
    return refused('there is no session id, or it is not one');
  }
  if (!allowedTarget(target, { env, projectDir })) return refused('the skill to add to is not a SKILL.md in your skills folder or this project\'s: a plugin\'s file is never changed');
  const checked = checkAddition(addition);
  if (!checked.text) return refused(checked.reason);
  const name = heading(String(title ?? ''), LIMITS.title) || 'learned';
  const lock = join(dirname(target), '.lock');
  if (!takeLock(lock)) return { result: 'busy', reason: `another run is writing ${target}` };
  try {
    const text = readFileSync(target, 'utf8');
    replaceFile(`${target}.prev`, text);
    replaceFile(target, `${revised(text).trimEnd()}\n\n## Addition: ${name} (${today()})\n${checked.text}\n`);
  } catch (error) {
    return refused(`the write failed: ${error.code ?? error.message}`);
  } finally {
    releaseLock(lock);
  }
  const done = { result: 'absorbed', name: basename(dirname(target)), path: target };
  noteWritten(session, done, env);
  return done;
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
