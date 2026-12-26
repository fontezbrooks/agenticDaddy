// What became of each finding of the panel (RSI design 5.2, decision 5). Each outcome is a new
// line in the findings file of the finding's lens:
//   picked      the person typed `/ad:design <path> with changes ...` and named its change
//   passed-on   the design skill handed the numbers on; it counts as picked only once applied
//   not-picked  a pick named other changes, or `with changes none`
//   applied     the document was revised and its quoted line is gone
//   left        the document was revised and its quoted line is still there
// A finding with neither applied nor left is open, and unknown once it is 30 days old.
// Nothing here throws on a broken store: a bad line or file is skipped.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import type { Env } from "./flags.ts";
import { writeSignal } from "./ledger.ts";
import {
  appendLines,
  documentPath,
  findingsFile,
  LENSES,
  runsDir,
  shortHash,
  splitLines,
} from "./panel.ts";
import type { FindingLine, PanelRun } from "./panel.ts";
import { isRecord } from "./read.ts";

export type Pick = "picked" | "passed-on" | "not-picked";
export type LineState = "applied" | "left";
type Outcome = Pick | LineState;

export interface OutcomeLine {
  readonly kind: "outcome";
  readonly run: string;
  readonly n: number;
  readonly outcome: Outcome;
  readonly at: string;
}

export interface FindingSummary {
  readonly lens: string;
  readonly finding: FindingLine;
  readonly pick: Pick | "none";
  readonly line: LineState | "open" | "unknown";
  readonly isPicked: boolean;
}

const OPEN_DAYS = 30;
const DAY_MS = 86_400_000;
// Strongest first: a typed pick beats one passed on, and both beat a pick of other changes.
const PICKS: readonly Pick[] = ["picked", "passed-on", "not-picked"];
const STATES: readonly LineState[] = ["applied", "left"];
const PICK_WORDS =
  /\bwith\s+changes?\s+(?<list>none\b|\d+(?:\s*(?:,|and|&)\s*\d+)*)/iu;
const NUMBER = /\d+/gu;
// The path at the start of the words: in double or single quotes, which may hold spaces, or bare.
const FIRST_PATH =
  /^\s*(?:"(?<double>[^"]+)"|'(?<single>[^']+)'|(?<bare>\S+))/u;

const isPick = (value: unknown): value is Pick =>
  PICKS.some((p) => p === value);
const isState = (value: unknown): value is LineState =>
  STATES.some((s) => s === value);

const parseLines = (file: string): unknown[] => {
  let text = "";
  try {
    text = readFileSync(file, "utf-8");
  } catch {
    return [];
  }
  return text.split("\n").flatMap((line) => {
    try {
      return line ? [JSON.parse(line)] : [];
    } catch {
      return [];
    }
  });
};

const isFinding = (value: unknown): value is FindingLine =>
  isRecord(value) &&
  value.kind === "finding" &&
  typeof value.run === "string" &&
  typeof value.document === "string" &&
  typeof value.at === "string" &&
  typeof value.n === "number";

const isOutcome = (value: unknown): value is OutcomeLine =>
  isRecord(value) &&
  value.kind === "outcome" &&
  typeof value.run === "string" &&
  typeof value.n === "number" &&
  (isPick(value.outcome) || isState(value.outcome));

interface LensFile {
  readonly lens: string;
  readonly findings: readonly FindingLine[];
  readonly outcomes: readonly OutcomeLine[];
}

const readLens = (lens: string, env: Env): LensFile => {
  const lines = parseLines(findingsFile(lens, env));
  return {
    lens,
    findings: lines.filter(isFinding),
    outcomes: lines.filter(isOutcome),
  };
};

const outcomesOf = (file: LensFile, finding: FindingLine): readonly Outcome[] =>
  file.outcomes
    .filter((o) => o.run === finding.run && o.n === finding.n)
    .map((o) => o.outcome);

const lastState = (outcomes: readonly Outcome[]): LineState | undefined =>
  outcomes.findLast(isState);

const pickOf = (outcomes: readonly Outcome[]): Pick | "none" =>
  PICKS.find((p) => outcomes.includes(p)) ?? "none";

const summarize = (
  file: LensFile,
  finding: FindingLine,
  now: number
): FindingSummary => {
  const outcomes = outcomesOf(file, finding);
  const pick = pickOf(outcomes);
  const isOld = now - Date.parse(finding.at) > OPEN_DAYS * DAY_MS;
  const line = lastState(outcomes) ?? (isOld ? "unknown" : "open");
  return {
    lens: file.lens,
    finding,
    pick,
    line,
    isPicked: pick === "picked" || (pick === "passed-on" && line === "applied"),
  };
};

// Every finding of one lens, oldest first, with what became of it.
export const lensFindings = (
  lens: string,
  env: Env = process.env,
  now = Date.now()
): FindingSummary[] => {
  const file = readLens(lens, env);
  return file.findings.map((f) => summarize(file, f, now));
};

// Every finding on the document, lens by lens in roster order, oldest first, with what became of it.
export const findingsOn = (
  document: string,
  env: Env = process.env,
  now = Date.now()
): FindingSummary[] =>
  LENSES.flatMap((lens) => {
    const file = readLens(lens, env);
    return file.findings
      .filter((f) => f.document === document)
      .map((f) => summarize(file, f, now));
  });

const readText = (file: string): string | undefined => {
  try {
    return readFileSync(file, "utf-8");
  } catch {
    return undefined;
  }
};

