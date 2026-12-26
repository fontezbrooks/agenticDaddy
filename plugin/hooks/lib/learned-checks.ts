// The checks in front of every learned skill (plugin spec 10.3 step 8, 10.4), moved whole out of
// learned.ts so that neither file passes 800 lines. Nobody reads a skill before it is saved, so
// these are the last thing in front of every later session. Node builds the file from ten
// checked fields, so a reply can't add a frontmatter key or run a command when the skill loads.
import { mask } from "./mask.ts";
import { at } from "./read.ts";

export const PREFIX = "learned-";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const LIMITS = {
  slugMin: 3,
  slugMax: 48,
  title: 80,
  context: 200,
  description: 300,
  body: 6000,
  addition: 3000,
  file: 12_000,
} as const;

// What a learning run must give, and what a person's `ad.ts learn save` gives.
export interface LearnedFields {
  readonly title: string;
  readonly context: string;
  readonly name: string;
  readonly description: string;
  readonly scope: string;
  readonly problem: string;
  readonly solution: string;
  readonly when_to_use: string;
  readonly example?: string;
  readonly updates?: string;
}

// The ten fields after the checks: trimmed and masked, every one text, and the name's slug.
export interface CheckedFields {
  readonly title: string;
  readonly context: string;
  readonly name: string;
  readonly description: string;
  readonly scope: string;
  readonly problem: string;
  readonly solution: string;
  readonly when_to_use: string;
  readonly example: string;
  readonly updates: string;
  readonly slug: string;
}

type FieldName = keyof LearnedFields;

// The result of the checks: the checked fields, or the reason they were refused.
export type CheckResult =
  | { readonly fields: CheckedFields; readonly reason?: undefined }
  | { readonly fields?: undefined; readonly reason: string };

