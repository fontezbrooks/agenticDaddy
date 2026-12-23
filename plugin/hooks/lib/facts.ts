// The check facts of a project (RSI design 4, stage 4, "Layer"): one memory, ad/facts/checks. Its
// first line is its version, and each line after it names one check in backticks: the command
// after the masker, how often it passed, and the dates of its first and last run. At most ten.
//   version: 2
//   - `npm test` passed 4 times, first run 2026-12-01, last run 2026-12-20
// A script writes it as a proposal, and only a kept proposal changes it (design 3.6, 3.7).
import type { LedgerLine } from "./ledger.ts";
import { checkName } from "./triggers.ts";

export const FACTS_TARGET = "ad/facts/checks";
export const MAX_FACTS = 10;

const VERSION = /^version: (?<n>[1-9]\d{0,5})$/u;
const BACKTICKS = /`(?<command>[^`\n]+)`/u;
const DATE_LENGTH = 10;

export interface Facts {
  readonly version: number;
  // the lines that name a check, in their order
  readonly checks: readonly string[];
}

const linesOf = (text: string | null): string[] =>
  (text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

// Is the line the version line of the memory.
export const isVersionLine = (line: string): boolean =>
  VERSION.test(line.trim());

// The check a line names in backticks, or null.
export const commandOf = (line: string): string | null =>
  line.match(BACKTICKS)?.groups?.command?.trim() || null;

// The memory read back: its version (0 with no version line) and its lines that name a check.
export const readFacts = (text: string | null): Facts => {
  const lines = linesOf(text);
  return {
    version: Number(lines[0]?.match(VERSION)?.groups?.n ?? 0),
    checks: lines.filter((line) => commandOf(line) !== null),
  };
};

// The checks a facts text names, as the ledger spells them.
export const checkNames = (text: string | null): Set<string> =>
  new Set(
    readFacts(text).checks.flatMap((line) => {
      const command = commandOf(line);
      return command ? [checkName(command)] : [];
    })
  );

// The memory as text: the version line, then one line for each check.
export const factsText = (version: number, checks: readonly string[]): string =>
  `${[`version: ${version}`, ...checks].join("\n")}\n`;

const dayOf = (l: LedgerLine): string => l.at.slice(0, DATE_LENGTH);

// The line of one check, from its runs in the order the ledger holds them. There is at least one.
export const factLine = (
  command: string,
  runs: readonly [LedgerLine, ...LedgerLine[]]
): string => {
  const passes = runs.filter((l) => l.exit === 0).length;
  const last = runs.at(-1) ?? runs[0];
  return `- \`${command}\` passed ${passes} ${passes === 1 ? "time" : "times"}, first run ${dayOf(runs[0])}, last run ${dayOf(last)}`;
};
