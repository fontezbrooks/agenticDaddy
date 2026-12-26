// How a proposal is written and gated (RSI design 3.4, 3.5), for `ad.ts proposal new` and `gate`
// and for a loop that a script runs, such as the check facts (proposal-facts.ts). Each returns
// what happened, or the refusal as one text; the caller prints it. Nothing here checks the two
// switches of design 3.8: the caller does, before it calls.
import { writeSignal } from "../../hooks/lib/ledger.ts";
import {
  MAX_OPEN,
  MAX_TRIES,
  allProposals,
  createProposal,
  digest,
  isOpen,
  readProposal,
  withNewLock,
  writeProposal,
} from "./proposal-file.ts";
import type { Proposal, Unit } from "./proposal-file.ts";
import { CHECKS, runChecks } from "./proposal-gate.ts";
import {
  readTarget,
  sameTarget,
  targetProblem,
  writeTarget,
} from "./proposal-target.ts";

export interface Draft {
  readonly unit: Unit;
  readonly target: string;
  readonly after: string;
  readonly evidence: readonly string[];
  // the target's text that `after` was made from, when a script made it from the target
  readonly source?: string | null;
}

// A draft and the worktree it was written in: a fact belongs to that project.
export type Here = Draft & { readonly worktree: string };

// What stops a new proposal, or "": the limits of design 3.4.
const limitProblem = (d: Here, retry: Proposal | null): string => {
  const open = allProposals().filter((p) => isOpen(p) && p.id !== retry?.id);
  if (open.some((p) => sameTarget(d, p))) {
    return `A proposal for ${d.target} already waits. One open proposal for a target. Nothing was written.`;
  }
  return open.length >= MAX_OPEN
    ? "Five proposals wait for the person, the most that may wait. No more until one is kept, rejected or lapses. Nothing was written."
    : "";
};

// The proposal named by --retry: a failed one that has its one rewrite left.
const retryOf = (id: string | undefined, d: Here): Proposal | string | null => {
  if (id === undefined) {
    return null;
  }
  const p = readProposal(id);
  if (!p || !sameTarget(d, p)) {
    return `No proposal ${id} for ${d.target} to try again. Nothing was written.`;
  }
  return p.status === "failed" && p.tries < MAX_TRIES
    ? p
    : `Proposal ${id} is ${p.status} after ${p.tries} tries: only a failed proposal gets its one rewrite. Nothing was written.`;
};

// What a new proposal reads and writes under the lock: the retry, the limits, the target, the file.
const writeNew = async (
  here: Here,
  retryId: string | undefined
): Promise<Proposal | string> => {
  const retry = retryOf(retryId, here);
  if (typeof retry === "string") {
    return retry;
  }
  const limit = limitProblem(here, retry);
  if (limit) {
    return limit;
  }
  const worktree = retry?.worktree ?? here.worktree;
  const before = await readTarget({ ...here, worktree });
  if (here.source !== undefined && before !== here.source) {
    return "The target changed since the draft was made: kept, the proposal would take that change away. Nothing was written.";
  }
  if (before === here.after) {
    return "The text after equals the target now: the proposal changes nothing. Nothing was written.";
  }
  const next: Proposal = {
    // a first try gets its id from createProposal, which takes the first one no file holds
    id: retry?.id ?? "",
    unit: here.unit,
    target: here.target,
    status: "proposed",
    tries: (retry?.tries ?? 0) + 1,
    created: retry?.created ?? new Date().toISOString(),
    worktree,
    gate: "none",
    approved: "",
    kept: "",
    reverted: "",
    version: 0,
    before,
    after: here.after,
    evidence: here.evidence.map((line) => line.trim()),
  };
  if (!retry) {
    return createProposal(next);
  }
  writeProposal(next);
  return next;
};

