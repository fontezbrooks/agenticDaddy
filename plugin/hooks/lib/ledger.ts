// The ledger (RSI design 3.3): one JSON line per signal in ~/.claude/agenticdaddy/outcomes/<year>-<month>.jsonl,
// a new file each month. Nothing is ever changed or removed. Hooks and ad.ts commands write it in
// every profile, and `ad.ts score` reads it.
//
// A line holds ids, counts, exit codes and reasons from a fixed list, and a check as its command after
// maskCommand. Never text that a person typed, a model said or a tool returned: a plan is named by a
// hash of its file's path, because its file name holds its title, and a reviewer by a hash of the login.
//
// A write never holds up a session: any problem drops the line, and the caller goes on.
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import type { Env } from "./flags.ts";
import { maskCommand } from "./mask.ts";
import { LENSES } from "./panel.ts";
import { isRecord } from "./read.ts";
import { isSessionId, project, read, root, sessionKind } from "./state.ts";

// Each event and the stage of design section 4 it is a signal of.
const EVENTS = {
  "plan-written": 4,
  "plan-refused": 4,
  "plan-approved": 4,
  "plan-abandoned": 4,
  "plan-stale": 4,
  "plan-done": 4,
  "red-recorded": 4,
  "red-refused": 4,
  ruling: 4,
  done: 5,
  check: 6,
  "turn-sent-back": 6,
  "turn-let-go": 6,
  "fix-failed": 6,
  // the first edit after a recorded check: one line for each stretch of edits
  edit: 6,
  "review-threads": 7,
  // how many CI checks of a pushed commit failed, as /ad:pr counted them
  "ci-checks": 7,
  // the loops that write proposals (RSI increment 5): a proposal and what the person did with it,
  // and a paid learning run, its signal before it pays and its cost after
  "proposal-written": 8,
  "proposal-kept": 8,
  "proposal-rejected": 8,
  "proposal-reverted": 8,
  "learn-signal": 8,
  "learn-run": 8,
  // what became of one finding of the panel (design 5.2): the evidence of a lens loop (5.7)
  "lens-outcome": 8,
} as const;
export type LedgerEvent = keyof typeof EVENTS;

const REASONS = [
  // who approved a plan, or why it is a draft
  "size",
  "unattended",
  "task",
  "typed",
  "draft",
  // why a plan was abandoned
  "command",
  "replaced",
  // why red refused, or done did not finish
  "passes",
  "never-ran",
  "did-not-finish",
  // why a turn went on with unchecked edits
  "stopped-again",
  "observe",
  "minimal",
  // what started a learning run: a signal in the transcript, or a trigger of stages 5 to 7
  "debugging",
  "research",
  "correction",
  "done-runs",
  "fixes",
  "escape",
  "threads-fixed",
  "checks-fixed",
] as const;
export type Reason = (typeof REASONS)[number];

export interface Signal {
  readonly event: LedgerEvent;
  // the path of the plan file: it is written as a hash
  readonly plan?: string;
  readonly task?: string;
  readonly exit?: number | null;
  readonly reason?: Reason;
  readonly check?: string;
  readonly commit?: string;
  readonly reviewer?: string;
  readonly threads?: number;
  readonly failed?: number;
  // the unit of a proposal, and its id
  readonly unit?: "facts" | "skill" | "lens";
  readonly proposal?: string;
  // what a learning run cost and the month's limit then, in dollars
  readonly cost?: number;
  readonly limit?: number;
  // a finding of the panel: its lens, its run and document (written as hashes), its number and outcome
  readonly lens?: string;
  readonly run?: string;
  readonly document?: string;
  readonly n?: number;
  readonly outcome?: string;
}

export interface LedgerLine {
  readonly at: string;
  readonly session: string;
  readonly project: string;
  readonly person: boolean;
  readonly stage: number;
  readonly event: LedgerEvent;
  readonly plan?: string | undefined;
  readonly task?: string | undefined;
  readonly exit?: number | null | undefined;
  readonly reason?: string | undefined;
  readonly check?: string | undefined;
  readonly commit?: string | undefined;
  readonly reviewer?: string | undefined;
  readonly threads?: number | undefined;
  readonly failed?: number | undefined;
  readonly unit?: string | undefined;
  readonly proposal?: string | undefined;
  readonly cost?: number | undefined;
  readonly limit?: number | undefined;
  readonly lens?: string | undefined;
  readonly run?: string | undefined;
  readonly document?: string | undefined;
  readonly n?: number | undefined;
  readonly outcome?: string | undefined;
}

