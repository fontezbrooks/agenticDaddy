// The overlap search of the second look (ecc's /learn-eval checklist, see NOTICE): the skills
// and memories a pattern may repeat, found with no model. It reads the learned skills, those a
// person switched off too, the hand-written ones in the personal folder and the project's,
// the skills of every installed plugin and of this one, and memory in the project and global
// scopes. It writes nothing.
// What it returns is shown to a model to compare with: it is data, never instructions.
import { readFileSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { mask } from './mask.mjs';
import { parseSkill, skillsDir, changeable, listLearned, isVisibleFrom, SWITCHED_OFF, ORIGIN } from './learned.mjs';
import { project } from './state.mjs';
import { memory } from '../../memory/index.mjs';

const SKILLS_SHOWN = 5;
const MEMORIES_SHOWN = 3;
const BODY_LENGTH = 1500;
const MEMORY_LENGTH = 1500;
const DESCRIPTION_LENGTH = 400;
// What an entry must score to be shown: 0 when it holds none of the pattern's words, and over 1
// when it holds nearly all of them.
const LEAST_SCORE = 0.35;
// The folder of the 17 files ecc's /learn wrote. Nothing reads or changes it (Fontez, 14 December 2026).
const OLD_FOLDER = 'learned';
const COMMON = new Set(['use', 'when', 'the', 'and', 'for', 'with', 'that', 'this', 'only', 'from', 'into', 'are', 'was', 'not']);

const tokens = (text) => String(text).toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !COMMON.has(word));
// The closest entries first (BM25, the usual ranking of a text search): a word few entries hold
// says much, a word many hold ("test", "error") says little, and a long text does not win by
// its length. An entry's `head`, a skill's name and description, counts three times its body.
// ponytail: whole words, no stemming and no meaning. A skill that says the same in other
// words is missed here. The person who is told about the new skill is the one who notices.
const K = 1.2;
const B = 0.75;
function closest(wanted, entries, count) {
  const texts = entries.map((entry) => {
    const held = new Map();
    for (const word of [...tokens(entry.head), ...tokens(entry.head), ...tokens(entry.head), ...tokens(entry.body)]) held.set(word, (held.get(word) ?? 0) + 1);
    return { held, length: [...held.values()].reduce((sum, n) => sum + n, 0) };
  });
  const average = texts.reduce((sum, text) => sum + text.length, 0) / (texts.length || 1);
  const weight = [...wanted].map((word) => [word, Math.log(1 + entries.length / Math.max(1, texts.filter(({ held }) => held.has(word)).length))]);
  const all = weight.reduce((sum, [, w]) => sum + w, 0) || 1;
  const score = ({ held, length }) => weight.reduce((sum, [word, w]) => {
    const n = held.get(word) ?? 0;
    return sum + (w * n * (K + 1)) / (n + K * (1 - B + (B * length) / average));
  }, 0) / all;
  return entries.map((entry, i) => ({ ...entry, score: score(texts[i]) })).filter((entry) => entry.score >= LEAST_SCORE).sort((x, y) => y.score - x.score).slice(0, count);
}
// Masked whole, then cut.
const cut = (text, length) => {
  const masked = mask(text);
  return masked.length > length ? `${masked.slice(0, length)} [cut]` : masked;
};

const folders = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.name !== OLD_FOLDER && !entry.name.startsWith('.')).map((entry) => join(dir, entry.name));
  } catch {
    return [];
  }
};

// The skills folder of each installed plugin, and of this one.
function pluginDirs(env, pluginRoot) {
  let installed = [];
  try {
    const listed = JSON.parse(readFileSync(join(env.HOME, '.claude', 'plugins', 'installed_plugins.json'), 'utf8')).plugins;
    installed = Object.values(listed ?? {}).flat().map((entry) => entry?.installPath).filter((path) => typeof path === 'string');
  } catch {
    // no plugins file: this plugin's own skills only
  }
  return [...new Set([...installed, pluginRoot])].map((path) => join(path, 'skills'));
}

// What an entry is to the run. Only "learned" may be added to.
//   learned  a learned skill this save may change     fixed  another learned skill
//   off      one the person switched off              yours  a skill a person wrote    plugin  a plugin's
function readSkill(folder, plugin, { project, own }) {
  const path = join(folder, 'SKILL.md');
  try {
    const text = readFileSync(path, 'utf8');
    const skill = parseSkill(text);
    // Another project's learned skill: a pattern from here is neither covered by it nor added to it.
    if (skill?.origin === ORIGIN && !isVisibleFrom(skill, project)) return [];
    const kind = plugin ? 'plugin' : skill?.origin !== ORIGIN ? 'yours' : own.has(folder) ? 'learned' : 'fixed';
    return [{ kind, name: basename(folder), path, description: skill?.description ?? '', body: skill?.body ?? text }];
  } catch {
    return [];
  }
}

function switchedOff({ env, projectDir, project }) {
  return listLearned(env, projectDir, ['disabled']).filter((skill) => skill.origin === ORIGIN && isVisibleFrom(skill, project)).map(({ name, description, path }) => {
    const file = join(path, SWITCHED_OFF);
    return { kind: 'off', name, path: file, description, body: parseSkill(readFileSync(file, 'utf8'))?.body ?? '' };
  });
}

async function memories(wanted, { cwd, env }) {
  const found = [];
  try {
    const store = await memory({ cwd, env });
    for (const scope of ['project', 'global']) {
      for (const { key } of await store.list({ scope })) {
        found.push({ scope, key, head: key, body: (await store.load({ scope, key })) ?? '' });
      }
    }
  } catch {
    // a store that can't be read: the skills are still compared
  }
  return closest(wanted, found, MEMORIES_SHOWN).map(({ scope, key, body }, i) => ({ label: `M${i + 1}`, scope, key, text: cut(body, MEMORY_LENGTH) }));
}

// { skills, memories }: the closest first, each with a label (S1, M1) a reply can name.
// `fields` are a pattern's fields, `cwd` the session's folder, `projectDir` the project's
// skills folder when there is one, and `toProject` says the save is for that folder.
export async function overlap(fields, { env = process.env, cwd, projectDir, toProject = false, pluginRoot = join(import.meta.dirname, '..', '..') } = {}) {
  const wanted = new Set(tokens(`${fields.title} ${fields.description}`));
  const options = { env, projectDir, toProject, project: project(cwd ?? '.') };
  const own = new Set(changeable(options).map((skill) => skill.path));
  const all = [
    ...[projectDir, skillsDir(env)].filter(Boolean).flatMap(folders).flatMap((folder) => readSkill(folder, false, { ...options, own })),
    ...pluginDirs(env, pluginRoot).flatMap(folders).flatMap((folder) => readSkill(folder, true, { ...options, own })),
    ...switchedOff(options),
  ];
  const skills = closest(wanted, all.map((skill) => ({ ...skill, head: `${skill.name} ${skill.description}` })), SKILLS_SHOWN)
    .map(({ score, head, body, ...skill }, i) => ({ label: `S${i + 1}`, ...skill, description: cut(skill.description, DESCRIPTION_LENGTH), body: cut(body, BODY_LENGTH) }));
  return { skills, memories: await memories(wanted, { cwd, env }) };
}
