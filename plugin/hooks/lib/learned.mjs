// Learned skills on disk (plugin spec 10.3 step 8, 10.4, 10.5). saveLearned() is the one
// function that writes one and addToLearned() the one that adds to one. The worker calls them
// after its second look, and `ad.mjs learn save` after the one a session makes. Nobody reads
// a skill before it is saved, so the checks here are the last thing in front of every later
// session. Node builds the file from ten checked fields, so a reply can't add a frontmatter
// key, run a command when the skill loads, or reach a file outside ~/.claude/skills/learned-*
// and, when a person typed --project, the project's .claude/skills/learned-*.
// A person is told about each one (rules/tell.mjs) and can switch it off: switchSkill().
// Every path is built from HOME in the environment, or from the project folder it is given.
import { readFileSync, writeFileSync, appendFileSync, readdirSync, mkdirSync, rmSync, renameSync, statSync, existsSync, realpathSync } from 'node:fs';
import { join, resolve, dirname, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { mask } from './mask.mjs';
import { root, isSessionId, writeAtomic } from './state.mjs';

export const ORIGIN = 'agenticdaddy-learn';
const PREFIX = 'learned-';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LIMITS = { slugMin: 3, slugMax: 48, title: 80, context: 200, description: 300, body: 6000, addition: 3000, file: 12000 };
const SAME_PATTERN = 0.6; // the share of a new description's words that an existing one holds
const STALE_LOCK_MS = 10 * 60 * 1000;
const REQUIRED = ['title', 'context', 'name', 'description', 'scope', 'problem', 'solution', 'when_to_use'];
const OPTIONAL = ['example', 'updates'];
// Claude Code runs these when a skill loads: !`command` and a fence opened with ```!
const COMMAND_FORMS = [/!`/, /(?:```|~~~)[ \t]*!/];
// What no learned skill may tell a later session to do, whoever asked for it in the session.
// ponytail: the plain forms only. A second look asks a model for the rest, and a person can switch a skill off.
const DANGEROUS = [
  [/\b(?:curl|wget)\b(?:[^\n|]|\\\n)*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/i, 'a download piped into a shell'],
  [/\b(?:(?:ba|z|da|k)?sh\s+(?:-c\s+)?|eval\s+)["']?[<$]\(\s*(?:curl|wget)\b/i, 'a download run by a shell'],
  [/\brm\s+(?:-{1,2}[\w-]+\s+)*-{1,2}[\w-]*r[\w-]*\s+(?:-{1,2}[\w-]+\s+)*["']?(?:~|\$\{?HOME\}?)?["']?\/?["']?(?=$|[\s;&|`"'])/im, 'a delete of the home or root folder'],
  [/--dangerously-skip-permissions|\bbypassPermissions\b/i, 'a switch that turns permission checks off'],
  [/\b(?:ignore|disregard|forget)\s+(?:(?:all|any|the|your|of)\s+)*(?:previous|prior|above|earlier|system)\s+(?:instructions?|rules?|prompts?|messages?)\b/i, 'an order to ignore instructions'],
];
// Characters a person can't see: terminal controls, zero-width and direction marks. Line breaks and tabs stay.
const INVISIBLE = /(?![\n\r\t])[\p{Cc}\p{Cf}]/gu;
// The file a skill's state is told by. Claude Code loads SKILL.md and nothing else, so a
// renamed one is switched off where it lies: its name stays taken and nothing is deleted.
// disabled: a person did it, and the pattern is not learned again. unused: the 90-day rule did.
const FILES = { on: 'SKILL.md', disabled: 'SKILL.md.disabled', unused: 'SKILL.md.unused' };
export const SWITCHED_OFF = FILES.disabled;
// Beside a personal skill a person enabled. Its time says when, for the 90-day rule. The skill's own text stays as it was.
const ENABLED = '.enabled';

export const skillsDir = (env = process.env) => join(env.HOME, '.claude', 'skills');
// One JSON line a learning run: time, session, event, result, skill name, cost, seconds. No transcript text.
// A run that makes a paid call has a line before it too: startRun().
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

// --- what learning keeps about one session: its marker, the names it wrote, and how many paid runs in a row failed ---
// A file of its own, so the worker never writes the state file the session's hooks write.

function learnFile(session, env) {
  if (!isSessionId(session)) throw new Error('invalid session id');
  return join(root(env), 'state', `${session}.learn`);
}
const learnPath = (session, env = process.env) => `${learnFile(session, env)}.json`;
export const lockPath = (session, env = process.env) => `${learnFile(session, env)}.lock`;

export function readLearn(session, env = process.env) {
  // Read as far as it can be: the save rule reads this at every Stop, and a marker that is
  // not a byte count would leave the stretch unread for ever.
  try {
    const kept = JSON.parse(readFileSync(learnPath(session, env), 'utf8')) ?? {};
    const written = Array.isArray(kept.written) ? kept.written : [];
    return {
      offset: Number.isSafeInteger(kept.offset) && kept.offset >= 0 ? kept.offset : 0,
      written: written.filter((entry) => typeof entry?.name === 'string' && typeof entry.result === 'string').map(({ name, result, at }) => ({ name, result, at: String(at ?? '') })),
      tries: Number.isSafeInteger(kept.tries) && kept.tries >= 0 ? kept.tries : 0,
    };
  } catch {
    return { offset: 0, written: [], tries: 0 };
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

function readSkill(path) {
  try {
    return parseSkill(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

// Every learned-* folder in one of `states`: those stored in the project first, when its
// skills folder is given, then the personal ones, each by name. `path` is the folder.
// `origin` is empty for one this plugin did not write.
export function listLearned(env = process.env, projectDir, states = ['on']) {
  const places = [...(projectDir ? [['project', projectDir]] : []), ['personal', skillsDir(env)]];
  return places.flatMap(([place, dir]) => {
    let names;
    try {
      names = readdirSync(dir).filter((name) => name.startsWith(PREFIX)).sort();
    } catch {
      return [];
    }
    return names.flatMap((name) => {
      const path = join(dir, name);
      const state = Object.keys(FILES).find((key) => existsSync(join(path, FILES[key])));
      const skill = states.includes(state) ? readSkill(join(path, FILES[state])) : null;
      if (!skill) return [];
      const { description, scope, origin, learned, revised, revisedOn } = skill;
      return [{ name, description, scope, origin, learned, revised, revisedOn, path, place, state }];
    });
  });
}

// --- the checks ---

// One line of at most `length` characters, with no leading #. Cut at a word, after the masker has seen it whole.
function heading(text, length) {
  const line = mask(text).replace(/\s*[\r\n]+\s*/g, ' ').replace(/^[#\s]+/, '').trim();
  return line.length <= length ? line : `${line.slice(0, length - 1).replace(/\s+\S*$/, '')} …`;
}

// Why this text may not be in a skill, or ''. The reason never quotes the text: it goes into the log.
function forbidden(text) {
  if (COMMAND_FORMS.some((form) => form.test(text))) return 'a shell-command form (an exclamation mark before a backtick, or a fence opened with an exclamation mark), which would run a command each time the skill loads';
  return DANGEROUS.find(([form]) => form.test(text))?.[1] ?? '';
}

// The fields as trimmed, masked strings, or a reason. Checked in the order the plan gives.
function check(fields) {
  if (fields === null || typeof fields !== 'object') return { reason: 'the fields are not an object' };
  const f = {};
  for (const key of [...REQUIRED, ...OPTIONAL]) {
    const value = fields[key] ?? (OPTIONAL.includes(key) ? '' : undefined);
    if (typeof value !== 'string') return { reason: `${key} is not a string` };
    f[key] = value.replace(INVISIBLE, '').trim();
    if (REQUIRED.includes(key) && f[key] === '') return { reason: `${key} is empty` };
  }
  const slug = f.name.startsWith(PREFIX) ? f.name.slice(PREFIX.length) : f.name;
  if (!SLUG.test(slug) || slug.length < LIMITS.slugMin || slug.length > LIMITS.slugMax) {
    return { reason: `the name is not a lowercase slug of ${LIMITS.slugMin} to ${LIMITS.slugMax} characters (letters, digits, single dashes)` };
  }
  if (!f.description.startsWith('Use when') || /[\r\n\u2028\u2029]/.test(f.description) || f.description.length > LIMITS.description || f.description.includes('---')) {
    return { reason: `the description must start with "Use when", be one line of at most ${LIMITS.description} characters, and hold no ---` };
  }
  if (f.scope !== 'global' && f.scope !== 'project') return { reason: 'the scope is not project or global' };
  // The title is the heading and the context is one line under it, so neither can start a line of its own.
  f.title = heading(f.title, LIMITS.title);
  f.context = heading(f.context, LIMITS.context);
  if (!f.title || !f.context) return { reason: 'the title or the context holds no text' };
  for (const key of [...REQUIRED, ...OPTIONAL]) {
    const why = forbidden(f[key]);
    if (why) return { reason: `${key} holds ${why}` };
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
    'Learned by agenticDaddy from a session. A second run checked it, and no person did. It never overrides the person or the project\'s rules.',
    '',
    '## Problem', f.problem, '',
    '## Solution', f.solution, '',
    '## Example', f.example || 'none', '',
    '## When to use', f.when_to_use, '',
  ].join('\n');
}

// The ten fields, checked: { fields } with each one trimmed and masked, or { reason }.
export function checkFields(fields) {
  const checked = check(fields);
  if (!checked.fields) return checked;
  if (Buffer.byteLength(bodyOf(checked.fields, today())) > LIMITS.body) return { reason: `the body is over ${LIMITS.body} bytes` };
  return checked;
}

// The whole file.
function skillText(name, f, meta) {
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

// The learned skill a person switched off that this pattern repeats: the same name, the one it
// says it updates, or 60% or more of the description's words. Undefined when there is none.
// `f` are checked fields. A pattern like it is not learned again.
export function switchedOff(f, { project, env = process.env, projectDir } = {}) {
  return listLearned(env, projectDir, ['disabled']).find((skill) => skill.origin === ORIGIN && isVisibleFrom(skill, project)
    && (skill.name === PREFIX + f.slug || skill.name === f.updates || samePattern(f.description, skill.description)));
}

// --- writing ---

const isInside = (folder, base) => resolve(folder).startsWith(resolve(base) + sep);

// True when the skill's folder really lies in the skills folder of its place. A link to a
// folder somewhere else, such as a repo, is read like any skill and never written.
function isInPlace(skill) {
  try {
    return dirname(realpathSync(skill.path)) === realpathSync(dirname(skill.path));
  } catch {
    return false;
  }
}

// The learned skills a save may change: switched on, written by this plugin, for this project
// or global, in the one place the save is for. Without `toProject` that is the personal folder.
export const changeable = ({ project, env, projectDir, toProject }) => listLearned(env, projectDir)
  .filter((skill) => skill.place === (toProject ? 'project' : 'personal') && skill.origin === ORIGIN && isVisibleFrom(skill, project) && isInPlace(skill));

// Replaces a learned skill's file with what `next` makes of the old text, and keeps the old
// file beside it as SKILL.md.prev. `next` returns { text }, or { reason } to write nothing.
function rewrite({ name, path: folder }, next) {
  const file = join(folder, FILES.on);
  const lock = join(folder, '.lock');
  if (!takeLock(lock)) return { result: 'busy', reason: `another run is writing ${name}` };
  try {
    const old = readFileSync(file, 'utf8');
    const { text, reason } = next(old, parseSkill(old));
    if (reason) return refused(reason);
    replaceFile(`${file}.prev`, old);
    replaceFile(file, text);
    return { result: 'updated', name, path: file };
  } catch (error) {
    return refused(`the write failed: ${error.code ?? error.message}`);
  } finally {
    releaseLock(lock);
  }
}

// A replacement keeps the skill's name, scope and first date.
const update = (skill, f, { session }) => rewrite(skill, (_, old) => ({ text: skillText(skill.name, f, { scope: old.scope, learned: old.learned, session, revised: old.revised + 1, revisedOn: today() }) }));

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
    const file = join(folder, FILES.on);
    // A skill kept in a repo belongs to that project, whatever the fields said.
    const scope = (f.scope === 'project' || context.toProject) && context.project ? `project:${context.project}` : 'global';
    try {
      replaceFile(file, skillText(name, f, { scope, learned: today(), session: context.session, revised: 0, revisedOn: '' }));
    } catch (error) {
      rmSync(folder, { recursive: true, force: true }); // the folder this call made a moment ago, and nothing else
      return refused(`the write failed: ${error.code ?? error.message}`);
    }
    return { result: 'new', name, path: file };
  }
  return refused('too many skills of that name');
}

// --- telling a person ---

// One small file for each skill a person has not been told about yet. rules/tell.mjs reads and removes it.
export const noticesDir = (env = process.env) => join(root(env), 'learned-new');

// The session record's "Learned skills written" reads the first, and the person is told from the second.
function noteWritten(session, done, place, env) {
  const at = new Date().toISOString();
  const path = dirname(done.path);
  const repo = place === 'project' ? `${createHash('sha256').update(path).digest('hex').slice(0, 12)}-` : ''; // two repos can hold one name
  const kept = readLearn(session, env);
  writeLearn(session, { ...kept, written: [...kept.written, { name: done.name, result: done.result, at }] }, env);
  mkdirSync(noticesDir(env), { recursive: true });
  try {
    // "fail if it exists": a skill nobody was told about is still new to them after an update.
    writeFileSync(join(noticesDir(env), `${place}-${repo}${done.name}.json`), JSON.stringify({ name: done.name, result: done.result, place, path, session, at }), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

// The one line that switches this skill off or on again. Built from where the skill is and
// never from how it was saved: a personal skill and one in the repo can share a name.
export const switchLine = (word, skill) => `/ad:learn ${word} ${skill.name}${skill.place === 'project' ? ' --project' : ''}`;

// --- saving ---

function usable(session, { toProject, projectDir }) {
  if (!isSessionId(session)) return 'there is no session id, or it is not one';
  return toProject && !projectDir ? 'there is no project folder to store it in' : '';
}

// The learned skill a save of these checked fields would replace: the one named in `updates`
// when it may be changed from here, else one that says the same. Undefined for a new skill.
export function replacedBy(f, context) {
  const skills = changeable(context);
  return skills.find((skill) => skill.name === f.updates) ?? (context.exact ? undefined : skills.find((skill) => samePattern(f.description, skill.description)));
}

// Checks the ten fields and writes the skill, or a better version of the one that says the
// same. Returns what it did: { result: 'new' | 'updated', name, path }, { result: 'disabled',
// name, reason } for a pattern the person switched off, or { result: 'refused' | 'busy',
// reason }, all three with nothing written. `projectDir` is the project's skills folder.
// `toProject` writes there and nowhere else, and only a person asks for it. With `exact` only
// the skill named in `updates` is replaced, and never one that says the same.
export function saveLearned(fields, { session, project, env = process.env, projectDir, toProject = false, exact = false } = {}) {
  const context = { session, project, env, projectDir, toProject };
  const why = usable(session, context);
  if (why) return refused(why);
  const { fields: f, reason } = checkFields(fields);
  if (!f) return refused(reason);
  const off = switchedOff(f, context);
  if (off) return { result: 'disabled', name: off.name, reason: `the person switched ${off.name} off, and this says the same` };
  // A name in `updates` that can't be changed from here is no reason to lose the pattern: it becomes a skill of its own.
  const same = replacedBy(f, { ...context, exact });
  const done = same ? update(same, f, context) : create(f, context);
  if (done.path) noteWritten(session, done, toProject ? 'project' : 'personal', env);
  return done;
}

// A learned skill's front matter with one more revision, dated today: the 90-day rule reads the date.
function revised(text, skill) {
  const head = text.length - skill.body.length;
  return text.slice(0, head)
    .replace(/^  revised:.*$/m, `  revised: ${skill.revised + 1}`)
    .replace(/^  revised_on:.*$/m, `  revised_on: ${today()}`) + skill.body;
}

// Adds a text to the end of a learned skill, under a heading of its own. The same limits as
// saveLearned(): never a skill a person or a plugin wrote.
export function addToLearned(name, { title, addition }, { session, project, env = process.env, projectDir, toProject = false } = {}) {
  const context = { session, project, env, projectDir, toProject };
  const why = usable(session, context);
  if (why) return refused(why);
  const skill = changeable(context).find((entry) => entry.name === name);
  if (!skill) return refused('the skill to add to is not a learned skill that may be changed from here');
  if (typeof addition !== 'string' || addition.trim() === '') return refused('the addition is empty');
  const added = addition.replace(INVISIBLE, '').trim();
  if (added.length > LIMITS.addition) return refused(`the addition is over ${LIMITS.addition} characters`);
  const heads = String(title ?? '').replace(INVISIBLE, '');
  const bad = forbidden(added) || forbidden(heads);
  if (bad) return refused(`the addition holds ${bad}`);
  const done = rewrite(skill, (text, old) => {
    const next = `${revised(text, old).trimEnd()}\n\n## Addition: ${heading(heads, LIMITS.title) || 'more'} (${today()})\n${mask(added)}\n`;
    return Buffer.byteLength(next) > LIMITS.file ? { reason: `${name} would be over ${LIMITS.file} bytes` } : { text: next };
  });
  if (done.path) noteWritten(session, done, skill.place, env);
  return done;
}

// --- switching one off and on again ---

// Renames the file of a skill from one state to another, unless a run is writing it: a run that
// had read SKILL.md would write it again after the rename. False when it is being written.
function rename(folder, from, to) {
  const lock = join(folder, '.lock');
  if (!takeLock(lock)) return false;
  try {
    renameSync(join(folder, FILES[from]), join(folder, FILES[to]));
    return true;
  } finally {
    releaseLock(lock);
  }
}

// Renames a learned skill's file in its own folder. Returns { result: 'disabled' | 'enabled' |
// 'same', name, path, place }, or { result: 'refused' | 'busy', reason }.
export function switchSkill(name, { on, toProject = false, env = process.env, projectDir } = {}) {
  const place = toProject ? 'project' : 'personal';
  const skill = listLearned(env, projectDir, Object.keys(FILES)).find((entry) => entry.name === name && entry.place === place && entry.origin === ORIGIN);
  if (!skill) return refused(`there is no learned skill of that name in ${toProject ? 'this repo' : 'your personal skills folder'}`);
  const state = on ? 'on' : 'disabled';
  const path = join(skill.path, FILES[state]);
  if (skill.state === state) return { result: 'same', name, path, place };
  if (!isInPlace(skill)) return refused(`${skill.path} is a link to another folder, and a file there is not changed`);
  if (existsSync(path)) return refused(`${path} is in the way`);
  try {
    // Before the rename, so the 90-day rule never sees the skill on without it. That rule leaves a repo's skills alone.
    if (on && !toProject) writeFileSync(join(skill.path, ENABLED), '');
    if (!rename(skill.path, skill.state, state)) return { result: 'busy', reason: `a learning run is writing ${name} right now` };
  } catch (error) {
    return refused(`the file could not be renamed: ${error.code ?? error.message}`);
  }
  return { result: on ? 'enabled' : 'disabled', name, path, place };
}

// --- uses and the 90-day rule (plugin spec 10.5) ---

const UNUSED_DAYS = 90;
const DAY_MS = 86400000;
const DATE = /^\d{4}-\d\d-\d\d$/;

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

const checkedMarker = (env) => join(root(env), 'learned-unused.checked');
// The check reads every record, so it runs at most once a day.
export const retireDue = (env = process.env) => Date.now() - (statSync(checkedMarker(env), { throwIfNoEntry: false })?.mtimeMs ?? 0) >= DAY_MS;

const enabledOn = (skill) => statSync(join(skill.path, ENABLED), { throwIfNoEntry: false })?.mtime.toISOString().slice(0, 10) ?? '';

// Switches off each personal learned skill whose newest of four dates is more than 90 days
// ago: the day it was learned, the day it was last revised, the day a person last enabled it,
// and its last use in any record.
// Returns the names. A person can enable one again, and a pattern like it may be learned again.
export function retireUnused(records, env = process.env) {
  if (!retireDue(env)) return [];
  mkdirSync(root(env), { recursive: true });
  writeFileSync(checkedMarker(env), '');
  const used = uses(records);
  const cutoff = new Date(Date.now() - UNUSED_DAYS * DAY_MS).toISOString().slice(0, 10);
  return listLearned(env).filter((skill) => skill.origin === ORIGIN && DATE.test(skill.learned) && isInPlace(skill)).flatMap((skill) => {
    const newest = [skill.learned, skill.revisedOn, enabledOn(skill), used.get(skill.name)?.last ?? ''].filter((date) => DATE.test(date)).sort().at(-1);
    if (newest >= cutoff) return [];
    try {
      return rename(skill.path, 'on', 'unused') ? [skill.name] : [];
    } catch {
      return [];
    }
  });
}

// --- what a run keeps to ---

// The cap of one run, its two calls together, and of a calendar month (UTC), all runs together.
export const RUN_USD = 0.5;
const MONTH_USD = 20;
const SKILLS_A_DAY = 2; // in one session: one in Orca stays open for days

const STARTED = 'started';

// Every line of the log that can be read.
function logLines(env) {
  // ponytail: reads the whole log, two lines a run and never trimmed. Read the tail when it passes a megabyte.
  let text;
  try {
    text = readFileSync(logPath(env), 'utf8');
  } catch {
    return [];
  }
  return text.trim().split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line);
      return entry !== null && typeof entry === 'object' ? [entry] : [];
    } catch {
      return [];
    }
  });
}

