// Check 4 of the proposal gate for a lens (RSI design 5.7, Gate). In order, and the first that fails
// ends it:
//   1 the lens has a loop (spec roster, decision 10) and both switches of design 3.8 let it write
//   2 the distance check of 5.5: no new lesson shares more than 0.3 of its words with the charter
//     and the lessons of another lens of its roster
//   3 every fault list of the roster is approved by a person (decision 8)
//   4 the numbers of the baseline (version 0, `ad.ts panel baseline`) and of the current version are
//     on record; the current version's are worked out once, by three paid calls, and kept
//   5 the lens alone with the proposed lessons, once on each planted document, counted as the lens
//     gate counts, and the pass rule of 5.7 against the baseline and the current version
// Each paid run holds and ends its line in learn.log (lens-cost.ts). Numbers are kept in
// numbers.json beside version 0, which is never written here, with a hash of the lessons they
// belong to: numbers of other lessons under the same version number never count.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { mayWrite, profile } from "../../hooks/lib/flags.ts";
import type { Env } from "../../hooks/lib/flags.ts";
import {
  releaseLock,
  renewLock,
  takeLock,
} from "../../hooks/lib/learn-state.ts";
import { wordShare } from "../../hooks/lib/learned-checks.ts";
import { LOOP, SPEC_LENSES } from "../../hooks/lib/lens-loop.ts";
import { isRecord } from "../../hooks/lib/read.ts";
import type { UnknownRecord } from "../../hooks/lib/read.ts";
import { currentSessionId, root, writeAtomic } from "../../hooks/lib/state.ts";
import { endLensRun, holdLensRun } from "./lens-cost.ts";
import type { Part } from "./lens-cost.ts";
import {
  countDocument,
  numbersOf,
  passRule,
  plantedProblem,
  sumCounts,
} from "./lens-gate.ts";
import type { Counts, Numbers } from "./lens-gate.ts";
import { parseLessons } from "./lens-lessons.ts";
import type { Lessons } from "./lens-lessons.ts";
import { askLens, charterOf } from "./lens-run.ts";
import { PLANTED_DIR, plantedHash, readRoster } from "./planted.ts";
import type { PlantedList } from "./planted.ts";
import type { Proposal } from "./proposal-file.ts";

// design 5.5: above this share of its words, a lesson says what another lens says
const DISTANCE = 0.3;
const PERCENT = 100;
const HASH_LENGTH = 12;

export interface Tried {
  // "" for a pass
  readonly problem: string;
  readonly documents: Readonly<Record<string, Counts>>;
  readonly total: Counts | null;
}

interface Planted {
  readonly lists: readonly PlantedList[];
  readonly hash: string;
  // the lens's lock, renewed before each paid call: six calls can outlast its stale age
  readonly lock: string;
}

// One version of the lessons: as parsed, and the text its numbers are kept under.
interface Version {
  readonly lessons: Lessons;
  readonly text: string | null;
}

type Ran =
  | {
      readonly documents: Readonly<Record<string, Counts>>;
      readonly total: Counts;
    }
  | { readonly problem: string };

const failed = (problem: string): Tried => ({
  problem,
  documents: {},
  total: null,
});

const hashOf = (text: string | null): string =>
  createHash("sha256")
    .update(text ?? "")
    .digest("hex")
    .slice(0, HASH_LENGTH);

const lensFile = (lens: string, name: string, env: Env): string =>
  path.join(root(env), "panel", lens, name);

const readText = (file: string): string | null => {
  try {
    return readFileSync(file, "utf-8");
  } catch {
    return null;
  }
};

// Another lens of the roster as one text: its charter's question and what it looks for, and its
// kept lessons.
const lensText = (lens: string, env: Env): string => {
  const charter = charterOf(lens);
  const lessons = parseLessons(readText(lensFile(lens, "lessons.md", env)));
  const kept = typeof lessons === "string" ? [] : lessons.lessons;
  return [charter?.question ?? "", charter?.lookFor ?? "", ...kept].join(" ");
};

