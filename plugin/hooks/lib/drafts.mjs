// Drafts: what a learning run, or a typed /ad:learn, writes in place of a skill. A draft is
// one JSON file in ~/.claude/agenticdaddy/learned-drafts/. That folder is outside every
// skills folder and a draft is not a SKILL.md, so no session loads one as a skill. A draft
// becomes a skill only through `ad.mjs learn save`, after a person typed the command.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { mask } from './mask.mjs';
import { root, writeAtomic } from './state.mjs';
import { checkFields, checkAddition, allowedTarget, listLearned, isVisibleFrom, sameAs, skillText, nextVersion, takeLock, releaseLock, skillsDir, ORIGIN } from './learned.mjs';

// At most this many drafts wait. At the limit no new one is made, and a learning run makes
// no model call, so nothing is spent while nobody reviews. Nothing is deleted to make room.
export const DRAFT_LIMIT = 10;
export const DRAFTS_PER_SESSION = 2;
// What the second look decided. "drop" is not here: a dropped draft is not kept.
// "unchecked" is a draft whose second look could not be made.
const VERDICTS = ['save', 'improve', 'absorb', 'unchecked'];
const ID = /^learned-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REASON_LENGTH = 300;
const NAME_LENGTH = 120;

export const draftsDir = (env = process.env) => join(root(env), 'learned-drafts');
const fileOf = (id, env) => join(draftsDir(env), `${id}.json`);
const refused = (reason) => ({ result: 'refused', reason });
const today = () => new Date().toISOString().slice(0, 10);
const line = (text, length) => mask(String(text ?? '')).replace(/\s*[\r\n]+\s*/g, ' ').trim().slice(0, length);

function names(env) {
  try {
    return readdirSync(draftsDir(env)).filter((name) => name.endsWith('.json') && ID.test(name.slice(0, -5))).sort();
  } catch {
    return [];
  }
}

// How many drafts wait: one folder listing, for the session start.
export const waiting = (env = process.env) => names(env).length;

export function readDraft(id, env = process.env) {
  if (typeof id !== 'string' || !ID.test(id)) return null;
  try {
    const draft = JSON.parse(readFileSync(fileOf(id, env), 'utf8'));
    return draft !== null && typeof draft === 'object' && draft.fields !== null && typeof draft.fields === 'object' ? { ...draft, id } : null;
  } catch {
    return null;
  }
}

// Every draft that waits, oldest first. A file that is not a draft is skipped.
export function listDrafts(env = process.env) {
  return names(env).flatMap((name) => readDraft(name.slice(0, -5), env) ?? []).sort((a, b) => String(a.made).localeCompare(String(b.made)) || a.id.localeCompare(b.id));
}

export function removeDraft(id, env = process.env) {
  if (!readDraft(id, env)) return false;
  rmSync(fileOf(id, env), { force: true });
  return true;
}

// Runs `work` while no other session saves, drops or rewrites this draft. Null when another one is at it.
export function withDraft(id, work, env = process.env) {
  const lock = join(draftsDir(env), `${ID.test(id) ? id : 'invalid'}.lock`);
  if (!takeLock(lock)) return null;
  try {
    return work();
  } finally {
    releaseLock(lock);
  }
}

// Checks a draft and stores it. `input` is { fields, verdict, reason, checklist, absorb,
// session, project, worktree, by }. Returns { result: 'draft', id, draft }, or { result:
// 'refused' | 'limit', reason } with nothing written. With `replace`, the waiting draft of
// that id is written again and keeps who made it and when.
export function writeDraft(input, { env = process.env, projectDir, replace } = {}) {
  const old = replace === undefined ? null : readDraft(replace, env);
  if (replace !== undefined && !old) return refused(`no draft named ${line(replace, NAME_LENGTH)} is waiting`);
  const checked = checkFields(input?.fields);
  if (!checked.fields) return refused(checked.reason);
  const { slug, ...fields } = checked.fields;
  if (!VERDICTS.includes(input.verdict)) return refused(`the verdict is not one of ${VERDICTS.join(', ')}: a dropped draft is not kept`);

  let absorb = null;
  let replaces = '';
  if (input.verdict === 'absorb') {
    const into = input.absorb?.into;
    if (!allowedTarget(into, { env, projectDir })) return refused('the skill to add to is not a SKILL.md in your skills folder or this project\'s: a plugin\'s file is never changed');
    const addition = checkAddition(input.absorb.addition);
    if (!addition.text) return refused(addition.reason);
    absorb = { into, addition: addition.text };
  } else {
    // What a save would replace: the skill the run named when this project may replace it, else one that says the same.
    const named = listLearned(env, projectDir).find((skill) => skill.name === fields.updates && skill.origin === ORIGIN && isVisibleFrom(skill, input.project));
    const target = named ?? sameAs(fields.description, { project: input.project, env, projectDir });
    fields.updates = target?.name ?? '';
    replaces = target?.path ?? ''; // a personal skill and one in the repo can share a name
  }

  const checklist = { skill: line(input.checklist?.skill, NAME_LENGTH), memory: line(input.checklist?.memory, NAME_LENGTH), reusable: input.checklist?.reusable !== false, specific: input.checklist?.specific !== false };
  const draft = {
    made: old?.made ?? new Date().toISOString(),
    written: new Date().toISOString(), // a yes typed before this moment was for another text
    by: old?.by ?? (input.by === 'typed' ? 'typed' : 'run'),
    session: old?.session ?? line(input.session, NAME_LENGTH),
    project: old?.project ?? line(input.project, NAME_LENGTH),
    worktree: old?.worktree ?? String(input.worktree ?? ''),
    fields, verdict: input.verdict, reason: line(input.reason, REASON_LENGTH), checklist, absorb, replaces,
  };
  const text = JSON.stringify(draft, null, 1);
  if (old) {
    writeAtomic(fileOf(old.id, env), text);
    return { result: 'draft', id: old.id, draft: { ...draft, id: old.id } };
  }
  if (waiting(env) >= DRAFT_LIMIT) return { result: 'limit', reason: `${DRAFT_LIMIT} drafts are waiting, and that is the limit: review some with /ad:learn review` };
  mkdirSync(draftsDir(env), { recursive: true });
  for (let n = 1; n < 100; n++) {
    const id = `learned-${slug}${n === 1 ? '' : `-${n}`}`;
    try {
      writeFileSync(fileOf(id, env), text, { flag: 'wx' }); // "fail if it exists": two runs can't both get one id
      return { result: 'draft', id, draft: { ...draft, id } };
    } catch (error) {
      if (error.code !== 'EEXIST') return refused(`the write failed: ${error.code}`);
    }
  }
  return refused('too many drafts of that name');
}

