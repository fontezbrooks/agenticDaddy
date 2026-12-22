// The one place each unit may write (design 3.5, check 1), and how its text is read and written.
// The list is fixed here. Everything else fails: a file in a repository, a skill the plugin ships,
// a skill a person wrote, a setting, a hook, a rule pack.
//   facts  one memory of the project, ad/facts/<slug>. The notes and handoffs a person kept are not facts.
//   skill  a folder learned-<slug> in the personal skills folder, its SKILL.md
//   lens   the lessons file of one lens of the panel, ~/.claude/agenticdaddy/panel/<lens>/lessons.md
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  rmSync,
  rmdirSync,
} from "node:fs";
import path from "node:path";

import type { Env } from "../../hooks/lib/flags.ts";
import { LIMITS, PREFIX } from "../../hooks/lib/learned-checks.ts";
import {
  ORIGIN,
  SET_ASIDE,
  SWITCHED_OFF,
  parseSkill,
  skillsDir,
} from "../../hooks/lib/learned.ts";
import { at } from "../../hooks/lib/read.ts";
import { project, root, writeAtomic } from "../../hooks/lib/state.ts";
import { memory } from "../../memory/index.ts";
import type { Unit } from "./proposal-file.ts";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const FACTS = "ad/facts/";
// The twelve lenses of the two rosters (plugin/skills/panel/rosters.md).
export const LENSES: readonly string[] = [
  "requirements",
  "examples",
  "testing",
  "architecture",
  "failure",
  "simplicity",
  "disruption",
  "competition",
  "customer",
  "risk",
  "systems",
  "plain-message",
];

export interface Place {
  readonly unit: Unit;
  readonly target: string;
  // the git root: a facts target is a memory of that project
  readonly worktree: string;
}

// One target: a skill and a lens are the person's, a fact belongs to the project of its worktree.
export const sameTarget = (a: Place, b: Place): boolean =>
  a.unit === b.unit &&
  a.target === b.target &&
  (a.unit !== "facts" || project(a.worktree) === project(b.worktree));

// The folder a person keeps a repository's own skills in, as `ad.ts learn` reads it.
export const projectSkillsDir = (worktree: string): string =>
  path.join(worktree, ".claude", "skills");

const isSlug = (text: string, min: number, max: number): boolean =>
  SLUG.test(text) && text.length >= min && text.length <= max;

// Why the unit may not write this target by its name, or "".
const nameProblem = ({ unit, target }: Place): string => {
  const rules: Readonly<Record<Unit, () => boolean>> = {
    facts: () =>
      target.startsWith(FACTS) &&
      isSlug(target.slice(FACTS.length), 1, LIMITS.slugMax),
    skill: () =>
      target.startsWith(PREFIX) &&
      isSlug(target.slice(PREFIX.length), LIMITS.slugMin, LIMITS.slugMax),
    lens: () => LENSES.includes(target),
  };
  const names: Readonly<Record<Unit, string>> = {
    facts: `a memory named ${FACTS}<slug>`,
    skill: `a folder named ${PREFIX}<slug> in the personal skills folder`,
    lens: `one of the lenses ${LENSES.join(", ")}`,
  };
  return rules[unit]()
    ? ""
    : `a ${unit} proposal may only change ${names[unit]}, not ${JSON.stringify(target.slice(0, 80))}`;
};

const skillFolder = (target: string, env: Env): string =>
  path.join(skillsDir(env), target);

const fileOf = ({ unit, target }: Place, env: Env): string =>
  unit === "skill"
    ? path.join(skillFolder(target, env), "SKILL.md")
    : path.join(root(env), "panel", target, "lessons.md");

const isLink = (file: string): boolean => {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
};

// Check 1 of the gate: why this unit may not write this target, or "".
export const targetProblem = (place: Place, env: Env = process.env): string => {
  const named = nameProblem(place);
  if (named || place.unit === "facts") {
    return named;
  }
  if (
    (place.unit === "skill" && isLink(skillFolder(place.target, env))) ||
    isLink(fileOf(place, env))
  ) {
    return "the target is a link, so a write would land somewhere else";
  }
  if (place.unit !== "skill") {
    return "";
  }
  const folder = skillFolder(place.target, env);
  if (
    [SWITCHED_OFF, SET_ASIDE].some((file) =>
      existsSync(path.join(folder, file))
    )
  ) {
    return "the skill is switched off: a write would switch it on again";
  }
  let text: string;
  try {
    text = readFileSync(fileOf(place, env), "utf-8");
  } catch {
    return "";
  }
  return parseSkill(text)?.origin === ORIGIN
    ? ""
    : "the folder holds a skill a person wrote: only a skill this plugin learned may change";
};

const store = (place: Place, env: Env) => memory({ cwd: place.worktree, env });

// The text of the target now, or null when it does not exist. Throws for a target check 1 refuses.
export const readTarget = async (
  place: Place,
  env: Env = process.env
): Promise<string | null> => {
  const named = nameProblem(place);
  if (named) {
    throw new Error(named);
  }
  if (place.unit === "facts") {
    const memories = await store(place, env);
    return memories.load({ scope: "project", key: place.target });
  }
  try {
    return readFileSync(fileOf(place, env), "utf-8");
  } catch (error) {
    if (at(error, "code") === "ENOENT") {
      return null;
    }
    throw error;
  }
};

const removeEmpty = (folder: string): void => {
  try {
    if (readdirSync(folder).length === 0) {
      rmdirSync(folder);
    }
  } catch {
    // a folder that is gone already, or holds more: it stays as it is
  }
};

// Writes the text with a temporary file and a rename, or removes the target for null: a revert of
// a change that made it. A skill's folder goes with its last file.
export const writeTarget = async (
  place: Place,
  text: string | null,
  env: Env = process.env
): Promise<void> => {
  const named = targetProblem(place, env);
  if (named) {
    throw new Error(named);
  }
  if (place.unit === "facts") {
    const memories = await store(place, env);
    await (text === null
      ? memories.remove({ scope: "project", key: place.target })
      : memories.save({ scope: "project", key: place.target, text }));
    return;
  }
  const file = fileOf(place, env);
  if (text !== null) {
    writeAtomic(file, text);
    return;
  }
  rmSync(file, { force: true });
  removeEmpty(path.dirname(file));
};
