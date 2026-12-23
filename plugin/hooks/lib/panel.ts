// The panel's record (RSI design 5.2): one file for each run, and one findings file for each lens,
// under ~/.claude/agenticdaddy/panel/. A run is checked whole before anything is written: a quote
// that is not on one line of the document, word for word, refuses the run. No model is asked.
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import type { Env } from "./flags.ts";
import { mask } from "./mask.ts";
import { isRecord } from "./read.ts";
import { root } from "./state.ts";

// The twelve lenses of the two rosters (plugin/skills/panel/rosters.md): folder name, then the name
// the roster gives it.
export const LENS_NAMES: Readonly<Record<string, string>> = {
  requirements: "Requirements",
  examples: "Examples",
  testing: "Testing",
  architecture: "Architecture",
  failure: "Failure",
  simplicity: "Simplicity",
  disruption: "Disruption",
  competition: "Competition",
  customer: "Customer",
  risk: "Risk",
  systems: "Systems",
  "plain-message": "Plain message",
};
export const LENSES: readonly string[] = Object.keys(LENS_NAMES);

export const MODES: readonly string[] = ["critique", "discussion", "socratic"];
const SEVERITIES: ReadonlySet<string> = new Set(["serious", "minor"]);
const MAX_ROWS = 10;
const MAX_LENSES = 6;
const HASH_LENGTH = 16;
const VERSION_LENGTH = 12;
const SLUG_LENGTH = 60;
const LIMITS = { quote: 300, text: 500, name: 40 } as const;
const LINE_BREAK = /\r?\n/u;
const NOT_SLUG = /[^a-z0-9]+/gu;
const EDGE_DASHES = /^-+|-+$/gu;
const SPACES = /\s+/gu;
const LINE_SEPARATORS = /[\u2028\u2029]/gu;

export interface RunRow {
  readonly n: number;
  readonly lens: string;
  readonly quote: string;
  readonly line: number;
  readonly lineHash: string;
  readonly severity?: string;
  readonly why?: string;
  readonly fix?: string;
  readonly question?: string;
}

export interface RunChange {
  readonly n: number;
  readonly text: string;
  readonly findings: readonly number[];
}

export interface PanelRun {
  readonly id: string;
  readonly at: string;
  readonly document: string;
  readonly hash: string;
  readonly mode: string;
  readonly lenses: readonly {
    readonly lens: string;
    readonly version: string;
  }[];
  readonly rows: readonly RunRow[];
  readonly changes: readonly RunChange[];
}

// One finding as its lens's findings file keeps it.
export interface FindingLine {
  readonly kind: "finding";
  readonly run: string;
  readonly at: string;
  readonly document: string;
  readonly hash: string;
  readonly n: number;
  readonly severity: string;
  readonly line: number;
  readonly lineHash: string;
  readonly quote: string;
  readonly why: string;
  readonly fix: string;
  readonly changes: readonly number[];
}

export interface Draft {
  readonly document: string;
  readonly text: string;
  readonly mode: string;
  readonly lenses: readonly string[];
  readonly rows: readonly RunRow[];
  readonly changes: readonly RunChange[];
}

export type Checked<T> =
  | { readonly value: T }
  | { readonly problems: string[] };

export const shortHash = (text: string, length = HASH_LENGTH): string =>
  createHash("sha256").update(text).digest("hex").slice(0, length);

export const panelRoot = (env: Env = process.env): string =>
  path.join(root(env), "panel");
export const runsDir = (env: Env = process.env): string =>
  path.join(panelRoot(env), "runs");
// Only a name of LENSES becomes part of a path.
export const findingsFile = (lens: string, env: Env = process.env): string => {
  if (!LENSES.includes(lens)) {
    throw new Error(`not a lens: ${lens}`);
  }
  return path.join(panelRoot(env), lens, "findings.jsonl");
};

// "Plain message", "plain-message" or "PLAIN MESSAGE": the folder name of a lens, or undefined.
export const lensOf = (name: unknown): string | undefined => {
  if (typeof name !== "string") {
    return undefined;
  }
  const slug = name.trim().toLowerCase().replaceAll(SPACES, "-");
  return LENSES.includes(slug) ? slug : undefined;
};

// The full path of a document as the store keys it, or undefined when it is not a file.
export const documentPath = (
  document: string,
  cwd: string
): string | undefined => {
  const file = path.resolve(cwd, document);
  try {
    return statSync(file).isFile() ? realpathSync(file) : undefined;
  } catch {
    return undefined;
  }
};

export const splitLines = (text: string): string[] => text.split(LINE_BREAK);

// Stored text: masked whole, then on one line and cut.
const stored = (text: string, limit: number): string =>
  mask(text).replaceAll(SPACES, " ").trim().slice(0, limit);

