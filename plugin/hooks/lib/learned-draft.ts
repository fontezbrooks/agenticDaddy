// What a save would write, with nothing written (RSI increment 5, decision 1 = C): a new version of
// a learned skill, and what the triggers of stages 5 to 7 draft, wait for the person as proposals
// (bin/commands/proposal-skill.ts). The same checks as saveLearned() and addToLearned() in
// learned.ts; only the personal skills folder, as a learning run has. Nothing here writes a file.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { PREFIX } from "./learned-checks.ts";
import {
  addable,
  frontOf,
  newText,
  prepare,
  refused,
  replacementText,
  skillsDir,
  withAddition,
} from "./learned.ts";
import type {
  LearnedSkill,
  NotSaved,
  ParsedSkill,
  SaveContext,
} from "./learned.ts";

// `isNew` is true when no learned skill would be replaced. `before` is the text the draft was
// made from, null for a new skill: a proposal is written only while the skill still holds it.
export interface Draft {
  readonly name: string;
  readonly text: string;
  readonly isNew: boolean;
  readonly before: string | null;
}

export type Drafted = Draft | NotSaved;

// The text of a learned skill now, and its front matter. Throws when it went since it was listed.
const current = (
  skill: LearnedSkill
): { readonly text: string; readonly old: ParsedSkill } => {
  const text = readFileSync(path.join(skill.path, "SKILL.md"), "utf-8");
  return { text, old: frontOf(text) };
};

// What saveLearned() would write, and under which name.
export const draftLearned = (
  fields: unknown,
  {
    session,
    project,
    env = process.env,
    projectDir,
    exact = false,
  }: SaveContext & { readonly exact?: boolean } = {}
): Drafted => {
  const context = { session, project, env, projectDir, toProject: false };
  const ready = prepare(fields, { ...context, exact });
  if ("result" in ready) {
    return ready;
  }
  const { f, same } = ready;
  if (same) {
    const { text, old } = current(same);
    return {
      name: same.name,
      text: replacementText(same.name, old, f, session),
      isNew: false,
      before: text,
    };
  }
  const dir = skillsDir(env);
  for (let n = 1; n < 100; n += 1) {
    const name = `${PREFIX}${f.slug}${n === 1 ? "" : `-${n}`}`;
    if (!existsSync(path.join(dir, name))) {
      return {
        name,
        text: newText(name, f, context),
        isNew: true,
        before: null,
      };
    }
  }
  return refused("too many skills of that name");
};

// What addToLearned() would write into the skill `name`.
export const draftAddition = (
  name: string,
  parts: { readonly title?: unknown; readonly addition?: unknown },
  { session, project, env = process.env, projectDir }: SaveContext = {}
): Drafted => {
  const ready = addable(name, parts, {
    session,
    project,
    env,
    projectDir,
    toProject: false,
  });
  if ("result" in ready) {
    return ready;
  }
  const { text, old } = current(ready.skill);
  const made = withAddition(name, text, old, ready.checked);
  return "reason" in made
    ? refused(made.reason)
    : { name, text: made.text, isNew: false, before: text };
};