// --- what a review shows ---

const tilde = (path, env) => (path.startsWith(`${env.HOME}/`) ? `~${path.slice(env.HOME.length)}` : path);
const yes = (value) => (value ? 'yes' : 'no');

// The file a save would write.
function preview({ fields, replaces, session }, name, scope) {
  if (!fields.updates) return skillText(name, fields, { scope, learned: today(), session, revised: 0, revisedOn: '' });
  try {
    return nextVersion({ name: fields.updates, path: replaces }, fields, session).next;
  } catch {
    return `${fields.updates} is not there any more, so this draft can't be saved as it is. Say so, and it is compared again.`;
  }
}

// One draft as text for a person: where it came from, the verdict and its reason, the
// checklist, the change a save would make, and the line to type for each choice. `project`
// and `worktree` are those of the session that reviews.
export function renderDraft(draft, { env = process.env, project, worktree } = {}) {
  const { id, fields: f, checklist: c = {} } = draft;
  const name = `learned-${f.name.replace(/^learned-/, '')}`;
  const verdict = draft.verdict === 'unchecked'
    ? 'Verdict: not checked. The second look was not made, so nothing compared this with the skills and memory you have.'
    : `Verdict: ${draft.verdict}. ${draft.reason}`.trimEnd();
  const lines = [
    `Draft ${id}`,
    `From: project ${draft.project}, ${String(draft.made).slice(0, 10)}, ${draft.by === 'typed' ? 'a typed /ad:learn' : 'an automatic run'}`,
    verdict,
    `Checklist: skills: ${c.skill ? `overlaps ${c.skill}` : 'no overlap'} | memory: ${c.memory ? `overlaps ${c.memory}` : 'no overlap'} | reusable: ${yes(c.reusable)} | specific: ${yes(c.specific)}`,
  ];
  const typed = [];
  if (draft.absorb) {
    lines.push(`This adds to ${tilde(draft.absorb.into, env)}, under a heading of its own. The file as it is now is kept beside it as SKILL.md.prev.`, ...draft.absorb.addition.split('\n').map((text) => `+ ${text}`));
    typed.push(['To add it', `/ad:learn save ${id}`]);
  } else {
    const isHere = Boolean(project) && project === draft.project && Boolean(worktree);
    const personal = join(skillsDir(env), name, 'SKILL.md');
    const inRepo = isHere ? join(worktree, '.claude', 'skills', name, 'SKILL.md') : '';
    if (f.updates) {
      lines.push(`This replaces ${f.updates}, ${tilde(join(draft.replaces, 'SKILL.md'), env)}. The old version is kept beside it as SKILL.md.prev.`);
      typed.push(['To save it', `/ad:learn save ${id}`]);
    } else {
      const recommendRepo = f.scope === 'project' && isHere;
      lines.push(`Recommended place: ${recommendRepo ? `this repo, ${inRepo}, because the pattern is about this codebase` : `your personal skills folder, ${tilde(personal, env)}${f.scope === 'project' ? `, shown only in project ${draft.project}` : ', because the pattern is useful in other projects'}`}`);
      typed.push(['To save it in your personal skills folder', `/ad:learn save ${id}`]);
      if (isHere) typed.push(['To save it in this repo', `/ad:learn save ${id} --project`, `  It is written to ${inRepo}. A file in the repo can be committed and pushed, and then others see it.`]);
      else lines.push(`To store it in its repo, review it in a session in project ${draft.project}.`);
    }
    const scope = f.scope === 'project' && draft.project ? `project:${draft.project}` : 'global';
    lines.push('The skill as it would be saved:', '<<<', preview(draft, name, scope).trimEnd(), '>>>');
  }
  typed.push(['To drop it', `/ad:learn drop ${id}`]);
  const width = Math.max(...typed.map(([label]) => label.length)) + 2;
  lines.push('A person types one of these. Nothing else saves or drops a draft.');
  for (const [label, command, note] of typed) lines.push(`${`${label}:`.padEnd(width)}${command}`, ...(note ? [note] : []));
  lines.push('To change it: say what to change, and it is shown again.', '');
  return lines.join('\n');
}
