// How a learning run saves what its second look let through (plugin spec 6.12, RSI increment 5,
// decision 1 = C). With the skill loop off, as before: a new skill, a better version of one, or an
// addition to one. Behind both switches a new version, an addition and every draft from a trigger
// wait as a proposal the person keeps by a typed command (bin/commands/proposal-skill.ts).
import { proposeSkill } from "../../bin/commands/proposal-skill.ts";
import { draftAddition, draftLearned } from "./learned-draft.ts";
import type { Draft } from "./learned-draft.ts";
import { saveLearned, addToLearned } from "./learned.ts";
import type { SaveContext, SaveResult } from "./learned.ts";
import { at } from "./read.ts";

// A skill the second look let through, and the learned skill it is added to, if any.
export interface Absorb {
  readonly into: string;
  readonly addition: unknown;
}

// What a save came to: a skill written, a proposal written, or nothing, and why.
export type Saved = (
  | SaveResult
  | { readonly result: "proposed"; readonly name: string }
) & { readonly detail: string };

// Both switches of design 3.8 for the skill loop, and the worktree a proposal is written in.
export interface Gate {
  readonly isOn: boolean;
  // a draft from a trigger waits, a new skill too
  readonly isTriggered: boolean;
  readonly worktree: string;
}

// Writes a new version, or any draft from a trigger, as a proposal that waits for the person
// (decision 1 = C). The skill on disk stays as it was. The log line names the proposal.
const propose = async (
  d: Draft,
  session: string,
  gate: Gate
): Promise<Saved> => {
  const r = await proposeSkill({
    target: d.name,
    after: d.text,
    before: d.before,
    session,
    worktree: gate.worktree,
  });
  if (typeof r === "string") {
    return { result: "refused", reason: r, detail: r };
  }
  return {
    result: "proposed",
    name: d.name,
    detail: r.isPassed
      ? `${r.id}: waits for the person`
      : `${r.id}: ${r.message}`,
  };
};

// An addition to a learned skill, or undefined when it can't be made and the pattern becomes a
// skill of its own. Behind both switches it is a new version, and waits.
const absorbInto = async (
  { into, addition }: Absorb,
  fields: object,
  context: SaveContext,
  gate: Gate
): Promise<Saved | undefined> => {
  const parts = { title: at(fields, "title"), addition };
  if (gate.isOn) {
    const d = draftAddition(into, parts, context);
    return "text" in d
      ? await propose(d, String(context.session), gate)
      : undefined;
  }
  const added = addToLearned(into, parts, context);
  if ("path" in added) {
    return { ...added, detail: "verdict absorb" };
  }
  return added.result === "busy"
    ? { ...added, detail: added.reason }
    : undefined;
};

// Saves what the second look let through. An addition that can't be made, because the skill is
// not ours to change or the text fails a check, becomes a skill of its own: dropping it would
// lose what the other skill lacks, and a person can switch a separate skill off. Behind both
// switches a new version of a skill waits as a proposal; a new skill saves at once, as before.
export const save = async (
  {
    fields,
    verdict,
    absorb,
  }: {
    readonly fields: object;
    readonly verdict: string;
    readonly absorb?: Absorb | null;
  },
  context: SaveContext,
  gate: Gate
): Promise<Saved> => {
  const absorbed = absorb
    ? await absorbInto(absorb, fields, context, gate)
    : undefined;
  if (absorbed) {
    return absorbed;
  }
  // Only what the second look judged is replaced: the skill in "updates", and none after an absorb.
  const isAbsorb = verdict === "absorb";
  const checked = { ...fields, updates: isAbsorb ? "" : at(fields, "updates") };
  const how = `verdict ${verdict}${isAbsorb ? ": saved as a skill of its own" : ""}`;
  if (gate.isOn) {
    const d = draftLearned(checked, { ...context, exact: true });
    if ("text" in d && (!d.isNew || gate.isTriggered)) {
      return propose(d, String(context.session), gate);
    }
  }
  const done = saveLearned(checked, { ...context, exact: true });
  if (!("path" in done)) {
    return { ...done, detail: done.reason };
  }
  return { ...done, detail: how };
};