// Text from outside (a path, a name) as it is shown: masked, then in JSON quotes, so a line break
// or a quote in it can't start a line of its own. JSON leaves U+2028 and U+2029 as they are.
export const shown = (value: unknown): string =>
  JSON.stringify(mask(String(value))).replaceAll(
    LINE_SEPARATORS,
    (c) => `\\u${c.codePointAt(0)?.toString(16)}`
  );

// Input named in a reason: masked whole, shown on one line, then cut.
const cut = (value: unknown): string => shown(value).slice(0, LIMITS.name);

const textField = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

// The line number (from 1) of the first line that holds the quote word for word, or 0.
export const lineOf = (lines: readonly string[], quote: string): number =>
  lines.findIndex((line) => line.includes(quote)) + 1;

const lensesOf = (raw: unknown): Checked<string[]> => {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_LENSES) {
    return { problems: [`lenses: one to ${MAX_LENSES} lens names.`] };
  }
  const problems = raw
    .filter((name) => lensOf(name) === undefined)
    .map(
      (name) =>
        `lens ${cut(name)} is not one of the rosters: ${Object.values(LENS_NAMES).join(", ")}.`
    );
  if (problems.length) {
    return { problems };
  }
  const lenses = raw.map((name) => lensOf(name) ?? "");
  // A lens named twice would write each of its findings twice.
  return new Set(lenses).size === lenses.length
    ? { value: lenses }
    : { problems: ["lenses: a lens is named twice."] };
};

interface RowContext {
  readonly lines: readonly string[];
  readonly lenses: readonly string[];
  readonly mode: string;
}

const rowProblem = (raw: unknown, n: number, ctx: RowContext): string => {
  if (!isRecord(raw)) {
    return `row ${n}: not an object.`;
  }
  const lens = lensOf(raw.lens);
  if (lens === undefined || !ctx.lenses.includes(lens)) {
    return `row ${n}: its lens ${cut(raw.lens)} is not one of this run's lenses.`;
  }
  const quote = textField(raw.quote);
  if (!quote || LINE_BREAK.test(quote) || lineOf(ctx.lines, quote) === 0) {
    return `row ${n}: the quote is not on one line of the document, word for word: ${cut(quote)}. Correct it or drop the row.`;
  }
  if (ctx.mode === "socratic") {
    return textField(raw.question) ? "" : `row ${n}: no question.`;
  }
  if (!SEVERITIES.has(String(raw.severity))) {
    return `row ${n}: severity is serious or minor.`;
  }
  return textField(raw.why) && textField(raw.fix)
    ? ""
    : `row ${n}: a finding needs why it matters and the fix.`;
};

const toRow = (raw: unknown, n: number, ctx: RowContext): RunRow => {
  const item = isRecord(raw) ? raw : {};
  const quote = textField(item.quote);
  const line = lineOf(ctx.lines, quote);
  const common = {
    n,
    lens: lensOf(item.lens) ?? "",
    quote: stored(quote, LIMITS.quote),
    line,
    lineHash: shortHash(ctx.lines[line - 1] ?? ""),
  };
  return ctx.mode === "socratic"
    ? { ...common, question: stored(textField(item.question), LIMITS.text) }
    : {
        ...common,
        severity: String(item.severity),
        why: stored(textField(item.why), LIMITS.text),
        fix: stored(textField(item.fix), LIMITS.text),
      };
};

const rowsOf = (raw: unknown, ctx: RowContext): Checked<RunRow[]> => {
  if (!Array.isArray(raw)) {
    return { problems: ["rows: a list of rows."] };
  }
  if (raw.length > MAX_ROWS) {
    return { problems: [`rows: at most ten, ${raw.length} were sent.`] };
  }
  const problems = raw
    .map((item, i) => rowProblem(item, i + 1, ctx))
    .filter(Boolean);
  return problems.length
    ? { problems }
    : { value: raw.map((item, i) => toRow(item, i + 1, ctx)) };
};

const isChange = (item: unknown, rows: number): boolean =>
  isRecord(item) &&
  textField(item.text) !== "" &&
  Array.isArray(item.findings) &&
  item.findings.every((n) => Number.isInteger(n) && n >= 1 && n <= rows);

const toChange = (item: unknown, i: number): RunChange => {
  const change = isRecord(item) ? item : {};
  return {
    n: i + 1,
    text: stored(textField(change.text), LIMITS.text),
    findings: Array.isArray(change.findings) ? change.findings.map(Number) : [],
  };
};

const changesOf = (raw: unknown, rows: number): Checked<RunChange[]> => {
  if (raw === undefined) {
    return { value: [] };
  }
  if (!Array.isArray(raw)) {
    return { problems: ["changes: a list of changes."] };
  }
  const problems = raw.flatMap((item, i) =>
    isChange(item, rows)
      ? []
      : [
          `change ${i + 1}: a text, and findings that are row numbers of this run.`,
        ]
  );
  return problems.length ? { problems } : { value: raw.map(toChange) };
};

