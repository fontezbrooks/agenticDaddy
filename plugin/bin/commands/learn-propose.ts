// `ad.ts learn save` behind both switches of the skill loop (RSI increment 5, decision 1 = C):
// /ad:learn, which Claude may start by itself, writes through that command. A new version of a
// learned skill, and an addition to one, wait as a proposal here, as they do for a learning run
// (hooks/learn-worker.ts). A new skill, a refusal and a save to the repo's folder, which only a
// person types, go on to the save as before.
import { mayWrite, profile } from "../../hooks/lib/flags.ts";
import { draftAddition, draftLearned } from "../../hooks/lib/learned-draft.ts";
import type { Draft } from "../../hooks/lib/learned-draft.ts";
import type { SaveContext } from "../../hooks/lib/learned.ts";
import { refuse, EXIT } from "./context.ts";
import { proposeSkill } from "./proposal-skill.ts";

interface Where {
  readonly session: string;
  readonly worktree: string;
  readonly isToProject: boolean;
  readonly options: SaveContext;
}

// What a save would write in the personal folder, when it replaces or adds to a learned skill.
const replacement = (
  fields: Readonly<Record<string, unknown>>,
  options: SaveContext
): Draft | undefined => {
  const into = fields.absorb_into;
  const d = into
    ? draftAddition(typeof into === "string" ? into : "", fields, options)
    : draftLearned(fields, options);
  return "text" in d && !d.isNew ? d : undefined;
};

// The exit code when the change became a proposal, or undefined when the save goes on as before.
export const proposeInstead = async (
  fields: Readonly<Record<string, unknown>>,
  { session, worktree, isToProject, options }: Where
): Promise<number | undefined> => {
  if (isToProject || !mayWrite("skill", profile(process.env), process.env)) {
    return undefined;
  }
  const d = replacement(fields, options);
  if (d === undefined) {
    return undefined;
  }
  const r = await proposeSkill({
    target: d.name,
    after: d.text,
    before: d.before,
    session,
    worktree,
  });
  if (typeof r === "string") {
    return refuse(`Not saved: ${r}`);
  }
  if (!r.isPassed) {
    return refuse(`Not saved: proposal ${r.id} for ${d.name}. ${r.message}`);
  }
  console.log(
    [
      `Proposal ${r.id} waits: skill ${d.name}. The skill is as it was until the person keeps it.`,
      `  See it: /ad:proposal show ${r.id}   Keep it: /ad:proposal keep ${r.id}   Reject it: /ad:proposal reject ${r.id}`,
    ].join("\n")
  );
  return EXIT.ok;
};
