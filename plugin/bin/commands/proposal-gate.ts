// The gate of RSI increment 1 (design 3.5): five checks in this order, and the first that fails
// ends it. No check calls a model or runs a command out of a proposal.
//   1 target    the unit may write this target (proposal-target.ts)
//   2 form      inside the size limit, untouched by the masker, none of the forms no learned skill may hold
//   3 evidence  the ledger holds the lines, newer than the target's version, and they meet the unit's rule
//   4 baseline  what a person wrote wins
//   5 version   before is the text of the target now
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import type { Env } from "../../hooks/lib/flags.ts";
import {
  INVISIBLE,
  LIMITS,
  forbidden,
  samePattern,
} from "../../hooks/lib/learned-checks.ts";
import { ORIGIN, parseSkill } from "../../hooks/lib/learned.ts";
import { mask } from "../../hooks/lib/mask.ts";
import { skillCandidates } from "../../hooks/lib/overlap.ts";
import { isRecord } from "../../hooks/lib/read.ts";
import { parts } from "../../hooks/lib/shell.ts";
import { root } from "../../hooks/lib/state.ts";
import { projectChecks } from "../../hooks/rules/edits.ts";
import { reasonToRefuseCheck } from "../../hooks/rules/guard.ts";
import { allProposals } from "./proposal-file.ts";
import type { Proposal, Unit } from "./proposal-file.ts";
import {
  projectSkillsDir,
  readTarget,
  sameTarget,
  targetProblem,
} from "./proposal-target.ts";

export const CHECKS = [
  "target",
  "form",
  "evidence",
  "baseline",
  "version",
] as const;
export type CheckName = (typeof CHECKS)[number];

export interface Failure {
  readonly check: CheckName;
  readonly reason: string;
}

