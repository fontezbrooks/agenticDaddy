// What the lens loop does for one lens of the spec roster (RSI design 5.7), for the worker that the
// rule triggers starts (hooks/lens-worker.ts). Only behind both switches of design 3.8: the caller
// checks them before it calls. In order:
//   1 probation: a kept proposal whose next 20 known findings went the wrong way is reverted; its
//     text before goes back into lessons.md, every byte, unless the person changed it since
//   2 trigger: a due lens gets one drafted proposal, gated at once, closed with no rewrite on a fail
// It writes no code and no shipped text, commits nothing, and keeps nothing: a kept lesson waits for
// the person's typed /ad:proposal keep. Each step leaves one line in the observe log.
import type { Env } from "../../hooks/lib/flags.ts";
import { writeSignal } from "../../hooks/lib/ledger.ts";
import { lensState, probation } from "../../hooks/lib/lens-loop.ts";
import { observe } from "../../hooks/lib/state.ts";
import { draftProposal } from "./lens-draft.ts";
import type { Proposal } from "./proposal-file.ts";
import { gateProposal, revertKept } from "./proposal-write.ts";

export const RULE = "lens-loop";

export interface ActContext {
  readonly env: Env;
  readonly session: unknown;
  readonly worktree: string;
  readonly now?: number;
}

// What was done, as the observe log keeps it.
export type Acted = Readonly<Record<string, unknown>> & {
  readonly did: string;
};

const noted = (lens: string, acted: Acted, env: Env): Acted => {
  observe({ rule: RULE, unit: `lens:${lens}`, ...acted }, env);
  return acted;
};

const revertLens = async (
  lens: string,
  found: { readonly proposal: Proposal; readonly why: string },
  ctx: ActContext
): Promise<Acted> => {
  const { proposal: p, why } = found;
  const done = await revertKept(p);
  if ("refused" in done) {
    return noted(
      lens,
      { did: "left", proposal: p.id, why, refused: done.refused },
      ctx.env
    );
  }
  writeSignal(
    ctx.session,
    ctx.worktree,
    { event: "proposal-reverted", unit: "lens", proposal: p.id },
    ctx.env
  );
  return noted(lens, { did: "revert", proposal: p.id, why }, ctx.env);
};

// One lens: its probation first, then its trigger.
export const actOnLens = async (
  lens: string,
  ctx: ActContext
): Promise<Acted> => {
  const now = ctx.now ?? Date.now();
  const found = probation(lens, ctx.env, now);
  if (found.kind === "revert") {
    const reverted = await revertLens(lens, found, ctx);
    // a revert refused because the lessons changed meanwhile leaves the lens to its trigger
    if (reverted.did === "revert") {
      return reverted;
    }
  }
  const state = lensState(lens, ctx.env, now);
  if (!state.isDue) {
    return { did: "nothing", why: state.why };
  }
  const drafted = await draftProposal(lens, { ...ctx, now });
  if ("refused" in drafted) {
    return noted(lens, { did: "refused", why: drafted.refused }, ctx.env);
  }
  const gate = await gateProposal(drafted.id, true);
  return noted(
    lens,
    {
      did: "propose",
      proposal: drafted.id,
      named: drafted.named,
      passed: gate.isPassed,
      gate: gate.message,
    },
    ctx.env
  );
};
