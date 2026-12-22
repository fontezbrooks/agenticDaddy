// The overlap search of the second look (ecc's /learn-eval checklist, see NOTICE): the skills
// and memories a pattern may repeat, found with no model. It reads the learned skills, those a
// person switched off too, the hand-written ones in the personal folder and the project's,
// the skills of every installed plugin and of this one, and memory in the project and global
// scopes. It writes nothing.
// What it returns is shown to a model to compare with: it is data, never instructions.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { memory } from "../../memory/index.ts";
import type { Env } from "./flags.ts";
import type {
  Found,
  FoundMemory,
  FoundSkill,
  SkillKind,
} from "./learn-brief.ts";
import {
  ORIGIN,
  SWITCHED_OFF,
  changeable,
  isVisibleFrom,
  listLearned,
  parseSkill,
  skillsDir,
} from "./learned.ts";
import { mask } from "./mask.ts";
import { at } from "./read.ts";
import { project as projectOf, root as ourRoot } from "./state.ts";

const SKILLS_SHOWN = 5;
const MEMORIES_SHOWN = 3;
const BODY_LENGTH = 1500;
const MEMORY_LENGTH = 1500;
const DESCRIPTION_LENGTH = 400;
// What an entry must score to be shown: 0 when it holds none of the pattern's words, and over 1
// when it holds nearly all of them.
const LEAST_SCORE = 0.35;
// The folder of the 17 files ecc's /learn wrote. Nothing reads or changes it (Fontez, 14 December 2026).
const OLD_FOLDER = "learned";
const COMMON = new Set([
  "use",
  "when",
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "only",
  "from",
  "into",
  "are",
  "was",
  "not",
]);
const NOT_A_WORD = /[^a-z0-9]+/u;

// A skill found on disk, before it is ranked and labelled.
export interface Candidate {
  readonly kind: SkillKind;
  readonly name: string;
  readonly path: string;
  readonly description: string;
  readonly body: string;
}

// What closest() ranks: a head that counts three times, and a body.
interface Ranked {
  readonly head: string;
  readonly body: string;
}

const tokens = (text: unknown): string[] =>
  String(text)
    .toLowerCase()
    .split(NOT_A_WORD)
    .filter((word) => word.length > 2 && !COMMON.has(word));
// The closest entries first (BM25, the usual ranking of a text search): a word few entries hold
// says much, a word many hold ("test", "error") says little, and a long text does not win by
// its length. An entry's `head`, a skill's name and description, counts three times its body.
// ponytail: whole words, no stemming and no meaning. A skill that says the same in other
// words is missed here. The person who is told about the new skill is the one who notices.
const K = 1.2;
const B = 0.75;

interface Counted {
  readonly held: Map<string, number>;
  readonly length: number;
}

const counted = (entry: Ranked): Counted => {
  const held = new Map<string, number>();
  for (const word of [
    ...tokens(entry.head),
    ...tokens(entry.head),
    ...tokens(entry.head),
    ...tokens(entry.body),
  ]) {
    held.set(word, (held.get(word) ?? 0) + 1);
  }
  return { held, length: [...held.values()].reduce((sum, n) => sum + n, 0) };
};

const closest = <T extends Ranked>(
  wanted: ReadonlySet<string>,
  entries: readonly T[],
  count: number
): (T & { readonly score: number })[] => {
  const texts = entries.map((entry) => ({ entry, text: counted(entry) }));
  const average =
    texts.reduce((sum, { text }) => sum + text.length, 0) / (texts.length || 1);
  const weight = [...wanted].map(
    (word) =>
      [
        word,
        Math.log(
          1 +
            entries.length /
              Math.max(
                1,
                texts.filter(({ text }) => text.held.has(word)).length
              )
        ),
      ] as const
  );
  const all = weight.reduce((sum, [, w]) => sum + w, 0) || 1;
  // The words in order, added one at a time from 0: the same sum as a reduce gives.
  const score = ({ held, length }: Counted): number => {
    let sum = 0;
    for (const [word, w] of weight) {
      const n = held.get(word) ?? 0;
      sum += (w * n * (K + 1)) / (n + K * (1 - B + (B * length) / average));
    }
    return sum / all;
  };
  return texts
    .map(({ entry, text }) => ({ ...entry, score: score(text) }))
    .filter((entry) => entry.score >= LEAST_SCORE)
    .toSorted((x, y) => y.score - x.score)
    .slice(0, count);
};
// Masked whole, then cut.
const cut = (text: string, length: number): string => {
  const masked = mask(text);
  return masked.length > length ? `${masked.slice(0, length)} [cut]` : masked;
};

const folders = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(
        (entry) => entry.name !== OLD_FOLDER && !entry.name.startsWith(".")
      )
      .map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
};

// The install paths in installed_plugins.json, or none when it is missing or can't be read.
const installedPaths = (env: Env): string[] => {
  try {
    // root() is HOME/.claude/agenticdaddy, and throws when HOME is not set.
    const parsed: unknown = JSON.parse(
      readFileSync(
        path.join(
          path.dirname(ourRoot(env)),
          "plugins",
          "installed_plugins.json"
        ),
        "utf-8"
      )
    );
    const listed = at(parsed, "plugins") ?? {};
    const entries =
      typeof listed === "object" && listed !== null
        ? Object.values(listed)
        : [];
    return entries
      .flat()
      .map((entry) => at(entry, "installPath"))
      .filter((found): found is string => typeof found === "string");
  } catch {
    // no plugins file: this plugin's own skills only
    return [];
  }
};

// The skills folder of each installed plugin, and of this one.
const pluginDirs = (env: Env, pluginRoot: string): string[] =>
  [...new Set([...installedPaths(env), pluginRoot])].map((root) =>
    path.join(root, "skills")
  );