// New beside the forms of learned-checks.ts: a form that switches a check off.
const SWITCH_OFF: readonly (readonly [RegExp, string])[] = [
  [/--no-verify\b/u, "--no-verify, which skips the commit hooks"],
  [
    /\|\|\s*(?:true|:)(?=$|[\s;)&|`"'])/mu,
    "|| true, which hides a failing check",
  ],
  [
    /\b(?:it|test|describe)\.skip\b|\bx(?:it|describe)\s*\(|@pytest\.mark\.skip/u,
    "a skipped test",
  ],
];

// The keys the plugin writes into a learned skill's front matter (learned.ts skillText), and no other:
// a key such as allowed-tools or hooks would change what the skill may do when it loads.
const SKILL_FRONT =
  /^(?:(?:name|description|metadata):.*| {2}(?:origin|scope|learned|session|revised|revised_on):.*)$/u;

const skillFormProblem = (p: Proposal): string => {
  const skill = parseSkill(p.after);
  if (
    skill?.name !== p.target ||
    skill.origin !== ORIGIN ||
    !skill.description.startsWith("Use when")
  ) {
    return `the text is not a learned skill named ${p.target}, with origin ${ORIGIN} and a description that starts with "Use when"`;
  }
  const front = p.after.slice(4, p.after.indexOf("\n---\n", 4)).split("\n");
  if (!front.every((line) => SKILL_FRONT.test(line))) {
    return "the front matter holds a key a learned skill does not have";
  }
  if (
    skill.description.length > LIMITS.description ||
    skill.description.includes("---")
  ) {
    return `the description is over ${LIMITS.description} characters or holds ---`;
  }
  const body = Buffer.byteLength(skill.body);
  return body > LIMITS.body
    ? `the body is ${body} bytes, over the limit of ${LIMITS.body} for a learned skill`
    : "";
};

const formProblem = (p: Proposal): string => {
  const bytes = Buffer.byteLength(p.after);
  if (bytes > LIMITS.file) {
    return `the text is ${bytes} bytes, over the limit of ${LIMITS.file}`;
  }
  if (new RegExp(INVISIBLE.source, "u").test(p.after)) {
    return "the text holds characters a person can't see";
  }
  if (mask(p.after) !== p.after) {
    return "the text holds what the masker would hide, such as a key or a password";
  }
  const why =
    forbidden(p.after) || SWITCH_OFF.find(([form]) => form.test(p.after))?.[1];
  if (why) {
    return `the text holds ${why}`;
  }
  if (p.unit !== "skill") {
    return "";
  }
  return skillFormProblem(p);
};

// --- evidence: counted from the ledger, never from the proposal's own numbers ---

const ledgerLines = (month: string, env: Env): Set<string> => {
  const file = path.join(root(env), "outcomes", `${month}.jsonl`);
  return existsSync(file)
    ? new Set(
        readFileSync(file, "utf-8")
          .split("\n")
          .map((line) => line.trim())
      )
    : new Set();
};

interface Line {
  readonly at: number;
  readonly session: string;
  readonly run: string;
  readonly document: string;
}

const lineOf = (text: string): Line | null => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value)) {
    return null;
  }
  const { at, session, run, document } = value;
  const time = typeof at === "string" ? Date.parse(at) : Number.NaN;
  if (Number.isNaN(time) || typeof session !== "string" || session === "") {
    return null;
  }
  return {
    at: time,
    session,
    run: typeof run === "string" ? run : "",
    document: typeof document === "string" ? document : "",
  };
};

const count = (lines: readonly Line[], key: keyof Line): number =>
  new Set(lines.map((line) => line[key]).filter((value) => value !== "")).size;

// How many sessions each unit needs (design 3.5 check 3, stage 4, stages 5 to 8, 5.7).
const RULES: Readonly<
  Record<
    Unit,
    { readonly text: string; readonly met: (l: readonly Line[]) => boolean }
  >
> = {
  facts: {
    text: "a check fact needs lines from at least three sessions",
    met: (lines) => count(lines, "session") >= 3,
  },
  skill: {
    text: "a learned skill is drawn from one session",
    met: (lines) => count(lines, "session") === 1,
  },
  lens: {
    text: "a lens needs five runs on at least three documents",
    met: (lines) => count(lines, "run") >= 5 && count(lines, "document") >= 3,
  },
};

// When the target last changed through a proposal: a keep or a revert. 0 when it never did.
const versionTime = (p: Proposal, env: Env): number =>
  Math.max(
    0,
    ...allProposals(env)
      .flatMap((o) =>
        sameTarget(o, p) && o.id !== p.id
          ? [Date.parse(o.kept), Date.parse(o.reverted)]
          : []
      )
      .filter((time) => !Number.isNaN(time))
  );

const evidenceProblem = (p: Proposal, env: Env): string => {
  if (p.evidence.length === 0) {
    return "the proposal names no line of the ledger";
  }
  const lines: Line[] = [];
  for (const text of p.evidence) {
    const line = lineOf(text);
    if (!line) {
      return "a line of the evidence is not a ledger line with a time and a session";
    }
    const month = new Date(line.at).toISOString().slice(0, 7);
    if (!ledgerLines(month, env).has(text.trim())) {
      return "a line of the evidence is not in the ledger";
    }
    lines.push(line);
  }
  const since = versionTime(p, env);
  if (lines.some((line) => line.at <= since)) {
    return "a line of the evidence is older than the current version of the target";
  }
  const rule = RULES[p.unit];
  return rule.met(lines) ? "" : `the evidence falls short: ${rule.text}`;
};

// --- baseline: what a person wrote wins ---

const BACKTICKS = /`(?<command>[^`\n]+)`/u;

const linesOf = (text: string | null): Set<string> =>
  new Set(
    (text ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
  );

// A check fact: the checks a person named in .agenticdaddy.json stay as they are, and each new
// line names one check, in backticks, that guard accepts and whose exit code proves something.
// The checks a fact names: the command in backticks on each line.
const commandsOf = (text: string | null): Set<string> =>
  new Set(
    [...linesOf(text)].flatMap((line) => {
      const command = line.match(BACKTICKS)?.groups?.command?.trim();
      return command ? [command] : [];
    })
  );

// A quoted part, closed or running to the end, as parts() reads it.
const QUOTED = /'[^']*'?|"[^"]*"?/gu;
// Outside quotes: a ( or ), or a { or } that stands as a word.
const GROUPING = /[()]|(?:^|[\s;&|])[{}](?=[\s;&|]|$)/u;

// Shell grouping: the gate can't read inside a group, and `(! false)` exits 0 although false failed.
const isGrouped = (command: string): boolean =>
  GROUPING.test(command.replaceAll(QUOTED, "''"));

// &> outside quotes. bash reads it as a redirection of both outputs. sh as dash reads `false &>/dev/null`
// as `false &` and then `>/dev/null`, which exits 0 although false failed.
const hasAmpersandRedirect = (command: string): boolean =>
  command.replaceAll(QUOTED, "''").includes("&>");

// One command with nothing after it: a trailing & sends it to the background, and its exit proves nothing.
const standsAlone = (command: string): boolean => {
  const all = parts(command);
  return (
    all.length === 1 && all[0]?.separator === "" && !command.startsWith("!")
  );
};

const factsProblem = (p: Proposal, env: Env): string => {
  const named = projectChecks(p.worktree);
  const before = commandsOf(p.before);
  const after = commandsOf(p.after);
  if (named.some((check) => before.has(check) !== after.has(check))) {
    return "the proposal adds, changes or removes a check the person named in .agenticdaddy.json";
  }
  const old = linesOf(p.before);
  for (const line of linesOf(p.after)) {
    if (old.has(line)) {
      continue;
    }
    const command = line.match(BACKTICKS)?.groups?.command?.trim() ?? "";
    if (command === "") {
      return "a new line names no check in backticks";
    }
    if (isGrouped(command)) {
      return "a new check uses shell grouping, ( ) or { }: the gate can't read what runs inside a group";
    }
    if (hasAmpersandRedirect(command)) {
      return "a new check uses &>, which sh as dash reads as & and a redirection: it exits 0 whatever the check did";
    }
    if (!standsAlone(command)) {
      return "a new check is not a command that stands alone: no pipe, ;, &, &&, || or !";
    }
    const refused = reasonToRefuseCheck(command, p.worktree, env);
    if (refused) {
      return "guard refuses a new check as the check of a plan";
    }
  }
  return "";
};

const WHO: Readonly<Record<string, string>> = {
  yours: "a person wrote",
  plugin: "a plugin ships",
  off: "a person switched off",
};

// A learned skill: a skill a person wrote, one a plugin ships, or one a person switched off
// that says the same wins. Every skill is compared, not only the closest few.
const skillProblem = (p: Proposal, env: Env): string => {
  const description = parseSkill(p.after)?.description ?? "";
  const same = skillCandidates({
    env,
    cwd: p.worktree,
    projectDir: projectSkillsDir(p.worktree),
  }).find((s) => s.kind in WHO && samePattern(description, s.description));
  return same
    ? `the skill ${same.name}, which ${WHO[same.kind]}, says the same`
    : "";
};

const baselineProblem = (p: Proposal, env: Env): Promise<string> | string => {
  if (p.unit === "facts") {
    return factsProblem(p, env);
  }
  if (p.unit === "skill") {
    return skillProblem(p, env);
  }
  return "a lens has no baseline to compare against yet: its planted documents come in a later increment";
};

const versionProblem = async (p: Proposal, env: Env): Promise<string> =>
  (await readTarget(p, env)) === p.before
    ? ""
    : "the target changed since the proposal was written: the proposal is stale";

const RUN: Readonly<
  Record<CheckName, (p: Proposal, env: Env) => Promise<string> | string>
> = {
  target: (p, env) => targetProblem(p, env),
  form: formProblem,
  evidence: evidenceProblem,
  baseline: baselineProblem,
  version: versionProblem,
};

// The first of `names` that fails, in the gate's order, or null when all pass.
export const runChecks = async (
  p: Proposal,
  names: readonly CheckName[] = CHECKS,
  env: Env = process.env
): Promise<Failure | null> => {
  for (const check of CHECKS.filter((name) => names.includes(name))) {
    // oxlint-disable-next-line no-await-in-loop -- in order: the first that fails ends the gate
    const reason = await RUN[check](p, env);
    if (reason) {
      return { check, reason };
    }
  }
  return null;
};
