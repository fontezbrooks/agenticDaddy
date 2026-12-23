// Learned skills on disk (plugin spec 10.3 step 8, 10.4, 10.5). saveLearned() is the one
// function that writes one and addToLearned() the one that adds to one. The worker calls them
// after its second look, and `ad.ts learn save` after the one a session makes. Nobody reads
// a skill before it is saved, so the checks are the last thing in front of every later
// session. Node builds the file from ten checked fields (learned-checks.ts), so a reply can't
// add a frontmatter key, run a command when the skill loads, or reach a file outside
// ~/.claude/skills/learned-* and, when a person typed --project, the project's .claude/skills/learned-*.
// A person is told about each one (rules/tell.ts) and can switch it off: switchSkill().
// Every path is built from HOME in the environment, or from the project folder it is given.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import type { Env } from "./flags.ts";
import {
  DAY_MS,
  STARTED,
  logLines,
  logPath,
  noteWritten,
  pastMonth,
  readLearn,
  releaseLock,
  takeLock,
} from "./learn-state.ts";
import type { Place } from "./learn-state.ts";
import {
  INVISIBLE,
  LIMITS,
  PREFIX,
  bodyOf,
  checkFields,
  forbidden,
  heading,
  samePattern,
  today,
} from "./learned-checks.ts";
import type { CheckedFields } from "./learned-checks.ts";
import { mask } from "./mask.ts";
import { at } from "./read.ts";
import { isSessionId, root, writeAtomic } from "./state.ts";