export const CHECK_LENGTH = 300;
const ID_LENGTH = 12;
const TASK = /^T\d{1,4}$/u;
const COMMIT = /^[0-9a-f]{7,40}$/u;
// A GitHub login, and the [bot] mark of an app.
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/u;
const MONTH_FILE = /^\d{4}-\d{2}\.jsonl$/u;
// The id of a proposal, as bin/commands/proposal-file.ts makes it.
const PROPOSAL = /^\d{4}-\d{2}-\d{2}-(?:facts|skill|lens)-[1-9]\d{0,3}$/u;
const UNITS: ReadonlySet<unknown> = new Set(["facts", "skill", "lens"]);
const OUTCOMES: ReadonlySet<unknown> = new Set([
  "picked",
  "passed-on",
  "not-picked",
  "applied",
  "left",
]);

const isEvent = (value: unknown): value is LedgerEvent =>
  typeof value === "string" && Object.hasOwn(EVENTS, value);

export const isReason = (value: unknown): value is Reason =>
  REASONS.some((reason) => reason === value);

const isCount = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 0;

const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const shortHash = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, ID_LENGTH);

// A short name for a plan file. The same path gives the same name in every command and hook.
export const planId = (file: string): string => shortHash(path.resolve(file));

const outcomesDir = (env: Env): string => path.join(root(env), "outcomes");

const isText = (value: unknown): value is string => typeof value === "string";

// The form of each field a signal may have. A field that is left out is in form.
const FORMS: Readonly<Record<string, (value: unknown) => boolean>> = {
  plan: isText,
  task: (value) => isText(value) && TASK.test(value),
  exit: (value) => value === null || Number.isInteger(value),
  reason: isReason,
  check: isText,
  commit: (value) => isText(value) && COMMIT.test(value),
  reviewer: (value) => isText(value) && LOGIN.test(value),
  threads: isCount,
  failed: isCount,
  unit: (value) => UNITS.has(value),
  proposal: (value) => isText(value) && PROPOSAL.test(value),
  cost: isAmount,
  limit: isAmount,
  lens: (value) => LENSES.includes(String(value)),
  run: (value) => isText(value) && value !== "",
  document: (value) => isText(value) && value !== "",
  n: isCount,
  outcome: (value) => OUTCOMES.has(value),
};

const isInForm = (s: Signal): boolean =>
  Object.entries(FORMS).every(([key, isGood]) => {
    const value: unknown = Reflect.get(s, key);
    return value === undefined || isGood(value);
  });

// The fields of a signal as they go into a line, or null when one is out of its form.
const fieldsOf = (s: Signal): Record<string, unknown> | null => {
  if (!isInForm(s)) {
    return null;
  }
  return {
    plan: s.plan === undefined ? undefined : planId(s.plan),
    task: s.task,
    exit: s.exit,
    reason: s.reason,
    check:
      s.check === undefined
        ? undefined
        : maskCommand(s.check).slice(0, CHECK_LENGTH),
    commit: s.commit,
    // A login is a name a tool returned: it tells reviewers apart, and is kept as a hash.
    reviewer: s.reviewer === undefined ? undefined : shortHash(s.reviewer),
    threads: s.threads,
    failed: s.failed,
    unit: s.unit,
    proposal: s.proposal,
    cost: s.cost,
    limit: s.limit,
    lens: s.lens,
    // A run's id and a document's path hold its file name: kept as hashes, which tell them apart.
    run: s.run === undefined ? undefined : shortHash(s.run),
    document: s.document === undefined ? undefined : shortHash(s.document),
    n: s.n,
    outcome: s.outcome,
  };
};

