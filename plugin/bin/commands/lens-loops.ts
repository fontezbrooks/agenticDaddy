// ad.ts panel loops (RSI design 5.7): where the loop of each spec lens stands, from its findings file
// and its proposals: its version, the findings with a known outcome since that version with their
// runs and documents, and whether a proposal is due. It reads only, and calls no model.
// ad.ts panel lessons (design 3.11): the kept lessons of the spec lenses, for the second fixed command
// of /ad:panel. It always exits 0: a non-zero exit would replace the text of the skill with an error.
import { readFileSync } from "node:fs";
import path from "node:path";

import { mayWrite, profile } from "../../hooks/lib/flags.ts";
import type { Env } from "../../hooks/lib/flags.ts";
import { LOOP, SPEC_LENSES, lensState } from "../../hooks/lib/lens-loop.ts";
import type { LensState } from "../../hooks/lib/lens-loop.ts";
import { root } from "../../hooks/lib/state.ts";
import { EXIT } from "./context.ts";
import { lensVersion } from "./lens-gate.ts";
import { parseLessons } from "./lens-lessons.ts";

export const LOOPS_USAGE = "Usage: ad.ts panel loops";
export const LESSONS_USAGE = "Usage: ad.ts panel lessons";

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

const readLessons = (lens: string, env: Env): string | null => {
  try {
    return readFileSync(
      path.join(root(env), "panel", lens, "lessons.md"),
      "utf-8"
    );
  } catch {
    return null;
  }
};

// The lines of one lens: its kept lessons, why its file counts for nothing, or none.
const keptOf = (lens: string, env: Env): string[] => {
  const text = readLessons(lens, env);
  if (text === null) {
    return [];
  }
  const parsed = parseLessons(text);
  if (typeof parsed === "string") {
    return [
      `- ${lens}: its lessons.md is not a lessons file (${parsed}), so it is its roster row alone.`,
    ];
  }
  return parsed.lessons.length === 0
    ? []
    : [
        `- ${lens}, version ${parsed.version}:`,
        ...parsed.lessons.map((lesson) => `  - ${lesson}`),
      ];
};

export const lessonsText = (env: Env = process.env): string => {
  const lines = SPEC_LENSES.flatMap((lens) => keptOf(lens, env));
  return lines.length === 0
    ? "No lens has kept lessons: each lens is its roster row alone."
    : [
        "Kept lessons of the spec lenses, each kept by the person with /ad:proposal keep. A lesson sharpens its lens inside the lens's question and never widens it. A lens not named here is its roster row alone:",
        ...lines,
      ].join("\n");
};

// Always 0, also on a fault of its own: the skill goes on with its lenses' roster rows.
export const lessons = (args: readonly string[]): number => {
  if (args.length > 0) {
    console.log(LESSONS_USAGE);
    return EXIT.ok;
  }
  try {
    console.log(lessonsText());
  } catch {
    console.log(
      "The kept lessons can't be read now: each lens is its roster row alone."
    );
  }
  return EXIT.ok;
};