export const ORIGIN = "agenticdaddy-learn";
// The file a skill's state is told by. Claude Code loads SKILL.md and nothing else, so a
// renamed one is switched off where it lies: its name stays taken and nothing is deleted.
// disabled: a person did it, and the pattern is not learned again. unused: the 90-day rule did.
export type SkillState = "on" | "disabled" | "unused";
const STATES: readonly SkillState[] = ["on", "disabled", "unused"];
const FILES: Readonly<Record<SkillState, string>> = {
  on: "SKILL.md",
  disabled: "SKILL.md.disabled",
  unused: "SKILL.md.unused",
};
export const SWITCHED_OFF = FILES.disabled;
export const SET_ASIDE = FILES.unused;
// Beside a personal skill a person enabled. Its time says when, for the 90-day rule. The skill's own text stays as it was.
const ENABLED = ".enabled";
const QUOTE_AT_END = /^["']|["']$/gu;
const REVISED_LINE = /^ {2}revised:.*$/mu;
const REVISED_ON_LINE = /^ {2}revised_on:.*$/mu;

// A skill's front matter as this module writes it, and the text under it.
export interface ParsedSkill {
  readonly name: string;
  readonly description: string;
  readonly scope: string;
  readonly origin: string;
  readonly learned: string;
  readonly session: string;
  readonly revised: number;
  readonly revisedOn: string;
  readonly body: string;
}

// One learned-* folder: `path` is the folder, `origin` is empty for one this plugin did not write.
export interface LearnedSkill {
  readonly name: string;
  readonly description: string;
  readonly scope: string;
  readonly origin: string;
  readonly learned: string;
  readonly revised: number;
  readonly revisedOn: string;
  readonly path: string;
  readonly place: Place;
  readonly state: SkillState;
}

// What a save, an addition or a switch did. Only `new` and `updated` wrote a skill.
export type SaveResult =
  | {
      readonly result: "new" | "updated";
      readonly name: string;
      readonly path: string;
    }
  | {
      readonly result: "disabled";
      readonly name: string;
      readonly reason: string;
    }
  | { readonly result: "refused" | "busy"; readonly reason: string };

export type SwitchResult =
  | {
      readonly result: "disabled" | "enabled" | "same";
      readonly name: string;
      readonly path: string;
      readonly place: Place;
    }
  | { readonly result: "refused" | "busy"; readonly reason: string };

// Where a save looks and writes. `projectDir` is the project's skills folder, and `toProject`
// writes there and nowhere else.
export interface SaveContext {
  readonly session?: unknown;
  readonly project?: string | undefined;
  readonly env?: Env;
  readonly projectDir?: string | undefined;
  readonly toProject?: boolean;
}

// What can't happen in a file this plugin wrote: the call fails, as it did before the types.
const fail = (why: string): never => {
  throw new TypeError(why);
};

// ~/.claude/skills, beside the plugin's own folder ~/.claude/agenticdaddy. root() throws when
// HOME is not set, as the path joined from nothing did.
export const skillsDir = (env: Env = process.env): string =>
  path.join(path.dirname(root(env)), "skills");
export const refused = (
  reason: string
): { readonly result: "refused"; readonly reason: string } => ({
  result: "refused",
  reason,
});
// What an error says: its code when it has one, else its message.
const errorText = (error: unknown): string =>
  String(at(error, "code") ?? (error instanceof Error ? error.message : error));

// --- reading a learned skill ---

// The frontmatter this module writes, read back with the same line match `load` uses for a
// skill's description. Null when the text has none.
export const parseSkill = (text: string): ParsedSkill | null => {
  const end = text.startsWith("---\n") ? text.indexOf("\n---\n", 4) : -1;
  if (end === -1) {
    return null;
  }
  const head = text.slice(4, end);
  const top = (key: string): string =>
    (
      head.match(new RegExp(`^${key}:\\s*(?<value>.*)$`, "mu"))?.groups
        ?.value ?? ""
    ).replaceAll(QUOTE_AT_END, "");
  const meta = (key: string): string =>
    head
      .match(new RegExp(`^ {2}${key}:[ \\t]*(?<value>.*)$`, "mu"))
      ?.groups?.value?.trim() ?? "";
  return {
    name: top("name"),
    description: top("description"),
    scope: meta("scope"),
    origin: meta("origin"),
    learned: meta("learned"),
    session: meta("session"),
    revised: Number(meta("revised")) || 0,
    revisedOn: meta("revised_on"),
    body: text.slice(end + 5),
  };
};

const readSkill = (file: string): ParsedSkill | null => {
  try {
    return parseSkill(readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
};

// The learned-* folders of one place, by name, in one of `states`.
const learnedIn = (
  place: Place,
  dir: string,
  states: readonly string[]
): LearnedSkill[] => {
  let names: string[];
  try {
    names = readdirSync(dir)
      .filter((name) => name.startsWith(PREFIX))
      .toSorted();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const folder = path.join(dir, name);
    const state = STATES.find((key) =>
      existsSync(path.join(folder, FILES[key]))
    );
    const skill =
      state !== undefined && states.includes(state)
        ? readSkill(path.join(folder, FILES[state]))
        : null;
    if (!skill || state === undefined) {
      return [];
    }
    const { description, scope, origin, learned, revised, revisedOn } = skill;
    return [
      {
        name,
        description,
        scope,
        origin,
        learned,
        revised,
        revisedOn,
        path: folder,
        place,
        state,
      },
    ];
  });
};

// Every learned-* folder in one of `states`: those stored in the project first, when its
// skills folder is given, then the personal ones, each by name. `path` is the folder.
// `origin` is empty for one this plugin did not write.
export const listLearned = (
  env: Env = process.env,
  projectDir?: string,
  states: readonly string[] = ["on"]
): LearnedSkill[] => [
  ...(projectDir ? learnedIn("project", projectDir, states) : []),
  ...learnedIn("personal", skillsDir(env), states),
];

// The whole file.
const skillText = (
  name: string,
  f: CheckedFields,
  meta: {
    readonly scope: string;
    readonly learned: string;
    readonly session: unknown;
    readonly revised: number;
    readonly revisedOn: string;
  }
): string =>
  [
    "---",
    `name: ${name}`,
    `description: "${f.description}"`,
    "metadata:",
    `  origin: ${ORIGIN}`,
    `  scope: ${meta.scope}`,
    `  learned: ${meta.learned}`,
    `  session: ${String(meta.session)}`,
    `  revised: ${meta.revised}`,
    `  revised_on: ${meta.revisedOn}`,
    "---",
    bodyOf(f, meta.learned),
  ].join("\n");

// A temporary file, then a rename. A write that fails leaves no temporary file.
const replaceFile = (file: string, text: string): void => {
  try {
    writeAtomic(file, text);
  } catch (error) {
    rmSync(`${file}.${process.pid}.tmp`, { force: true });
    throw error;
  }
};

// A skill a project may use and may replace: a global one, or its own. A skill scoped to
// another project is never matched and never updated from here: an update keeps the old
// scope, so project A would get project B's rules, and B would get none.
export const isVisibleFrom = (
  skill: { readonly scope: string },
  project: string | null | undefined
): boolean =>
  skill.scope === "global" ||
  (Boolean(project) && skill.scope === `project:${project}`);

// The learned skill a person switched off that this pattern repeats: the same name, the one it
// says it updates, or 60% or more of the description's words. Undefined when there is none.
// `f` are checked fields. A pattern like it is not learned again.
export const switchedOff = (
  f: Pick<CheckedFields, "slug" | "updates" | "description">,
  { project, env = process.env, projectDir }: SaveContext = {}
): LearnedSkill | undefined =>
  listLearned(env, projectDir, ["disabled"]).find(
    (skill) =>
      skill.origin === ORIGIN &&
      isVisibleFrom(skill, project) &&
      (skill.name === PREFIX + f.slug ||
        skill.name === f.updates ||
        samePattern(f.description, skill.description))
  );

// --- writing ---

const isInside = (folder: string, base: string): boolean =>
  path.resolve(folder).startsWith(path.resolve(base) + path.sep);

// True when the skill's folder really lies in the skills folder of its place. A link to a
// folder somewhere else, such as a repo, is read like any skill and never written.
export const isInPlace = (skill: { readonly path: string }): boolean => {
  try {
    return (
      path.dirname(realpathSync(skill.path)) ===
      realpathSync(path.dirname(skill.path))
    );
  } catch {
    return false;
  }
};

// The learned skills a save may change: switched on, written by this plugin, for this project
// or global, in the one place the save is for. Without `toProject` that is the personal folder.
export const changeable = ({
  project,
  env,
  projectDir,
  toProject,
}: SaveContext): LearnedSkill[] =>
  listLearned(env, projectDir).filter(
    (skill) =>
      skill.place === (toProject ? "project" : "personal") &&
      skill.origin === ORIGIN &&
      isVisibleFrom(skill, project) &&
      isInPlace(skill)
  );

// The skill's front matter, read again just before a write. A file changed in the meantime so
// that it has none can't be rewritten.
export const frontOf = (text: string): ParsedSkill =>
  parseSkill(text) ?? fail("the skill's front matter can't be read");

// Replaces a learned skill's file with what `change` makes of the old text, and keeps the old
// file beside it as SKILL.md.prev. `change` returns { text }, or { reason } to write nothing.
const rewrite = (
  { name, path: folder }: Pick<LearnedSkill, "name" | "path">,
  change: (
    old: string,
    skill: ParsedSkill
  ) => { readonly text: string } | { readonly reason: string }
): SaveResult => {
  const file = path.join(folder, FILES.on);
  const lock = path.join(folder, ".lock");
  if (!takeLock(lock)) {
    return { result: "busy", reason: `another run is writing ${name}` };
  }
  try {
    const old = readFileSync(file, "utf-8");
    const made = change(old, frontOf(old));
    if ("reason" in made) {
      return refused(made.reason);
    }
    replaceFile(`${file}.prev`, old);
    replaceFile(file, made.text);
    return { result: "updated", name, path: file };
  } catch (error) {
    return refused(`the write failed: ${errorText(error)}`);
  } finally {
    releaseLock(lock);
  }
};

// A replacement keeps the skill's name, scope and first date, with one more revision dated today.
export const replacementText = (
  name: string,
  old: ParsedSkill,
  f: CheckedFields,
  session: unknown
): string =>
  skillText(name, f, {
    scope: old.scope,
    learned: old.learned,
    session,
    revised: old.revised + 1,
    revisedOn: today(),
  });

const update = (
  skill: LearnedSkill,
  f: CheckedFields,
  { session }: SaveContext
): SaveResult =>
  rewrite(skill, (_, old) => ({
    text: replacementText(skill.name, old, f, session),
  }));

// The text of a new skill. A skill kept in a repo belongs to that project, whatever the fields said.
export const newText = (
  name: string,
  f: CheckedFields,
  context: SaveContext
): string =>
  skillText(name, f, {
    scope:
      (f.scope === "project" || context.toProject) && context.project
        ? `project:${context.project}`
        : "global",
    learned: today(),
    session: context.session,
    revised: 0,
    revisedOn: "",
  });

// A new skill claims its name by making its folder: two sessions can't both get one name.
// A name that is taken gets the next suffix.
const create = (f: CheckedFields, context: SaveContext): SaveResult => {
  // usable() refused a save to the project with no folder before this is called.
  const dir =
    (context.toProject ? context.projectDir : skillsDir(context.env)) ??
    fail("there is no project folder to store it in");
  mkdirSync(dir, { recursive: true });
  for (let n = 1; n < 100; n += 1) {
    const name = `${PREFIX}${f.slug}${n === 1 ? "" : `-${n}`}`;
    const folder = path.join(dir, name);
    if (!isInside(folder, dir)) {
      return refused("the path is outside the skills folder");
    }
    try {
      mkdirSync(folder);
    } catch (error) {
      if (at(error, "code") !== "EEXIST") {
        return refused(`the write failed: ${String(at(error, "code"))}`);
      }
      continue;
    }
    const file = path.join(folder, FILES.on);
    try {
      replaceFile(file, newText(name, f, context));
    } catch (error) {
      // the folder this call made a moment ago, and nothing else
      rmSync(folder, { recursive: true, force: true });
      return refused(`the write failed: ${errorText(error)}`);
    }
    return { result: "new", name, path: file };
  }
  return refused("too many skills of that name");
};

// --- telling a person ---

// The one line that switches this skill off or on again. Built from where the skill is and
// never from how it was saved: a personal skill and one in the repo can share a name.
export const switchLine = (
  word: string,
  skill: Pick<LearnedSkill, "name" | "place">
): string =>
  `/ad:learn ${word} ${skill.name}${skill.place === "project" ? " --project" : ""}`;

// --- saving ---

export const usable = (
  session: unknown,
  { toProject, projectDir }: SaveContext
): string => {
  if (!isSessionId(session)) {
    return "there is no session id, or it is not one";
  }
  return toProject && !projectDir
    ? "there is no project folder to store it in"
    : "";
};

// The learned skill a save of these checked fields would replace: the one named in `updates`
// when it may be changed from here, else one that says the same. Undefined for a new skill.
export const replacedBy = (
  f: Pick<CheckedFields, "updates" | "description">,
  context: SaveContext & { readonly exact?: boolean }
): LearnedSkill | undefined => {
  const skills = changeable(context);
  return (
    skills.find((skill) => skill.name === f.updates) ??
    (context.exact
      ? undefined
      : skills.find((skill) => samePattern(f.description, skill.description)))
  );
};

export type NotSaved =
  | { readonly result: "refused"; readonly reason: string }
  | {
      readonly result: "disabled";
      readonly name: string;
      readonly reason: string;
    };

// The checked fields and the learned skill a save of them would replace, or why nothing is saved.
// A name in `updates` that can't be changed from here is no reason to lose the pattern: it becomes a
// skill of its own.
export const prepare = (
  fields: unknown,
  context: SaveContext & { readonly exact: boolean }
):
  | { readonly f: CheckedFields; readonly same: LearnedSkill | undefined }
  | NotSaved => {
  const why = usable(context.session, context);
  if (why) {
    return refused(why);
  }
  const { fields: f, reason } = checkFields(fields);
  if (!f) {
    return refused(reason);
  }
  const off = switchedOff(f, context);
  if (off) {
    return {
      result: "disabled",
      name: off.name,
      reason: `the person switched ${off.name} off, and this says the same`,
    };
  }
  return { f, same: replacedBy(f, context) };
};

// Checks the ten fields and writes the skill, or a better version of the one that says the
// same. Returns what it did: { result: 'new' | 'updated', name, path }, { result: 'disabled',
// name, reason } for a pattern the person switched off, or { result: 'refused' | 'busy',
// reason }, all three with nothing written. `projectDir` is the project's skills folder.
// `toProject` writes there and nowhere else, and only a person asks for it. With `exact` only
// the skill named in `updates` is replaced, and never one that says the same.
export const saveLearned = (
  fields: unknown,
  {
    session,
    project,
    env = process.env,
    projectDir,
    toProject = false,
    exact = false,
  }: SaveContext & { readonly exact?: boolean } = {}
): SaveResult => {
  const context = { session, project, env, projectDir, toProject };
  const ready = prepare(fields, { ...context, exact });
  if ("result" in ready) {
    return ready;
  }
  const { f, same } = ready;
  const done = same ? update(same, f, context) : create(f, context);
  if (done.result === "new" || done.result === "updated") {
    noteWritten(session, done, toProject ? "project" : "personal", env);
  }
  return done;
};

// A learned skill's front matter with one more revision, dated today: the 90-day rule reads the date.
const revised = (text: string, skill: ParsedSkill): string => {
  const head = text.length - skill.body.length;
  return (
    text
      .slice(0, head)
      .replace(REVISED_LINE, `  revised: ${skill.revised + 1}`)
      .replace(REVISED_ON_LINE, `  revised_on: ${today()}`) + skill.body
  );
};

export interface Addition {
  readonly added: string;
  readonly heads: string;
}

// The addition and its title as they are written, or why they are refused.
const additionOf = ({
  title,
  addition,
}: {
  readonly title?: unknown;
  readonly addition?: unknown;
}): Addition | { readonly reason: string } => {
  if (typeof addition !== "string" || addition.trim() === "") {
    return { reason: "the addition is empty" };
  }
  const added = addition.replace(INVISIBLE, "").trim();
  if (added.length > LIMITS.addition) {
    return { reason: `the addition is over ${LIMITS.addition} characters` };
  }
  const heads = String(title ?? "").replace(INVISIBLE, "");
  const bad = forbidden(added) || forbidden(heads);
  return bad ? { reason: `the addition holds ${bad}` } : { added, heads };
};

// The text of a skill with the addition at its end, under a heading of its own.
export const withAddition = (
  name: string,
  text: string,
  old: ParsedSkill,
  { added, heads }: Addition
): { readonly text: string } | { readonly reason: string } => {
  const next = `${revised(text, old).trimEnd()}\n\n## Addition: ${heading(heads, LIMITS.title) || "more"} (${today()})\n${mask(added)}\n`;
  return Buffer.byteLength(next) > LIMITS.file
    ? { reason: `${name} would be over ${LIMITS.file} bytes` }
    : { text: next };
};

// The learned skill an addition goes into and the addition as checked, or why there is none.
export const addable = (
  name: string,
  parts: { readonly title?: unknown; readonly addition?: unknown },
  context: SaveContext
): { readonly skill: LearnedSkill; readonly checked: Addition } | NotSaved => {
  const why = usable(context.session, context);
  if (why) {
    return refused(why);
  }
  const skill = changeable(context).find((entry) => entry.name === name);
  if (!skill) {
    return refused(
      "the skill to add to is not a learned skill that may be changed from here"
    );
  }
  const checked = additionOf(parts);
  return "reason" in checked ? refused(checked.reason) : { skill, checked };
};

// Adds a text to the end of a learned skill, under a heading of its own. The same limits as
// saveLearned(): never a skill a person or a plugin wrote.
export const addToLearned = (
  name: string,
  {
    title,
    addition,
  }: { readonly title?: unknown; readonly addition?: unknown },
  {
    session,
    project,
    env = process.env,
    projectDir,
    toProject = false,
  }: SaveContext = {}
): SaveResult => {
  const ready = addable(
    name,
    { title, addition },
    {
      session,
      project,
      env,
      projectDir,
      toProject,
    }
  );
  if ("result" in ready) {
    return ready;
  }
  const { skill, checked } = ready;
  const done = rewrite(skill, (text, old) =>
    withAddition(name, text, old, checked)
  );
  if (done.result === "new" || done.result === "updated") {
    noteWritten(session, done, skill.place, env);
  }
  return done;
};

// --- switching one off and on again ---

// Renames the file of a skill from one state to another, unless a run is writing it: a run that
// had read SKILL.md would write it again after the rename. False when it is being written.
export const rename = (
  folder: string,
  from: SkillState,
  to: SkillState
): boolean => {
  const lock = path.join(folder, ".lock");
  if (!takeLock(lock)) {
    return false;
  }
  try {
    renameSync(path.join(folder, FILES[from]), path.join(folder, FILES[to]));
    return true;
  } finally {
    releaseLock(lock);
  }
};

// Renames a learned skill's file in its own folder. Returns { result: 'disabled' | 'enabled' |
// 'same', name, path, place }, or { result: 'refused' | 'busy', reason }.
export const switchSkill = (
  name: string,
  {
    on,
    toProject = false,
    env = process.env,
    projectDir,
  }: {
    readonly on?: boolean;
    readonly toProject?: boolean;
    readonly env?: Env;
    readonly projectDir?: string;
  } = {}
): SwitchResult => {
  const place = toProject ? "project" : "personal";
  const skill = listLearned(env, projectDir, STATES).find(
    (entry) =>
      entry.name === name && entry.place === place && entry.origin === ORIGIN
  );
  if (!skill) {
    return refused(
      `there is no learned skill of that name in ${toProject ? "this repo" : "your personal skills folder"}`
    );
  }
  const state = on ? "on" : "disabled";
  const file = path.join(skill.path, FILES[state]);
  if (skill.state === state) {
    return { result: "same", name, path: file, place };
  }
  if (!isInPlace(skill)) {
    return refused(
      `${skill.path} is a link to another folder, and a file there is not changed`
    );
  }
  if (existsSync(file)) {
    return refused(`${file} is in the way`);
  }
  try {
    // Before the rename, so the 90-day rule never sees the skill on without it. That rule leaves a repo's skills alone.
    if (on && !toProject) {
      writeFileSync(path.join(skill.path, ENABLED), "");
    }
    if (!rename(skill.path, skill.state, state)) {
      return {
        result: "busy",
        reason: `a learning run is writing ${name} right now`,
      };
    }
  } catch (error) {
    return refused(`the file could not be renamed: ${errorText(error)}`);
  }
  return { result: on ? "enabled" : "disabled", name, path: file, place };
};

// --- what a run keeps to ---

// in one session: one in Orca stays open for days
const SKILLS_A_DAY = 2;

// Why no learning run may start for this session now, or ''.
export const reasonNotToRun = (
  session: unknown,
  env: Env = process.env
): string => {
  const lately = readLearn(session, env).written.filter(
    (entry) => Date.now() - Date.parse(entry.at) < DAY_MS
  );
  if (lately.length >= SKILLS_A_DAY) {
    return `this session wrote ${SKILLS_A_DAY} skills in the last 24 hours`;
  }
  return pastMonth(env, logLines(env));
};

// Holds RUN_USD for this run before its first paid call. The run's last line in the log, with
// the same `run`, gives back what it did not spend. Returns why the run may not go on, or ''.
// Lines are only ever added, so the log is one queue for every session, and no lock is needed:
// a run counts what is held above its own line, and the runs below it count this one. `loop`
// names the loop of a triggered run, whose share of the month is held the same way.
export const startRun = (
  run: string,
  session: unknown,
  env: Env = process.env,
  loop?: string
): string => {
  mkdirSync(root(env), { recursive: true });
  appendFileSync(
    logPath(env),
    `${JSON.stringify({ at: new Date().toISOString(), session, run, result: STARTED, ...(loop ? { loop } : {}) })}\n`
  );
  const lines = logLines(env);
  const own = lines.findIndex((entry) => entry.run === run);
  return own === -1
    ? "the log could not be read back"
    : pastMonth(env, lines, lines.slice(0, own));
};