const lineFor = (
  session: unknown,
  cwd: unknown,
  signal: Signal,
  env: Env
): LedgerLine | null => {
  if (!isRecord(signal) || !isEvent(signal.event) || !isSessionId(session)) {
    return null;
  }
  const fields = fieldsOf(signal);
  if (fields === null) {
    return null;
  }
  return {
    at: new Date().toISOString(),
    session,
    project: project(typeof cwd === "string" ? cwd : process.cwd()),
    person: sessionKind(read(session), env) === "attended",
    stage: EVENTS[signal.event],
    event: signal.event,
    ...fields,
  };
};

// Appends the line of one signal. True when it was written; false when it was dropped.
export const writeSignal = (
  session: unknown,
  cwd: unknown,
  signal: Signal,
  env: Env = process.env
): boolean => {
  try {
    const line = lineFor(session, cwd, signal, env);
    if (line === null) {
      return false;
    }
    const dir = outcomesDir(env);
    mkdirSync(dir, { recursive: true });
    appendFileSync(
      path.join(dir, `${line.at.slice(0, 7)}.jsonl`),
      `${JSON.stringify(line)}\n`
    );
    return true;
  } catch {
    return false;
  }
};

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const numberOf = (value: unknown): number | undefined =>
  typeof value === "number" ? value : undefined;

const ledgerLineOf = (text: string): LedgerLine | null => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value)) {
    return null;
  }
  const { at, session, event } = value;
  if (
    typeof at !== "string" ||
    Number.isNaN(Date.parse(at)) ||
    !isSessionId(session) ||
    !isEvent(event)
  ) {
    return null;
  }
  return {
    at,
    session,
    project: textOf(value.project) ?? "",
    person: value.person === true,
    stage: EVENTS[event],
    event,
    plan: textOf(value.plan),
    task: textOf(value.task),
    exit: value.exit === null ? null : numberOf(value.exit),
    reason: textOf(value.reason),
    check: textOf(value.check),
    commit: textOf(value.commit),
    reviewer: textOf(value.reviewer),
    threads: numberOf(value.threads),
    failed: numberOf(value.failed),
    unit: textOf(value.unit),
    proposal: textOf(value.proposal),
    cost: numberOf(value.cost),
    limit: numberOf(value.limit),
    lens: textOf(value.lens),
    run: textOf(value.run),
    document: textOf(value.document),
    n: numberOf(value.n),
    outcome: textOf(value.outcome),
  };
};

// A ledger line and its text as the file holds it: the gate finds a proposal's evidence by its text.
export interface LedgerEntry {
  readonly line: LedgerLine;
  readonly text: string;
}

const entriesOf = (file: string): LedgerEntry[] =>
  readFileSync(file, "utf-8")
    .split("\n")
    .flatMap((raw) => {
      const text = raw.trim();
      const line = ledgerLineOf(text);
      return line ? [{ line, text }] : [];
    });

// The lines of the month files whose name passes `isWanted`, oldest month first. A line that is no
// ledger line is skipped.
const readMonths = (
  env: Env,
  isWanted: (name: string) => boolean
): LedgerEntry[] => {
  let dir: string;
  let names: string[];
  try {
    dir = outcomesDir(env);
    names = readdirSync(dir).filter(
      (name) => MONTH_FILE.test(name) && isWanted(name)
    );
  } catch {
    return [];
  }
  return names.toSorted().flatMap((name) => entriesOf(path.join(dir, name)));
};

// Every line of every month file, oldest month first.
export const readLedger = (env: Env = process.env): LedgerLine[] =>
  readMonths(env, () => true).map((entry) => entry.line);

// The lines and their text from the month of `since` on: a month file older than that is not opened.
export const readEntriesSince = (
  since: number,
  env: Env = process.env
): LedgerEntry[] => {
  const first = `${new Date(since).toISOString().slice(0, 7)}.jsonl`;
  return readMonths(env, (name) => name >= first);
};

// The lines of the month files from the month of `since` on: the triggers look back 30 days.
export const readLedgerSince = (
  since: number,
  env: Env = process.env
): LedgerLine[] => readEntriesSince(since, env).map((entry) => entry.line);
