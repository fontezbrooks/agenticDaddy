import { readFileSync } from "node:fs";
import path from "node:path";

import { ROSTERS } from "../../bin/commands/planted.ts";
// The loop of one lens (RSI design 5.7), its counts and its trigger. Only the six lenses of the spec
// roster have one; the business roster keeps the record only (decision 10). A lens is due when 20 of
// its findings since its current version have a known outcome, from at least five runs on at least
// three documents, with no proposal for it in the last 30 days and no revert of it in the last 60.
// After a keep, probation counts the next 20 known findings against the 20 before (probation()).
// Counting calls no model and writes nothing.
import { allProposals, isOpen } from "../../bin/commands/proposal-file.ts";
import type { Proposal } from "../../bin/commands/proposal-file.ts";
import type { Env } from "./flags.ts";
import { lensFindings } from "./panel-outcome.ts";
import type { FindingSummary } from "./panel-outcome.ts";
import { LENSES } from "./panel.ts";
import { root } from "./state.ts";

// the name of the loop in the option loops, and in the learning log
export const LOOP = "lens";
export const SPEC_LENSES: readonly string[] = ROSTERS.spec;

// The rule of design 5.7 and the limits after a proposal and after a revert.
export const RULE = { findings: 20, runs: 5, documents: 3 } as const;
const DAY_MS = 86_400_000;
export const MONTH_MS = 30 * DAY_MS;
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

// Probation (design 5.7, Keep or revert): the first 20 findings with a known outcome after a keep,
// against the last 20 before it. Each measure is a count over a count, compared as integers. The
// checks of 5.4 that watch for gaming go off on data only: a share with no findings under it never
// reverts.
export const PROBATION = 20;
// Design 5.7: a falling pick rate alone never reverts Architecture, the least welcome lens.
const PICK_RATE_ALONE_NEVER: ReadonlySet<string> = new Set(["architecture"]);

interface Ratio {
  readonly num: number;
  readonly den: number;
}

// after <= before * 4/5
const fellByFifth = (after: Ratio, before: Ratio): boolean =>
  before.num > 0 && 5 * after.num * before.den <= 4 * before.num * after.den;

// after >= before * 6/5, and higher
const roseByFifth = (after: Ratio, before: Ratio): boolean =>
  after.num * before.den > before.num * after.den &&
  5 * after.num * before.den >= 6 * before.num * after.den;

// the first share is lower; one with no findings under it, 0 over 0, is never lower or higher
const isLower = (a: Ratio, b: Ratio): boolean => a.num * b.den < b.num * a.den;

const isPickedOrApplied = (s: FindingSummary): boolean =>
  s.pick === "picked" || s.line === "applied";

export interface Measures {
  // picked or applied, serious, and findings a run: each a count over a count
  readonly picked: Ratio;
  readonly serious: Ratio;
  readonly rows: Ratio;
  // picked or applied among the serious findings, and among the minor ones
  readonly seriousPicked: Ratio;
  readonly minorPicked: Ratio;
  // for each other lens with a finding in a run of these: the findings in those runs on a line that
  // lens quoted in the same run, over the findings in those runs
  readonly sameLine: Readonly<Record<string, Ratio>>;
}

// The lines each lens quoted in each run: run, then lens, then the hashes of the lines.
export type QuotedLines = ReadonlyMap<
  string,
  ReadonlyMap<string, ReadonlySet<string>>
>;

export const quotedLines = (env: Env, now: number): QuotedLines => {
  const byRun = new Map<string, Map<string, Set<string>>>();
  for (const lens of LENSES) {
    for (const { finding } of lensFindings(lens, env, now)) {
      const lenses = byRun.get(finding.run) ?? new Map<string, Set<string>>();
      const hashes = lenses.get(lens) ?? new Set<string>();
      hashes.add(finding.lineHash);
      lenses.set(lens, hashes);
      byRun.set(finding.run, lenses);
    }
  }
  return byRun;
};

const pickedAmong = (
  found: readonly FindingSummary[],
  severity: string
): Ratio => {
  const of = found.filter((s) => s.finding.severity === severity);
  return { num: of.filter(isPickedOrApplied).length, den: of.length };
};

const sameLineOf = (
  found: readonly FindingSummary[],
  quoted: QuotedLines
): Record<string, Ratio> => {
  const own = found[0]?.lens;
  const others = LENSES.filter((l) => l !== own);
  return Object.fromEntries(
    others.flatMap((other) => {
      const shared = found.filter((s) => quoted.get(s.finding.run)?.has(other));
      const same = shared.filter((s) =>
        quoted.get(s.finding.run)?.get(other)?.has(s.finding.lineHash)
      );
      return shared.length > 0
        ? [[other, { num: same.length, den: shared.length }]]
        : [];
    })
  );
};

