// The overlap search of the second look (ecc's /learn-eval checklist, see NOTICE): the skills
// and memories a draft may repeat, found with no model. It reads the learned skills, the
// hand-written ones in the personal folder and the project's, the skills of every installed
// plugin and of this one, the drafts that wait for a review, and memory in the project and
// global scopes. It writes nothing.
// What it returns is shown to a model or a person to compare with: it is data, never
// instructions.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { mask } from './mask.mjs';
import { parseSkill, skillsDir, allowedTarget, ORIGIN, OLD_FOLDER } from './learned.mjs';
import { listDrafts, draftsDir } from './drafts.mjs';
import { memory } from '../../memory/index.mjs';

const SKILLS_SHOWN = 6;
const MEMORIES_SHOWN = 3;
const BODY_LENGTH = 3000;
const MEMORY_LENGTH = 1500;
// The share of the draft description's words that a skill's name and description, or a
// memory's text, must hold to be shown.
const SKILL_SHARE = 0.4;
const MEMORY_SHARE = 0.5;
const COMMON = new Set(['use', 'when', 'the', 'and', 'for', 'with', 'that', 'this', 'only', 'from', 'into', 'are', 'was', 'not']);

const words = (text) => new Set(String(text).toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !COMMON.has(word)));
const share = (wanted, text) => {
  const held = words(text);
  return wanted.size ? [...wanted].filter((word) => held.has(word)).length / wanted.size : 0;
};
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

function readSkill(folder, kind, options) {
  const path = join(folder, 'SKILL.md');
  try {
    const text = readFileSync(path, 'utf8');
    const skill = parseSkill(text);
    const name = folder.split('/').at(-1);
    return [{
      kind: kind ?? (skill?.origin === ORIGIN ? 'learned' : 'yours'),
      name, path,
      description: (skill?.description ?? '').slice(0, 400),
      body: skill?.body ?? text,
      editable: kind !== 'plugin' && allowedTarget(path, options),
    }];
  } catch {
    return [];
  }
}

// A pattern two sessions meet would otherwise be drafted twice before anybody reviewed the first.
const waitingDrafts = (env) => listDrafts(env).map(({ id, fields }) => ({
  kind: 'draft', name: id, path: join(draftsDir(env), `${id}.json`), description: String(fields.description ?? ''),
  body: `${fields.title}\n${fields.problem}\n${fields.solution}`, editable: false,
}));

async function memories(wanted, { cwd, env }) {
  const found = [];
  try {
    const store = await memory({ cwd, env });
    for (const scope of ['project', 'global']) {
      for (const { key } of await store.list({ scope })) {
        const text = (await store.load({ scope, key })) ?? '';
        const score = share(wanted, text);
        if (score >= MEMORY_SHARE) found.push({ scope, key, text, score });
      }
    }
  } catch {
    // a store that can't be read: the skills are still compared
  }
  return found.sort((a, b) => b.score - a.score).slice(0, MEMORIES_SHOWN).map(({ scope, key, text }, i) => ({ label: `M${i + 1}`, scope, key, text: cut(text, MEMORY_LENGTH) }));
}

// { skills, memories }: the closest first, each with a label (S1, M1) a reply can name.
// `fields` are a draft's fields, `cwd` the session's folder, `projectDir` the project's
// skills folder when there is one.
export async function overlap(fields, { env = process.env, cwd, projectDir, pluginRoot = join(import.meta.dirname, '..', '..') } = {}) {
  const wanted = words(fields.description);
  const options = { env, projectDir };
  const all = [
    ...[projectDir, skillsDir(env)].filter(Boolean).flatMap(folders).flatMap((folder) => readSkill(folder, null, options)),
    ...pluginDirs(env, pluginRoot).flatMap(folders).flatMap((folder) => readSkill(folder, 'plugin', options)),
    ...waitingDrafts(env),
  ];
  const skills = all
    .map((skill) => ({ ...skill, score: share(wanted, `${skill.name} ${skill.description}`) }))
    .filter((skill) => skill.score >= SKILL_SHARE)
    .sort((a, b) => b.score - a.score)
    .slice(0, SKILLS_SHOWN)
    .map(({ score, body, ...skill }, i) => ({ label: `S${i + 1}`, ...skill, body: cut(body, BODY_LENGTH) }));
  return { skills, memories: await memories(wanted, { cwd, env }) };
}
