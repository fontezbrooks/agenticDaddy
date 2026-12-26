// ad.ts panel loops (RSI design 5.7): where the loop of each spec lens stands, from its findings file
// and its proposals: its version, the findings with a known outcome since that version with their
// runs and documents, and whether a proposal is due. It reads only, and calls no model.
import { mayWrite, profile } from "../../hooks/lib/flags.ts";
import type { Env } from "../../hooks/lib/flags.ts";
import { LOOP, SPEC_LENSES, lensState } from "../../hooks/lib/lens-loop.ts";
import type { LensState } from "../../hooks/lib/lens-loop.ts";
import { EXIT } from "./context.ts";
import { lensVersion } from "./lens-gate.ts";

export const LOOPS_USAGE = "Usage: ad.ts panel loops";

const plural = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? "" : "s"}`;

const switchText = (env: Env): string => {
  const now = profile(env);
  if (mayWrite(LOOP, now, env)) {
    return `Loop: on (profile ${now}, the option loops names ${LOOP}). A due lens drafts a proposal, a paid run.`;
  }
  const why =
    now === "observe"
      ? "the profile is observe"
      : `the option loops does not name ${LOOP}`;
  return `Loop: off (${why}). A due lens writes one line to the observe log, and nothing runs.`;
};

const lensLine = (state: LensState, env: Env): string => {
  const { findings, runs, documents } = state.counts;
  return `${state.lens}: version ${lensVersion(state.lens, env)}, ${plural(findings, "finding")} with a known outcome from ${plural(runs, "run")} on ${plural(documents, "document")}. ${state.isDue ? "Due." : `Not due: ${state.why}.`}`;
};

export const loopsText = (env: Env = process.env, now = Date.now()): string =>
  [
    `Lens loops of the spec roster (RSI design 5.7). ${switchText(env)}`,
    ...SPEC_LENSES.map((lens) => lensLine(lensState(lens, env, now), env)),
    "The business roster keeps the record only (decision 10).",
  ].join("\n");

export const loops = (args: readonly string[]): number => {
  if (args.length > 0) {
    console.error(LOOPS_USAGE);
    return EXIT.usage;
  }
  console.log(loopsText());
  return EXIT.ok;
};