// Writes one proposal: a new one, or the one rewrite of `retryId`. The proposal written, or why not.
// A new one is a ledger line of `session`, for the count of proposals (design 6, row 5).
export const proposeDraft = async (
  here: Here,
  retryId?: string,
  session?: unknown
): Promise<Proposal | string> => {
  const named = targetProblem(here);
  if (named) {
    return `Not a target: ${named}. Nothing was written.`;
  }
  const done = await withNewLock(() => writeNew(here, retryId));
  if (done === null) {
    return "Another proposal new held the lock for 5 seconds. Nothing was written. Run it again.";
  }
  if (typeof done !== "string" && retryId === undefined) {
    writeSignal(session, done.worktree, {
      event: "proposal-written",
      unit: done.unit,
      proposal: done.id,
    });
  }
  return done;
};

export interface GateResult {
  readonly isPassed: boolean;
  readonly message: string;
}

// Runs the five checks on proposal `id` and writes what they found into it. With `isLastTry`, a fail
// closes it with no rewrite: a proposal a script or a learning run wrote gets none.
export const gateProposal = async (
  id: string,
  isLastTry = false
): Promise<GateResult> => {
  const p = readProposal(id);
  if (!p) {
    return { isPassed: false, message: `No proposal ${id}.` };
  }
  if (p.status !== "proposed" && p.status !== "passed") {
    return {
      isPassed: false,
      message: `Proposal ${id} is ${p.status}: the gate runs on a proposed or passed one.`,
    };
  }
  const failed = await runChecks(p);
  if (failed) {
    const tries = isLastTry ? MAX_TRIES : p.tries;
    writeProposal({
      ...p,
      status: "failed",
      tries,
      gate: `${failed.check}: ${failed.reason}`,
    });
    const left =
      tries < MAX_TRIES
        ? "One rewrite is left: ad.ts proposal new --retry."
        : "No try is left: it is closed.";
    return {
      isPassed: false,
      message: `Gate failed at check ${CHECKS.indexOf(failed.check) + 1}, ${failed.check}: ${failed.reason}. ${left}`,
    };
  }
  writeProposal({ ...p, status: "passed", gate: `pass ${digest(p)}` });
  return {
    isPassed: true,
    message: `Gate passed: ${id}. It waits for the person, who types /ad:proposal keep ${id} or /ad:proposal reject ${id}.`,
  };
};

// Kept, or on its way out of the target: a revert that stopped may leave either.
export const isInTarget = (p: Proposal): boolean =>
  p.status === "kept" || p.status === "reverting";

export type Reverted =
  | { readonly reverted: Proposal }
  | { readonly refused: string };

// Writes the text before a kept proposal back into its target, every byte, and marks it reverted:
// for `ad.ts proposal revert` and for a loop's probation (lens-worker.ts). A target that no longer
// holds what the proposal wrote is left as it is: a newer change, or the person's own, lies on top.
export const revertKept = async (p: Proposal): Promise<Reverted> => {
  // A revert stopped after `reverting`: its target may hold before already, and is not written twice.
  const now = await readTarget(p);
  const isRestored = p.status === "reverting" && now === p.before;
  if (!isRestored && now !== p.after) {
    const newer = allProposals().find(
      (o) => sameTarget(o, p) && isInTarget(o) && o.kept > p.kept
    );
    return {
      refused: `${p.target} no longer holds what ${p.id} wrote: a newer change lies on top.${newer ? ` Revert ${newer.id} first.` : ""} Nothing changed.`,
    };
  }
  // Saved before the target changes, with the time versionTime() counts from while it waits.
  const reverting: Proposal =
    p.status === "reverting"
      ? p
      : { ...p, status: "reverting", reverted: new Date().toISOString() };
  writeProposal(reverting);
  if (!isRestored) {
    await writeTarget(p, p.before);
  }
  const reverted: Proposal = {
    ...reverting,
    status: "reverted",
    reverted: new Date().toISOString(),
  };
  writeProposal(reverted);
  return { reverted };
};
