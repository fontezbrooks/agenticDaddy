import { ROSTERS } from "../../bin/commands/planted.ts";
// The loop of one lens (RSI design 5.7), its counts and its trigger. Only the six lenses of the spec
// roster have one; the business roster keeps the record only (decision 10). A lens is due when 20 of
// its findings since its current version have a known outcome, from at least five runs on at least
// three documents, with no proposal for it in the last 30 days and no revert of it in the last 60.
// Counting calls no model and writes nothing.
import { allProposals, isOpen } from "../../bin/commands/proposal-file.ts";
import type { Proposal } from "../../bin/commands/proposal-file.ts";
import type { Env } from "./flags.ts";
import { lensFindings } from "./panel-outcome.ts";
import type { FindingSummary } from "./panel-outcome.ts";

// the name of the loop in the option loops, and in the learning log
export const LOOP = "lens";
export const SPEC_LENSES: readonly string[] = ROSTERS.spec;

// The rule of design 5.7 and the limits after a proposal and after a revert.
export const RULE = { findings: 20, runs: 5, documents: 3 } as const;
const DAY_MS = 86_400_000;
const MONTH_MS = 30 * DAY_MS;
const BLOCK_MS = 60 * DAY_MS;

export interface LensCounts {
  readonly findings: number;
  readonly runs: number;
  readonly documents: number;
}

export interface LensState {
  readonly lens: string;
  // when the current version was made: the last keep or revert of a lens proposal, 0 for none
  readonly since: number;
  readonly counts: LensCounts;
  readonly isDue: boolean;
  // why it is not due, or ""
  readonly why: string;
}

// A known outcome (design 5.2): the person picked it or picked other changes, or its line was
// applied or left. One only passed on, or still open, is not known yet.
export const isKnown = (s: FindingSummary): boolean =>
  s.pick === "picked" ||
  s.pick === "not-picked" ||
  s.line === "applied" ||
  s.line === "left";

export const lensProposals = (lens: string, env: Env): Proposal[] =>
  allProposals(env).filter((p) => p.unit === "lens" && p.target === lens);

export const timeOf = (text: string): number => {
  const time = Date.parse(text);
  return Number.isNaN(time) ? 0 : time;
};

// When the lessons of the lens last changed through a proposal: a keep or a revert.
export const versionSince = (proposals: readonly Proposal[]): number =>
  Math.max(
    0,
    ...proposals.flatMap((p) => [timeOf(p.kept), timeOf(p.reverted)])
  );

export const countsOf = (found: readonly FindingSummary[]): LensCounts => ({
  findings: found.length,
  runs: new Set(found.map((s) => s.finding.run)).size,
  documents: new Set(found.map((s) => s.finding.document)).size,
});

// The findings of the lens with a known outcome, made after `since`, oldest first.
export const knownSince = (
  lens: string,
  since: number,
  env: Env,
  now: number
): FindingSummary[] =>
  lensFindings(lens, env, now).filter(
    (s) => isKnown(s) && timeOf(s.finding.at) > since
  );

const ruleProblem = (c: LensCounts): string =>
  c.findings >= RULE.findings &&
  c.runs >= RULE.runs &&
  c.documents >= RULE.documents
    ? ""
    : `it needs ${RULE.findings} findings with a known outcome from ${RULE.runs} runs on ${RULE.documents} documents since its version`;

// Why no proposal may be written for the lens now, by its own proposals, or "".
const limitProblem = (proposals: readonly Proposal[], now: number): string => {
  if (proposals.some(isOpen)) {
    return "a proposal for it waits for the person";
  }
  if (proposals.some((p) => now - timeOf(p.created) < MONTH_MS)) {
    return "it had a proposal in the last 30 days";
  }
  return proposals.some(
    (p) => p.status === "reverted" && now - timeOf(p.reverted) < BLOCK_MS
  )
    ? "it was reverted in the last 60 days"
    : "";
};

export const lensState = (
  lens: string,
  env: Env = process.env,
  now = Date.now()
): LensState => {
  const proposals = lensProposals(lens, env);
  const since = versionSince(proposals);
  const counts = countsOf(knownSince(lens, since, env, now));
  const why = ruleProblem(counts) || limitProblem(proposals, now);
  return { lens, since, counts, isDue: why === "", why };
};

// The key of a due lens in the observe log: one line a lens, version and month.
export const dueKey = (state: LensState, now = Date.now()): string =>
  `lens:${state.lens}:${state.since}:${new Date(now).toISOString().slice(0, 7)}`;