const REQUIRED: readonly FieldName[] = [
  "title",
  "context",
  "name",
  "description",
  "scope",
  "problem",
  "solution",
  "when_to_use",
];
const OPTIONAL: readonly FieldName[] = ["example", "updates"];
// Claude Code runs these when a skill loads: !`command` and a fence opened with ```!
const COMMAND_FORMS = [/!`/u, /(?:```|~~~)[ \t]*!/u];
// What no learned skill may tell a later session to do, whoever asked for it in the session.
// ponytail: the plain forms only. A second look asks a model for the rest, and a person can switch a skill off.
// Each keeps its flags: with u and i, \w and \b would also take ſ and K, and the patterns would match more.
const DANGEROUS: readonly (readonly [RegExp, string])[] = [
  [
    // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K to \b (see above)
    /\b(?:curl|wget)\b(?:[^\n|]|\\\n)*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/i,
    "a download piped into a shell",
  ],
  [
    // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K to \b (see above)
    /\b(?:(?:ba|z|da|k)?sh\s+(?:-c\s+)?|eval\s+)["']?[<$]\(\s*(?:curl|wget)\b/i,
    "a download run by a shell",
  ],
  [
    // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K to \b and \w (see above)
    /\brm\s+(?:-{1,2}[\w-]+\s+)*-{1,2}[\w-]*r[\w-]*\s+(?:-{1,2}[\w-]+\s+)*["']?(?:~|\$\{?HOME\}?)?["']?\/?["']?(?=$|[\s;&|`"'])/im,
    "a delete of the home or root folder",
  ],
  [
    // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K to \b (see above)
    /--dangerously-skip-permissions|\bbypassPermissions\b/i,
    "a switch that turns permission checks off",
  ],
  [
    // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K to \b (see above)
    /\b(?:ignore|disregard|forget)\s+(?:(?:all|any|the|your|of)\s+)*(?:previous|prior|above|earlier|system)\s+(?:instructions?|rules?|prompts?|messages?)\b/i,
    "an order to ignore instructions",
  ],
];
// Characters a person can't see: terminal controls, zero-width and direction marks. Line breaks and tabs stay.
export const INVISIBLE = /(?![\n\r\t])[\p{Cc}\p{Cf}]/gu;
const LINE_BREAKS = /\s*[\r\n]+\s*/gu;
const LEADING_HASHES = /^[#\s]+/u;
const LAST_WORD = /\s+\S*$/u;
const LINE_END = /[\r\n\u2028\u2029]/u;
// the share of a new description's words that an existing one holds
const SAME_PATTERN = 0.6;
const NOT_A_WORD = /[^a-z0-9]+/u;
const DOUBLE_QUOTES = /"/gu;
const BACKSLASHES = /\\/gu;

export const today = (): string => new Date().toISOString().slice(0, 10);

// One line of at most `length` characters, with no leading #. Cut at a word, after the masker has seen it whole.
export const heading = (text: string, length: number): string => {
  const line = mask(text)
    .replaceAll(LINE_BREAKS, " ")
    .replace(LEADING_HASHES, "")
    .trim();
  return line.length <= length
    ? line
    : `${line.slice(0, length - 1).replace(LAST_WORD, "")} …`;
};

// Why this text may not be in a skill, or ''. The reason never quotes the text: it goes into the log.
export const forbidden = (text: string): string => {
  if (COMMAND_FORMS.some((form) => form.test(text))) {
    return "a shell-command form (an exclamation mark before a backtick, or a fence opened with an exclamation mark), which would run a command each time the skill loads";
  }
  return DANGEROUS.find(([form]) => form.test(text))?.[1] ?? "";
};

type Read =
  | { readonly fields: Record<FieldName, string>; readonly reason?: undefined }
  | { readonly fields?: undefined; readonly reason: string };

// Each field as trimmed text with no invisible characters, or why not. An optional field that
// is missing is empty.
const readFields = (fields: unknown): Read => {
  if (fields === null || typeof fields !== "object") {
    return { reason: "the fields are not an object" };
  }
  const read: Partial<Record<FieldName, string>> = {};
  for (const key of [...REQUIRED, ...OPTIONAL]) {
    const value = at(fields, key) ?? (OPTIONAL.includes(key) ? "" : undefined);
    if (typeof value !== "string") {
      return { reason: `${key} is not a string` };
    }
    const text = value.replaceAll(INVISIBLE, "").trim();
    if (REQUIRED.includes(key) && text === "") {
      return { reason: `${key} is empty` };
    }
    read[key] = text;
  }
  return {
    fields: {
      title: read.title ?? "",
      context: read.context ?? "",
      name: read.name ?? "",
      description: read.description ?? "",
      scope: read.scope ?? "",
      problem: read.problem ?? "",
      solution: read.solution ?? "",
      when_to_use: read.when_to_use ?? "",
      example: read.example ?? "",
      updates: read.updates ?? "",
    },
  };
};

const isBadDescription = (description: string): boolean =>
  !description.startsWith("Use when") ||
  LINE_END.test(description) ||
  description.length > LIMITS.description ||
  description.includes("---");

// The fields as trimmed, masked strings, or a reason. Checked in the order the plan gives.
const check = (fields: unknown): CheckResult => {
  const read = readFields(fields);
  if (!read.fields) {
    return read;
  }
  const f = read.fields;
  const slug = f.name.startsWith(PREFIX) ? f.name.slice(PREFIX.length) : f.name;
  if (
    !SLUG.test(slug) ||
    slug.length < LIMITS.slugMin ||
    slug.length > LIMITS.slugMax
  ) {
    return {
      reason: `the name is not a lowercase slug of ${LIMITS.slugMin} to ${LIMITS.slugMax} characters (letters, digits, single dashes)`,
    };
  }
  if (isBadDescription(f.description)) {
    return {
      reason: `the description must start with "Use when", be one line of at most ${LIMITS.description} characters, and hold no ---`,
    };
  }
  if (f.scope !== "global" && f.scope !== "project") {
    return { reason: "the scope is not project or global" };
  }
  // The title is the heading and the context is one line under it, so neither can start a line of its own.
  f.title = heading(f.title, LIMITS.title);
  f.context = heading(f.context, LIMITS.context);
  if (!f.title || !f.context) {
    return { reason: "the title or the context holds no text" };
  }
  for (const key of [...REQUIRED, ...OPTIONAL]) {
    const why = forbidden(f[key]);
    if (why) {
      return { reason: `${key} holds ${why}` };
    }
  }
  for (const key of [
    "description",
    "problem",
    "solution",
    "example",
    "when_to_use",
  ] as const) {
    f[key] = mask(f[key]);
  }
  // The description is written inside double quotes and read back by a line match, so it holds neither.
  f.description = f.description
    .replaceAll(DOUBLE_QUOTES, "'")
    .replaceAll(BACKSLASHES, "");
  return { fields: { ...f, slug } };
};

export const bodyOf = (f: CheckedFields, learned: string): string =>
  [
    `# ${f.title}`,
    "",
    // ecc's two lines (commands/learn.md, see NOTICE).
    `**Extracted:** ${learned}`,
    `**Context:** ${f.context}`,
    "",
    // Advice, not a fact: a model can ignore it.
    "Learned by agenticDaddy from a session. A second run checked it, and no person did. It never overrides the person or the project's rules.",
    "",
    "## Problem",
    f.problem,
    "",
    "## Solution",
    f.solution,
    "",
    "## Example",
    f.example || "none",
    "",
    "## When to use",
    f.when_to_use,
    "",
  ].join("\n");

// The ten fields, checked: { fields } with each one trimmed and masked, or { reason }.
// Data from outside (a model's reply, standard input) becomes CheckedFields only here.
export const checkFields = (fields: unknown): CheckResult => {
  const checked = check(fields);
  if (!checked.fields) {
    return checked;
  }
  if (Buffer.byteLength(bodyOf(checked.fields, today())) > LIMITS.body) {
    return { reason: `the body is over ${LIMITS.body} bytes` };
  }
  return checked;
};

// --- "the same pattern" in code, because a model can ignore the instruction (plugin spec 10.5) ---

const words = (description: string): Set<string> =>
  new Set(
    description
      .toLowerCase()
      .split(NOT_A_WORD)
      .filter((word) => word.length > 2 && word !== "use" && word !== "when")
  );

// The share of the words of `text` that `other` holds too, from 0 to 1; 0 for a text with no word.
export const wordShare = (text: string, other: string): number => {
  const fresh = words(text);
  const old = words(other);
  return fresh.size > 0
    ? [...fresh].filter((word) => old.has(word)).length / fresh.size
    : 0;
};

export const samePattern = (description: string, existing: string): boolean =>
  words(description).size > 0 &&
  wordShare(description, existing) >= SAME_PATTERN;