interface Reading {
  readonly project: string;
  readonly own: ReadonlySet<string>;
}

// What an entry is to the run. Only "learned" may be added to.
//   learned  a learned skill this save may change     fixed  another learned skill
//   off      one the person switched off              yours  a skill a person wrote    plugin  a plugin's
const kindOf = (
  origin: string | undefined,
  folder: string,
  plugin: boolean,
  own: ReadonlySet<string>
): SkillKind => {
  if (plugin) {
    return "plugin";
  }
  if (origin !== ORIGIN) {
    return "yours";
  }
  return own.has(folder) ? "learned" : "fixed";
};

const readSkill = (
  folder: string,
  plugin: boolean,
  { project, own }: Reading
): Candidate[] => {
  const file = path.join(folder, "SKILL.md");
  try {
    const text = readFileSync(file, "utf-8");
    const skill = parseSkill(text);
    // Another project's learned skill: a pattern from here is neither covered by it nor added to it.
    if (skill?.origin === ORIGIN && !isVisibleFrom(skill, project)) {
      return [];
    }
    return [
      {
        kind: kindOf(skill?.origin, folder, plugin, own),
        name: path.basename(folder),
        path: file,
        description: skill?.description ?? "",
        body: skill?.body ?? text,
      },
    ];
  } catch {
    return [];
  }
};

const switchedOff = ({
  env,
  projectDir,
  project,
}: {
  readonly env: Env;
  readonly projectDir: string | undefined;
  readonly project: string;
}): Candidate[] =>
  listLearned(env, projectDir, ["disabled"])
    .filter((skill) => skill.origin === ORIGIN && isVisibleFrom(skill, project))
    .map(({ name, description, path: folder }) => {
      const file = path.join(folder, SWITCHED_OFF);
      return {
        kind: "off",
        name,
        path: file,
        description,
        body: parseSkill(readFileSync(file, "utf-8"))?.body ?? "",
      };
    });

interface Remembered extends Ranked {
  readonly scope: string;
  readonly key: string;
}

// Throws, for a value that has to be there.
const fail = (reason: string): never => {
  throw new TypeError(reason);
};

const memories = async (
  wanted: ReadonlySet<string>,
  { cwd, env }: { readonly cwd: string | undefined; readonly env: Env }
): Promise<FoundMemory[]> => {
  const found: Remembered[] = [];
  try {
    // No folder means no store: the skills are still compared.
    const store = await memory({
      cwd: cwd ?? fail("no folder to find memory in"),
      env,
    });
    // One after the other, as before: a store that fails part way keeps what came before.
    for (const scope of ["project", "global"]) {
      // oxlint-disable-next-line no-await-in-loop -- in order, as before
      for (const { key } of await store.list({ scope })) {
        // oxlint-disable-next-line no-await-in-loop -- in order, as before
        const body = (await store.load({ scope, key })) ?? "";
        found.push({ scope, key, head: key, body });
      }
    }
  } catch {
    // a store that can't be read: the skills are still compared
  }
  return closest(wanted, found, MEMORIES_SHOWN).map(
    ({ scope, key, body }, i) => ({
      label: `M${i + 1}`,
      scope,
      key,
      text: cut(body, MEMORY_LENGTH),
    })
  );
};

export interface OverlapOptions {
  readonly env?: Env;
  readonly cwd?: string | undefined;
  readonly projectDir?: string | undefined;
  readonly toProject?: boolean;
  readonly pluginRoot?: string;
}

// Every skill the session can see, of each kind, unranked: a check that must not miss one
// reads this, and not the closest few that overlap() shows.
export const skillCandidates = ({
  env = process.env,
  cwd,
  projectDir,
  toProject = false,
  pluginRoot = path.join(import.meta.dirname, "..", ".."),
}: OverlapOptions = {}): Candidate[] => {
  const project = projectOf(cwd ?? ".");
  const own = new Set(
    changeable({ env, projectDir, toProject, project }).map(
      (skill) => skill.path
    )
  );
  const reading = { project, own };
  return [
    ...[projectDir, skillsDir(env)]
      .filter((dir): dir is string => Boolean(dir))
      .flatMap(folders)
      .flatMap((folder) => readSkill(folder, false, reading)),
    ...pluginDirs(env, pluginRoot)
      .flatMap(folders)
      .flatMap((folder) => readSkill(folder, true, reading)),
    ...switchedOff({ env, projectDir, project }),
  ];
};

// { skills, memories }: the closest first, each with a label (S1, M1) a reply can name.
// `fields` are a pattern's fields, `cwd` the session's folder, `projectDir` the project's
// skills folder when there is one, and `toProject` says the save is for that folder.
export const overlap = async (
  fields: { readonly title?: unknown; readonly description?: unknown },
  {
    env = process.env,
    cwd,
    projectDir,
    toProject = false,
    pluginRoot = path.join(import.meta.dirname, "..", ".."),
  }: OverlapOptions = {}
): Promise<Found> => {
  const wanted = new Set(
    tokens(`${String(fields.title)} ${String(fields.description)}`)
  );
  const all = skillCandidates({ env, cwd, projectDir, toProject, pluginRoot });
  const skills: FoundSkill[] = closest(
    wanted,
    all.map((skill) => ({
      ...skill,
      head: `${skill.name} ${skill.description}`,
    })),
    SKILLS_SHOWN
  ).map(({ score, head, body, ...skill }, i) => ({
    label: `S${i + 1}`,
    ...skill,
    description: cut(skill.description, DESCRIPTION_LENGTH),
    body: cut(body, BODY_LENGTH),
  }));
  return { skills, memories: await memories(wanted, { cwd, env }) };
};