// Design 5.5, step 3: each lesson the proposal adds, against every other lens of the roster.
const distanceProblem = (
  lens: string,
  after: Lessons,
  before: Lessons,
  env: Env
): string => {
  const added = after.lessons.filter((l) => !before.lessons.includes(l));
  const others = SPEC_LENSES.filter((other) => other !== lens).map(
    (other): [string, string] => [other, lensText(other, env)]
  );
  for (const lesson of added) {
    for (const [other, text] of others) {
      const share = wordShare(lesson, text);
      if (share > DISTANCE) {
        return `distance: a new lesson shares ${Math.round(share * PERCENT)}% of its words with ${other}: over ${DISTANCE * PERCENT}% (design 5.5)`;
      }
    }
  }
  return "";
};

// The lens alone with `lessons` on each planted document: one held run of one call per document.
const runLessons = (
  lens: string,
  planted: Planted,
  lessons: readonly string[],
  part: Part,
  env: Env
): Ran => {
  const charter = charterOf(lens);
  if (!charter) {
    return { problem: `the charter row of ${lens} is not in rosters.md` };
  }
  const held = holdLensRun(lens, part, currentSessionId(env), env);
  if (typeof held === "string") {
    return { problem: `no lens run may start: ${held}` };
  }
  const documents: Record<string, Counts> = {};
  let cost = 0;
  for (const list of planted.lists) {
    renewLock(planted.lock);
    const called = askLens(charter, list, env, lessons);
    cost += called.cost;
    if ("failed" in called) {
      endLensRun(held, { result: "failed", cost, detail: called.failed }, env);
      return {
        problem: `a lens run failed on ${list.document}: ${called.failed}`,
      };
    }
    // every list was checked as approved before anything ran
    const counted = countDocument(list, lens, called.findings);
    documents[list.document] =
      "counts" in counted ? counted.counts : sumCounts([]);
  }
  endLensRun(held, { result: "counted", cost }, env);
  return { documents, total: sumCounts(Object.values(documents)) };
};

// The versions on record for this planted set, or why there is no baseline to compare against.
const readVersions = (
  lens: string,
  hash: string,
  env: Env
): UnknownRecord | string => {
  let value: unknown;
  try {
    value = JSON.parse(readText(lensFile(lens, "numbers.json", env)) ?? "");
  } catch {
    value = undefined;
  }
  const versions = isRecord(value) ? value.versions : undefined;
  return isRecord(value) &&
    value.planted === hash &&
    isRecord(versions) &&
    numbersOf(versions["0"])
    ? versions
    : `numbers: the numbers of the baseline of ${lens} on these planted documents are not on record: ad.ts panel baseline ${lens} records them`;
};

const numbersFrom = ({ own, clean, others, trap }: Counts): Numbers => ({
  own,
  clean,
  others,
  trap,
});

// Keeps the numbers of one version of the lessons beside the others. Never version 0.
const keepNumbers = (
  lens: string,
  planted: Planted,
  version: Version,
  total: Counts,
  env: Env
): void => {
  const versions = readVersions(lens, planted.hash, env);
  if (typeof versions === "string" || version.lessons.version === 0) {
    return;
  }
  const kept = { ...numbersFrom(total), lessons: hashOf(version.text) };
  writeAtomic(
    lensFile(lens, "numbers.json", env),
    `${JSON.stringify({ planted: planted.hash, versions: { ...versions, [String(version.lessons.version)]: kept } }, null, 2)}\n`
  );
};

// The numbers of the current version: on record for its very lessons, or worked out now and kept.
const currentNumbers = (
  lens: string,
  planted: Planted,
  current: Version,
  versions: UnknownRecord,
  env: Env
): Numbers | string => {
  const { version } = current.lessons;
  const kept = versions[String(version)];
  const numbers = numbersOf(kept);
  const isBaseline = version === 0 && current.lessons.lessons.length === 0;
  const isOwn =
    isBaseline || (isRecord(kept) && kept.lessons === hashOf(current.text));
  if (numbers && isOwn) {
    return numbers;
  }
  const ran = runLessons(
    lens,
    planted,
    current.lessons.lessons,
    "numbers",
    env
  );
  if ("problem" in ran) {
    return `numbers: ${ran.problem}`;
  }
  if (ran.total.unplaced > 0) {
    return `numbers: the current version quoted ${ran.total.unplaced} lines that are not in their document, so its numbers can't be counted`;
  }
  keepNumbers(lens, planted, current, ran.total, env);
  return numbersFrom(ran.total);
};