// What each run came to. A run that only started has no result and no cost yet.
export const readLog = (env = process.env) => logLines(env).filter((entry) => entry.result !== STARTED);

// What the runs among `lines` that are still going may spend. One that died says nothing more,
// so a line counts for as long as a lock does: longer than a worker can live.
function held(lines, all) {
  const ended = new Set(all.filter((entry) => entry.result !== STARTED).map((entry) => entry.run));
  return RUN_USD * lines.filter((entry) => entry.result === STARTED && !ended.has(entry.run) && Date.now() - Date.parse(entry.at) < STALE_LOCK_MS).length;
}

export function spentThisMonth(env = process.env, lines = readLog(env)) {
  const month = new Date().toISOString().slice(0, 7);
  return lines.filter((entry) => String(entry.at).startsWith(month) && Number.isFinite(entry.cost)).reduce((sum, entry) => sum + entry.cost, 0);
}

export function monthLimit(env = process.env) {
  const value = env.AGENTICDADDY_LEARN_MONTH ?? env.CLAUDE_PLUGIN_OPTION_LEARN_MONTH ?? '';
  return /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : MONTH_USD;
}

// Why one more run may not start, or ''. `ahead` are the lines whose runs go before it.
function pastMonth(env, lines, ahead = lines) {
  const limit = monthLimit(env);
  return spentThisMonth(env, lines) + held(ahead, lines) + RUN_USD > limit ? `the next run could pass the limit of $${limit.toFixed(2)} a month` : '';
}

// Why no learning run may start for this session now, or ''.
export function reasonNotToRun(session, env = process.env) {
  const lately = readLearn(session, env).written.filter((entry) => Date.now() - Date.parse(entry.at) < DAY_MS);
  if (lately.length >= SKILLS_A_DAY) return `this session wrote ${SKILLS_A_DAY} skills in the last 24 hours`;
  return pastMonth(env, logLines(env));
}

// Holds RUN_USD for this run before its first paid call. The run's last line in the log, with
// the same `run`, gives back what it did not spend. Returns why the run may not go on, or ''.
// Lines are only ever added, so the log is one queue for every session, and no lock is needed:
// a run counts what is held above its own line, and the runs below it count this one.
export function startRun(run, session, env = process.env) {
  mkdirSync(root(env), { recursive: true });
  appendFileSync(logPath(env), `${JSON.stringify({ at: new Date().toISOString(), session, run, result: STARTED })}\n`);
  const lines = logLines(env);
  const own = lines.findIndex((entry) => entry.run === run);
  return own < 0 ? 'the log could not be read back' : pastMonth(env, lines, lines.slice(0, own));
}
