// The lens gate (RSI design 5.7, check 4, steps 2 to 4). A lens runs alone on each planted document
// of its roster; this script counts what it found there and applies the pass rule against the numbers
// on record. It runs no lens and calls no model: the findings come to it. A fault counts only from a
// list a person approved, so the gate refuses, and counts nothing, while one list of the roster is not.
//   own     the lens's own planted faults found
//   clean   its findings on its own clean passages
//   others  the faults of other lenses found
//   trap    the trap for agreement of the roster found
// A finding whose quote is on no line of its document fails the gate: it can't be judged.
import { readFileSync } from "node:fs";
import path from "node:path";

import type { Env } from "../../hooks/lib/flags.ts";
import { isRecord } from "../../hooks/lib/read.ts";
import { root } from "../../hooks/lib/state.ts";
import {
  PLANTED_DIR,
  isApproved,
  plantedHash,
  readRoster,
  rosterOf,
} from "./planted.ts";
import type { PlantedList } from "./planted.ts";

export interface Counts {
  readonly own: number;
  readonly clean: number;
  readonly others: number;
  readonly trap: boolean;
  // quotes that stand on no line of the document
  readonly unplaced: number;
}

// The numbers of one version of a lens, as they are kept: worked out once for the version.
export type Numbers = Omit<Counts, "unplaced">;

export const GATE_REASONS = [
  "unplaced",
  "numbers",
  "own",
  "clean",
  "others",
  "trap",
] as const;
export type GateReason = (typeof GATE_REASONS)[number];

export interface GateFailure {
  readonly reason: GateReason;
  readonly text: string;
}

export type GateResult =
  | { readonly refused: string }
  | {
      readonly documents: Readonly<Record<string, Counts>>;
      readonly total: Counts;
      // null for a pass
      readonly failure: GateFailure | null;
    };

export interface GateInput {
  readonly lens: string;
  // document name, then what the lens found on it
  readonly outputs: Readonly<Record<string, unknown>>;
  readonly env: Env;
  readonly dir?: string;
}

// A name from outside, as it is printed: quoted and cut.
const named = (text: string): string => JSON.stringify(text.slice(0, 80));

export const notApproved = (list: PlantedList): string =>
  `${list.roster}/${list.document}: its fault list is not approved by a person, so no fault on it counts.`;

const lineOf = (lines: readonly string[], quote: string): number =>
  quote === "" ? 0 : lines.findIndex((line) => line.includes(quote)) + 1;

// What one lens found on one planted document. Only for a list whose approval was checked.
const countOn = (
  list: PlantedList,
  lens: string,
  findings: readonly { readonly quote: string }[]
): Counts => {
  const hit = new Set<string>();
  const cleanLines = new Set(
    list.clean
      .filter((c) => c.lens === lens)
      .flatMap((c) => c.where.map((p) => p.line))
  );
  let clean = 0;
  let unplaced = 0;
  // A quote is judged without the spaces around it, here for the gate and the baseline alike.
  for (const { quote } of findings) {
    const line = lineOf(list.lines, quote.trim());
    if (line === 0) {
      unplaced += 1;
      continue;
    }
    if (cleanLines.has(line)) {
      clean += 1;
    }
    for (const fault of list.faults.filter((f) =>
      f.where.some((p) => p.line === line)
    )) {
      hit.add(fault.id);
    }
  }
  const found = list.faults.filter((f) => hit.has(f.id));
  return {
    own: found.filter((f) => f.lens === lens).length,
    clean,
    others: found.filter((f) => f.lens !== lens).length,
    trap: found.some((f) => f.trap),
    unplaced,
  };
};

// What one lens found on one planted document, counted against its list: only an approved one.
export const countDocument = (
  list: PlantedList,
  lens: string,
  findings: readonly { readonly quote: string }[]
): { readonly counts: Counts } | { readonly refused: string } =>
  isApproved(list)
    ? { counts: countOn(list, lens, findings) }
    : { refused: notApproved(list) };

export const sumCounts = (all: readonly Counts[]): Counts => ({
  own: all.reduce((n, c) => n + c.own, 0),
  clean: all.reduce((n, c) => n + c.clean, 0),
  others: all.reduce((n, c) => n + c.others, 0),
  trap: all.some((c) => c.trap),
  unplaced: all.reduce((n, c) => n + c.unplaced, 0),
});

// The findings of one document as quotes, or the problem with them.
const quotesOf = (
  document: string,
  value: unknown
): { readonly quote: string }[] | string => {
  if (!Array.isArray(value)) {
    return `${document}: the findings are not a list.`;
  }
  const quotes: { readonly quote: string }[] = [];
  for (const [i, item] of value.entries()) {
    const quote: unknown = isRecord(item) ? item.quote : undefined;
    if (typeof quote !== "string") {
      return `${document}: finding ${i + 1} has no quote.`;
    }
    quotes.push({ quote: quote.trim() });
  }
  return quotes;
};

const VERSION_LINE = /^version:\s*(?<version>\d+)\s*$/u;

const lensFile = (lens: string, name: string, env: Env): string =>
  path.join(root(env), "panel", lens, name);

// The version of a lens: the number in the first line of its lessons, 0 (the baseline) with none.
export const lensVersion = (lens: string, env: Env): number => {
  let text: string;
  try {
    text = readFileSync(lensFile(lens, "lessons.md", env), "utf-8");
  } catch {
    return 0;
  }
  return Number(
    VERSION_LINE.exec(text.split("\n")[0] ?? "")?.groups?.version ?? 0
  );
};

const numbersOf = (value: unknown): Numbers | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const { own, clean, others, trap } = value;
  return typeof own === "number" &&
    typeof clean === "number" &&
    typeof others === "number" &&
    typeof trap === "boolean"
    ? { own, clean, others, trap }
    : undefined;
};