const isTrapOwn = (lens: string, planted: Planted): boolean =>
  planted.lists.some((l) => l.faults.some((f) => f.trap && f.lens === lens));

// Steps 4 and 5, under the lens's lock: the numbers, the try, and the pass rule.
const tryOnPlanted = (
  lens: string,
  planted: Planted,
  after: Version,
  current: Version,
  env: Env
): Tried => {
  const versions = readVersions(lens, planted.hash, env);
  if (typeof versions === "string") {
    return failed(versions);
  }
  const baseline = numbersOf(versions["0"]);
  const now = currentNumbers(lens, planted, current, versions, env);
  if (!baseline || typeof now === "string") {
    return failed(typeof now === "string" ? now : "numbers: no baseline");
  }
  const ran = runLessons(lens, planted, after.lessons.lessons, "gate", env);
  if ("problem" in ran) {
    return failed(ran.problem);
  }
  const { documents, total } = ran;
  if (total.unplaced > 0) {
    return {
      problem: `unplaced: ${total.unplaced} of its findings quote no line of their document word for word, so they can't be counted`,
      documents,
      total,
    };
  }
  keepNumbers(lens, planted, after, total, env);
  const failure = passRule(
    total,
    { baseline, current: now },
    isTrapOwn(lens, planted)
  );
  return {
    problem: failure ? `${failure.reason}: ${failure.text}` : "",
    documents,
    total,
  };
};

// Steps 1 to 3: what stops the try before anything is paid, or the two versions.
const readyToTry = (
  lens: string,
  afterText: string,
  beforeText: string | null,
  env: Env,
  dir: string
): { readonly after: Version; readonly current: Version } | string => {
  if (!SPEC_LENSES.includes(lens)) {
    return `${JSON.stringify(lens.slice(0, 40))} keeps the record only: only the lenses of the spec roster have a loop (decision 10)`;
  }
  if (!mayWrite(LOOP, profile(env), env)) {
    return "the lens loop is off: the profile is observe, or the option loops does not name lens. Check 4 runs the lens, a paid call, only when the loop may write";
  }
  const after = parseLessons(afterText);
  const current = parseLessons(beforeText);
  if (typeof after === "string") {
    return `the proposed lessons are not a lessons file: ${after}`;
  }
  if (typeof current === "string") {
    return `the current lessons are not a lessons file: ${current}`;
  }
  return (
    distanceProblem(lens, after, current, env) ||
    plantedProblem(lens, dir) || {
      after: { lessons: after, text: afterText },
      current: { lessons: current, text: beforeText },
    }
  );
};

// One try of check 4: the lessons `afterText` against the lens's lessons now, `beforeText`.
export const tryLessons = (
  lens: string,
  afterText: string,
  beforeText: string | null,
  env: Env = process.env,
  dir: string = PLANTED_DIR
): Tried => {
  const ready = readyToTry(lens, afterText, beforeText, env, dir);
  if (typeof ready === "string") {
    return failed(ready);
  }
  const read = readRoster("spec", dir);
  if ("problems" in read) {
    return failed(read.problems.join(" "));
  }
  const lock = lensFile(lens, "baseline.lock", env);
  const planted = { lists: read.lists, hash: plantedHash(read.lists), lock };
  if (!takeLock(lock)) {
    return failed(`another run is at work on the numbers of ${lens}`);
  }
  try {
    return tryOnPlanted(lens, planted, ready.after, ready.current, env);
  } finally {
    releaseLock(lock);
  }
};

// Why check 4 can't pass for the lens now, before anything is paid: its baseline numbers on the
// planted set are not on record. The draft asks this before its paid run.
export const numbersProblem = (
  lens: string,
  env: Env = process.env,
  dir: string = PLANTED_DIR
): string => {
  const read = readRoster("spec", dir);
  if ("problems" in read) {
    return read.problems.join(" ");
  }
  const versions = readVersions(lens, plantedHash(read.lists), env);
  return typeof versions === "string" ? versions : "";
};

// Check 4 of the proposal gate for a lens proposal: why it fails, or "".
export const lensCheckProblem = (p: Proposal, env: Env = process.env): string =>
  tryLessons(p.target, p.after, p.before, env).problem;
