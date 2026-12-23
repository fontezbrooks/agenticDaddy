// The skill loop of RSI increment 5 (design 4 stage 8, decision 1 = C, 3.5, 3.7). A learning run hands
// it the text Node built from checked fields (hooks/lib/learned-draft.ts) for one learned-* folder in
// the personal skills folder: a new version of a skill that exists, or a draft from a trigger of
// stages 5 to 7. It writes one proposal whose evidence is the ledger lines of that session, newer
// than the target's version, and runs the gate on it. The target is not touched: only
// `ad.ts proposal keep`, after the person typed /ad:proposal keep <id>, writes it.
// A proposal that fails the gate is closed with no rewrite: the run that drafted it has spent its
// paid tries (learn-worker.ts), and a rewrite would be one more paid call.
import { factsLedger } from "./proposal-gate.ts";
import type { Place } from "./proposal-target.ts";
import { gateProposal, proposeDraft } from "./proposal-write.ts";

// the most evidence lines `ad.ts proposal new` takes
const MAX_EVIDENCE = 200;

export interface SkillChange {
  readonly target: string;
  readonly after: string;
  // the skill's text the draft was made from, null for a new skill
  readonly before: string | null;
  readonly session: string;
  // the git root of the session: its project names the ledger lines
  readonly worktree: string;
}

export interface Proposed {
  readonly id: string;
  readonly isPassed: boolean;
  readonly message: string;
}

// Writes and gates one skill proposal. What the gate said, or why nothing was written.
export const proposeSkill = async (
  change: SkillChange
): Promise<Proposed | string> => {
  const place: Place = {
    unit: "skill",
    target: change.target,
    worktree: change.worktree,
  };
  // the project's lines of the last 30 days, newer than the target's version: of this session only
  const evidence = factsLedger(place, process.env)
    .filter(({ line }) => line.session === change.session)
    .slice(-MAX_EVIDENCE)
    .map(({ text }) => text);
  if (evidence.length === 0) {
    return "No ledger line of this session is newer than the skill's version: no evidence. Nothing was written.";
  }
  const p = await proposeDraft(
    { ...place, after: change.after, source: change.before, evidence },
    undefined,
    change.session
  );
  if (typeof p === "string") {
    return p;
  }
  const gated = await gateProposal(p.id, true);
  return { id: p.id, ...gated };
};