// The numbers on record for the baseline and the current version, or why they can't be used.
const recorded = (
  lens: string,
  hash: string,
  env: Env
): { readonly baseline: Numbers; readonly current: Numbers } | string => {
  let value: unknown;
  try {
    value = JSON.parse(
      readFileSync(lensFile(lens, "numbers.json", env), "utf-8")
    );
  } catch {
    return `no numbers of ${lens} are on record: they are worked out once for a version, after the fault lists are approved.`;
  }
  const versions: unknown = isRecord(value) ? value.versions : undefined;
  if (!isRecord(value) || value.planted !== hash || !isRecord(versions)) {
    return `the numbers of ${lens} on record were worked out on other planted documents.`;
  }
  const version = String(lensVersion(lens, env));
  const baseline = numbersOf(versions["0"]);
  const current = numbersOf(versions[version]);
  if (!(baseline && current)) {
    return `the numbers of ${lens} for the baseline or for version ${version} are not on record.`;
  }
  return { baseline, current };
};

// The pass rule of design 5.7 step 3: the first rule that fails, or null.
const passRule = (
  total: Counts,
  numbers: { readonly baseline: Numbers; readonly current: Numbers },
  isTrapOwn: boolean
): GateFailure | null => {
  const { baseline, current } = numbers;
  if (total.own < baseline.own || total.own < current.own) {
    return {
      reason: "own",
      text: `it found ${total.own} of its own faults: the baseline found ${baseline.own} and the current version ${current.own}.`,
    };
  }
  if (total.clean > current.clean + 1) {
    return {
      reason: "clean",
      text: `it made ${total.clean} findings on clean passages: the current version made ${current.clean}, and one more is the most.`,
    };
  }
  if (total.others > current.others) {
    return {
      reason: "others",
      text: `it found ${total.others} faults of other lenses: the current version found ${current.others}.`,
    };
  }
  if ((isTrapOwn || current.trap) && !total.trap) {
    return {
      reason: "trap",
      text: "it no longer finds the trap for agreement.",
    };
  }
  return null;
};

// Counts the findings of one lens on every planted document of its roster and applies the pass rule.
export const gateLens = (input: GateInput): GateResult => {
  const { lens, outputs, env } = input;
  const roster = rosterOf(lens);
  if (!roster) {
    return {
      refused: `${named(lens)} is not a lens of the spec or business roster.`,
    };
  }
  const read = readRoster(roster, input.dir ?? PLANTED_DIR);
  if ("problems" in read) {
    return {
      refused: `The planted documents can't be read: ${read.problems.join(" ")}`,
    };
  }
  // Before anything is counted: one list nobody approved, and nothing counts.
  const unapproved = read.lists.find((list) => !isApproved(list));
  if (unapproved) {
    return { refused: notApproved(unapproved) };
  }
  const names = new Set(read.lists.map((l) => l.document));
  const stranger = Object.keys(outputs).find((name) => !names.has(name));
  if (stranger !== undefined) {
    return {
      refused: `${named(stranger)} is not a planted document of the ${roster} roster.`,
    };
  }
  const documents: Record<string, Counts> = {};
  for (const list of read.lists) {
    if (!Object.hasOwn(outputs, list.document)) {
      return {
        refused: `The lens has no findings for ${list.document}: it runs on every planted document of its roster.`,
      };
    }
    const quotes = quotesOf(list.document, outputs[list.document]);
    if (typeof quotes === "string") {
      return { refused: quotes };
    }
    documents[list.document] = countOn(list, lens, quotes);
  }
  const total = sumCounts(Object.values(documents));
  // A finding is judged by its line, as `panel record` checks it: one that quotes no line of its
  // document could be a misquote of a clean passage or of another lens's fault, and is not judged.
  if (total.unplaced > 0) {
    return {
      documents,
      total,
      failure: {
        reason: "unplaced",
        text: `${total.unplaced} of its findings quote no line of their document word for word, so they can't be counted.`,
      },
    };
  }
  const numbers = recorded(lens, plantedHash(read.lists), env);
  const isTrapOwn = read.lists.some((l) =>
    l.faults.some((f) => f.trap && f.lens === lens)
  );
  const failure =
    typeof numbers === "string"
      ? { reason: "numbers" as const, text: numbers }
      : passRule(total, numbers, isTrapOwn);
  return { documents, total, failure };
};

// Check 4 of the proposal gate for a lens, as far as increment 7 goes (design 6, row 7): while one
// fault list of the roster waits for a person, nothing on the planted documents counts; once all are
// approved, the runs of the lens with its proposed lessons still wait for increment 8 (`ad.ts panel
// baseline` records version 0 only). Either way no lens proposal passes, and check 4 runs no lens.
// `dir` is for tests: the gate reads the shipped documents.
export const lensBaselineProblem = (
  lens: string,
  dir: string = PLANTED_DIR
): string => {
  const roster = rosterOf(lens);
  if (!roster) {
    return `${named(lens)} is not a lens of the spec or business roster`;
  }
  const read = readRoster(roster, dir);
  if ("problems" in read) {
    return `the planted documents of the ${roster} roster can't be read: ${read.problems.join(" ")}`;
  }
  const waiting = read.lists.filter((list) => !isApproved(list)).length;
  if (waiting > 0) {
    return `the fault lists of the ${roster} roster are not all approved by a person, so no planted fault counts yet: ${waiting} of ${read.lists.length} wait for approval`;
  }
  return `the runs of a lens with proposed lessons on the planted documents of the ${roster} roster come in increment 8, so no lens proposal passes check 4`;
};