// Appends outcome lines to a lens's findings file, and for each one ledger line of `session`: the
// evidence a lens loop rests on (design 3.5 check 3, 5.7). With no session the ledger gets none.
const appendOutcomes = (
  lens: string,
  document: string,
  lines: readonly OutcomeLine[],
  env: Env,
  session: unknown
): void => {
  appendLines(lens, lines, env);
  for (const line of lines) {
    writeSignal(
      session,
      path.dirname(document),
      {
        event: "lens-outcome",
        unit: "lens",
        lens,
        run: line.run,
        document,
        n: line.n,
        outcome: line.outcome,
      },
      env
    );
  }
};

const outcomeLine = (
  run: string,
  n: number,
  outcome: Outcome
): OutcomeLine => ({
  kind: "outcome",
  run,
  n,
  outcome,
  at: new Date().toISOString(),
});

// Looks at the document again: a finding of an older version of it is left when its line is still
// there, and applied when it is gone. A line is written only when that differs from the last one.
export const judgeDocument = (
  document: string,
  env: Env = process.env,
  session?: unknown
): void => {
  const text = readText(document);
  if (text === undefined) {
    return;
  }
  const hash = shortHash(text);
  const lines = new Set(splitLines(text).map((line) => shortHash(line)));
  for (const lens of LENSES) {
    const file = readLens(lens, env);
    const changed = file.findings.flatMap((f) => {
      const last = lastState(outcomesOf(file, f));
      // The text it was found on, never judged: open. Put back after a revision: judged again.
      if (f.document !== document || (f.hash === hash && last === undefined)) {
        return [];
      }
      const state: LineState = lines.has(f.lineHash) ? "left" : "applied";
      return last === state ? [] : [outcomeLine(f.run, f.n, state)];
    });
    appendOutcomes(lens, document, changed, env, session);
  }
};

const isRun = (value: unknown): value is PanelRun =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.at === "string" &&
  typeof value.document === "string" &&
  Array.isArray(value.rows) &&
  Array.isArray(value.changes);

const readRun = (file: string): PanelRun | undefined => {
  try {
    const run: unknown = JSON.parse(readFileSync(file, "utf-8"));
    return isRun(run) ? run : undefined;
  } catch {
    return undefined;
  }
};

// The newest run with findings on the document, or undefined.
const newestRun = (document: string, env: Env): PanelRun | undefined => {
  const dir = runsDir(env);
  if (!existsSync(dir)) {
    return undefined;
  }
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => readRun(path.join(dir, name)))
    .filter(
      (run): run is PanelRun =>
        run !== undefined &&
        run.document === document &&
        run.mode !== "socratic"
    )
    .toSorted((a, b) => (a.at < b.at ? -1 : 1))
    .at(-1);
};

// The change numbers in the words of a pick, "none", or undefined when the words hold no pick.
export const parsePick = (words: string): number[] | "none" | undefined => {
  const list = words.match(PICK_WORDS)?.groups?.list;
  if (list === undefined) {
    return undefined;
  }
  return list.toLowerCase() === "none"
    ? "none"
    : [...list.matchAll(NUMBER)].map((m) => Number(m[0]));
};

export type PickResult =
  | { readonly run: string; readonly findings: readonly number[] }
  | { readonly problem: string };

// Writes the pick for each finding of the newest run on the document: `how` for the findings of the
// named changes, not-picked for the others.
export const recordPick = (
  document: string,
  pick: readonly number[] | "none",
  how: "picked" | "passed-on",
  env: Env = process.env,
  session?: unknown
): PickResult => {
  const run = newestRun(document, env);
  if (run === undefined) {
    return { problem: `No panel run on ${document}.` };
  }
  const named = pick === "none" ? [] : pick;
  const unknown = named.filter((n) => !run.changes.some((c) => c.n === n));
  if (unknown.length) {
    return {
      problem: `Run ${run.id} has no change ${unknown.join(", ")}: it has ${run.changes.length}.`,
    };
  }
  const chosen = new Set(
    run.changes.filter((c) => named.includes(c.n)).flatMap((c) => c.findings)
  );
  for (const lens of LENSES) {
    appendOutcomes(
      lens,
      document,
      run.rows
        .filter((r) => r.lens === lens)
        .map((r) =>
          outcomeLine(run.id, r.n, chosen.has(r.n) ? how : "not-picked")
        ),
      env,
      session
    );
  }
  return { run: run.id, findings: [...chosen].toSorted((a, b) => a - b) };
};

// The words after a typed /ad:design: `<path> with changes 1 and 3` or `with changes none`. Writes
// nothing when they hold no pick, or name no document that has a run.
export const recordTypedPick = (
  args: string,
  cwd: string,
  env: Env = process.env,
  session?: unknown
): void => {
  const pick = parsePick(args);
  const found = args.match(FIRST_PATH)?.groups;
  const word = found?.double ?? found?.single ?? found?.bare;
  if (
    pick === undefined ||
    word === undefined ||
    word.toLowerCase() === "with"
  ) {
    return;
  }
  const document = documentPath(word, cwd);
  if (document !== undefined) {
    recordPick(document, pick, "picked", env, session);
  }
};

const LEFT_LIMIT = 2;

export const lineKey = (lens: string, lineHash: string): string =>
  `${lens}:${lineHash}`;

// The lens and line pairs a lens left in two runs already on this document, with the line as it
// was. The lens does not raise them a third time (design 5.2). A changed line has another hash, and
// two findings of one run on one line are one time.
export const leftTwice = (
  summaries: readonly FindingSummary[]
): Set<string> => {
  const runs = new Map<string, Set<string>>();
  for (const s of summaries) {
    if (s.line === "left") {
      const key = lineKey(s.lens, s.finding.lineHash);
      runs.set(key, new Set([...(runs.get(key) ?? []), s.finding.run]));
    }
  }
  return new Set(
    [...runs].filter(([, ids]) => ids.size >= LEFT_LIMIT).map(([key]) => key)
  );
};