const readDocument = (
  raw: unknown,
  cwd: string
): Checked<{ file: string; text: string }> => {
  const file =
    typeof raw === "string" && raw ? documentPath(raw, cwd) : undefined;
  return file
    ? { value: { file, text: readFileSync(file, "utf-8") } }
    : { problems: [`document: no file at ${cut(raw)}.`] };
};

const problemsOf = (...checked: readonly Checked<unknown>[]): string[] =>
  checked.flatMap((c) => ("problems" in c ? c.problems : []));

// The run the skill sent, checked whole: its problems, or the draft of the run.
export const checkRun = (input: unknown, cwd: string): Checked<Draft> => {
  if (!isRecord(input)) {
    return { problems: ["The input is not a run: send one JSON object."] };
  }
  const mode = input.mode === undefined ? "critique" : String(input.mode);
  if (!MODES.includes(mode)) {
    return { problems: [`mode: one of ${MODES.join(", ")}.`] };
  }
  const document = readDocument(input.document, cwd);
  const lenses = lensesOf(input.lenses);
  if ("problems" in document || "problems" in lenses) {
    return { problems: problemsOf(document, lenses) };
  }
  const ctx = {
    lines: splitLines(document.value.text),
    lenses: lenses.value,
    mode,
  };
  const rows = rowsOf(input.rows, ctx);
  if ("problems" in rows) {
    return rows;
  }
  const changes = changesOf(input.changes, rows.value.length);
  if ("problems" in changes) {
    return changes;
  }
  return {
    value: {
      document: document.value.file,
      text: document.value.text,
      mode,
      lenses: lenses.value,
      rows: rows.value,
      changes: changes.value,
    },
  };
};

// A lens's version: its charter alone, or the hash of the lessons a loop kept for it.
const versionOf = (lens: string, env: Env): string => {
  const lessons = path.join(panelRoot(env), lens, "lessons.md");
  return existsSync(lessons)
    ? shortHash(readFileSync(lessons, "utf-8"), VERSION_LENGTH)
    : "charter";
};

const slugOf = (document: string): string =>
  path
    .basename(document, path.extname(document))
    .toLowerCase()
    .replaceAll(NOT_SLUG, "-")
    .replaceAll(EDGE_DASHES, "")
    .slice(0, SLUG_LENGTH) || "document";

const isTaken = (error: unknown): boolean =>
  isRecord(error) && error.code === "EEXIST";

// Writes the run file under the first free number of that day and document. `wx` makes two runs
// at the same time take two numbers.
const writeRunFile = (draft: Omit<PanelRun, "id">, env: Env): PanelRun => {
  const dir = runsDir(env);
  mkdirSync(dir, { recursive: true });
  const stem = `${draft.at.slice(0, 10)}-${slugOf(draft.document)}`;
  for (let n = 1; ; n += 1) {
    const run = { id: `${stem}-${n}`, ...draft };
    try {
      writeFileSync(
        path.join(dir, `${run.id}.json`),
        `${JSON.stringify(run, null, 1)}\n`,
        { flag: "wx" }
      );
      return run;
    } catch (error) {
      if (!isTaken(error)) {
        throw error;
      }
    }
  }
};

const findingOf = (run: PanelRun, row: RunRow): FindingLine => ({
  kind: "finding",
  run: run.id,
  at: run.at,
  document: run.document,
  hash: run.hash,
  n: row.n,
  severity: row.severity ?? "",
  line: row.line,
  lineHash: row.lineHash,
  quote: row.quote,
  why: row.why ?? "",
  fix: row.fix ?? "",
  changes: run.changes
    .filter((c) => c.findings.includes(row.n))
    .map((c) => c.n),
});

// Appends lines to one lens's findings file.
export const appendLines = (
  lens: string,
  lines: readonly object[],
  env: Env = process.env
): void => {
  if (lines.length === 0) {
    return;
  }
  const file = findingsFile(lens, env);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(
    file,
    lines.map((line) => `${JSON.stringify(line)}\n`).join("")
  );
};

// Writes the run file, then each finding to the findings file of its own lens and no other.
export const writeRun = (draft: Draft, env: Env = process.env): PanelRun => {
  const run = writeRunFile(
    {
      at: new Date().toISOString(),
      document: draft.document,
      hash: shortHash(draft.text),
      mode: draft.mode,
      lenses: draft.lenses.map((lens) => ({
        lens,
        version: versionOf(lens, env),
      })),
      rows: draft.rows,
      changes: draft.changes,
    },
    env
  );
  if (run.mode !== "socratic") {
    for (const lens of draft.lenses) {
      appendLines(
        lens,
        run.rows
          .filter((row) => row.lens === lens)
          .map((row) => findingOf(run, row)),
        env
      );
    }
  }
  return run;
};