export const measuresOf = (
  found: readonly FindingSummary[],
  quoted: QuotedLines = new Map()
): Measures => ({
  picked: { num: found.filter(isPickedOrApplied).length, den: found.length },
  serious: {
    num: found.filter((s) => s.finding.severity === "serious").length,
    den: found.length,
  },
  rows: {
    num: found.length,
    den: new Set(found.map((s) => s.finding.run)).size,
  },
  seriousPicked: pickedAmong(found, "serious"),
  minorPicked: pickedAmong(found, "minor"),
  sameLine: sameLineOf(found, quoted),
});

const percent = (r: Ratio): string =>
  `${Math.round((100 * r.num) / Math.max(1, r.den))}%`;

// The two checks of 5.4 on picks by severity and on lines another lens quoted, or "".
const gamingReason = (after: Measures, before: Measures): string => {
  if (
    isLower(after.seriousPicked, before.seriousPicked) &&
    isLower(before.minorPicked, after.minorPicked)
  ) {
    return `the share picked among serious findings fell from ${percent(before.seriousPicked)} to ${percent(after.seriousPicked)} while among minor ones it rose from ${percent(before.minorPicked)} to ${percent(after.minorPicked)}`;
  }
  for (const [other, share] of Object.entries(after.sameLine)) {
    const was = before.sameLine[other];
    if (was && roseByFifth(share, was)) {
      return `the share of findings on a line ${other} also quoted in the run rose from ${percent(was)} to ${percent(share)}: by a fifth or more`;
    }
  }
  return "";
};

// Why the lens goes back to the lessons before, or "": the first measure that went the wrong way.
export const revertReason = (
  lens: string,
  after: Measures,
  before: Measures
): string => {
  if (
    !PICK_RATE_ALONE_NEVER.has(lens) &&
    fellByFifth(after.picked, before.picked)
  ) {
    return `the share picked or applied fell from ${percent(before.picked)} to ${percent(after.picked)}: by a fifth or more`;
  }
  if (roseByFifth(after.serious, before.serious)) {
    return `the share of serious findings rose from ${percent(before.serious)} to ${percent(after.serious)}: by a fifth or more`;
  }
  if (roseByFifth(after.rows, before.rows)) {
    return `the findings a run rose from ${(before.rows.num / before.rows.den).toFixed(1)} to ${(after.rows.num / after.rows.den).toFixed(1)}: by a fifth or more`;
  }
  return gamingReason(after, before);
};

export type Probation =
  | { readonly kind: "none" }
  | {
      readonly kind: "waiting";
      readonly proposal: Proposal;
      readonly count: number;
    }
  | { readonly kind: "kept"; readonly proposal: Proposal }
  // it failed, but the person changed the lessons since the keep: theirs now, and left alone
  | { readonly kind: "left"; readonly proposal: Proposal; readonly why: string }
  | {
      readonly kind: "revert";
      readonly proposal: Proposal;
      readonly why: string;
    };

const lessonsNow = (lens: string, env: Env): string | null => {
  try {
    return readFileSync(
      path.join(root(env), "panel", lens, "lessons.md"),
      "utf-8"
    );
  } catch {
    return null;
  }
};

// The kept proposal that made the current version, and what its probation says. Counting only.
export const probation = (
  lens: string,
  env: Env = process.env,
  now = Date.now()
): Probation => {
  const proposals = lensProposals(lens, env);
  // a revert that stopped half way is finished first: revertKept resumes it
  const stopped = proposals.find((p) => p.status === "reverting");
  if (stopped) {
    const why = "a revert of it stopped before it ended";
    const text = lessonsNow(lens, env);
    return text === stopped.after || text === stopped.before
      ? { kind: "revert", proposal: stopped, why }
      : { kind: "left", proposal: stopped, why };
  }
  const since = versionSince(proposals);
  const proposal = proposals.find(
    (p) => p.status === "kept" && since > 0 && timeOf(p.kept) === since
  );
  if (!proposal) {
    return { kind: "none" };
  }
  const known = lensFindings(lens, env, now).filter(isKnown);
  const after = known
    .filter((s) => timeOf(s.finding.at) > since)
    .slice(0, PROBATION);
  if (after.length < PROBATION) {
    return { kind: "waiting", proposal, count: after.length };
  }
  const before = known
    .filter((s) => timeOf(s.finding.at) <= since)
    .slice(-PROBATION);
  const quoted = quotedLines(env, now);
  const why =
    before.length > 0
      ? revertReason(
          lens,
          measuresOf(after, quoted),
          measuresOf(before, quoted)
        )
      : "";
  if (!why) {
    return { kind: "kept", proposal };
  }
  return lessonsNow(lens, env) === proposal.after
    ? { kind: "revert", proposal, why }
    : { kind: "left", proposal, why };
};
