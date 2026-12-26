// ad.ts panel baseline (RSI design 5.7, step 4): the numbers a lens's later versions are compared
// against. The lens runs alone, once, on each planted document of its roster (lens-run.ts); what it
// found is counted as the lens gate counts it, and kept as version 0 in
// ~/.claude/agenticdaddy/panel/<lens>/numbers.json, tied to a hash of the planted set. Version 0 on
// record for the same planted set is never written over: only a change to the planted documents
// makes a new baseline. Nothing is run for a roster whose lists a person has not all approved.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import type { Env } from "../../hooks/lib/flags.ts";
import { releaseLock, takeLock } from "../../hooks/lib/learn-state.ts";
import { isRecord } from "../../hooks/lib/read.ts";
import type { UnknownRecord } from "../../hooks/lib/read.ts";
import { root, writeAtomic } from "../../hooks/lib/state.ts";
import { EXIT, UsageError } from "./context.ts";
import { countDocument, notApproved, sumCounts } from "./lens-gate.ts";
import type { Counts, Numbers } from "./lens-gate.ts";
import { PER_CALL_USD, askLens, charterOf } from "./lens-run.ts";
import type { Finding } from "./lens-run.ts";
import {
  PLANTED_DIR,
  ROSTERS,
  ROSTER_NAMES,
  isApproved,
  plantedHash,
  readRoster,
  rosterOf,
} from "./planted.ts";
import type { PlantedList, Roster } from "./planted.ts";

export const BASELINE_USAGE =
  "Usage: ad.ts panel baseline <lens> | --all [--planted <dir>] [--out <dir>] [--cap <usd>]";

// The most one call of the command spends (Fontez, card 6jG79g2cjwmQFf3j: about $1 for all 12).
const CAP_USD = 1.5;
const AMOUNT = /^\d+(?:\.\d+)?$/u;
// Amounts are compared in millionths of a dollar, so a sum of tenths is not a hair over the cap.
const MICRO = 1_000_000;

interface Options {
  readonly lenses: readonly string[];
  readonly dir: string;
  readonly out: string | undefined;
  readonly cap: number;
}

// The planted set of one roster: its lists, and the hash its numbers are tied to.
interface Planted {
  readonly lists: readonly PlantedList[];
  readonly hash: string;
}

// What one lens came to.
type LensResult =
  | {
      readonly counts: Counts;
      readonly outputs: Readonly<Record<string, readonly Finding[]>>;
      readonly cost: number;
    }
  | { readonly failed: string; readonly cost: number }
  | { readonly stopped: string; readonly cost: number };

const fits = (spent: number, more: number, cap: number): boolean =>
  Math.round((spent + more) * MICRO) <= Math.round(cap * MICRO);

const usd = (amount: number): string => `$${amount.toFixed(4)}`;

// --cap: a positive amount no higher than $1.50, else a wrong call.
const capOf = (value: string | undefined): number => {
  if (value === undefined) {
    return CAP_USD;
  }
  const cap = AMOUNT.test(value) ? Number(value) : 0;
  if (cap <= 0 || !fits(cap, 0, CAP_USD)) {
    throw new UsageError(BASELINE_USAGE);
  }
  return cap;
};

const optionsOf = (args: readonly string[]): Options => {
  let parsed: ReturnType<typeof parseBaselineArgs>;
  try {
    parsed = parseBaselineArgs(args);
  } catch {
    throw new UsageError(BASELINE_USAGE);
  }
  const { values, positionals } = parsed;
  const isAll = values.all === true;
  if (positionals.length !== (isAll ? 0 : 1)) {
    throw new UsageError(BASELINE_USAGE);
  }
  return {
    lenses: isAll
      ? ROSTER_NAMES.flatMap((roster) => ROSTERS[roster])
      : positionals,
    dir: values.planted ? path.resolve(values.planted) : PLANTED_DIR,
    out: values.out ? path.resolve(values.out) : undefined,
    cap: capOf(values.cap),
  };
};

const parseBaselineArgs = (args: readonly string[]) =>
  parseArgs({
    args: [...args],
    options: {
      all: { type: "boolean" },
      planted: { type: "string" },
      out: { type: "string" },
      cap: { type: "string" },
    },
    allowPositionals: true,
    strict: true,
  });

// The planted set of each lens's roster, by lens, or why it can't be used.
const plantedFor = (
  lenses: readonly string[],
  dir: string
): Map<string, Planted> | string => {
  const sets = new Map<Roster, Planted>();
  for (const roster of ROSTER_NAMES) {
    if (!lenses.some((lens) => rosterOf(lens) === roster)) {
      continue;
    }
    const read = readRoster(roster, dir);
    if ("problems" in read) {
      return `The planted documents can't be read: ${read.problems.join(" ")}`;
    }
    const unapproved = read.lists.find((list) => !isApproved(list));
    if (unapproved) {
      return notApproved(unapproved);
    }
    sets.set(roster, { lists: read.lists, hash: plantedHash(read.lists) });
  }
  return new Map(
    lenses.flatMap((lens) => {
      const planted = sets.get(rosterOf(lens) ?? "spec");
      return planted ? [[lens, planted] as const] : [];
    })
  );
};

const numbersFile = (lens: string, env: Env): string =>
  path.join(root(env), "panel", lens, "numbers.json");

// The versions on record that stay when version 0 is written, or why nothing may be written.
const keptVersions = (
  lens: string,
  hash: string,
  env: Env
): UnknownRecord | string => {
  const file = numbersFile(lens, env);
  if (!existsSync(file)) {
    return {};
  }
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    value = undefined;
  }
  if (!isRecord(value)) {
    return `${lens}: ${file} can't be read. Move it away to record the baseline again. Nothing was run.`;
  }
  // Numbers of other planted documents count for nothing here.
  if (value.planted !== hash || !isRecord(value.versions)) {
    return {};
  }
  return Object.hasOwn(value.versions, "0")
    ? `${lens}: version 0 is on record for these planted documents. Nothing was run.`
    : value.versions;
};

// Runs the lens on each document of its roster; the first failed call ends it, and so does a call
// that could take the spend past the cap.
const runLens = (
  lens: string,
  planted: Planted,
  purse: { readonly spent: number; readonly cap: number },
  env: Env
): LensResult => {
  const charter = charterOf(lens);
  if (!charter) {
    return { failed: "its charter row is not in rosters.md", cost: 0 };
  }
  const outputs: Record<string, readonly Finding[]> = {};
  const counted: Counts[] = [];
  let cost = 0;
  for (const list of planted.lists) {
    if (!fits(purse.spent + cost, PER_CALL_USD, purse.cap)) {
      return {
        stopped: `stopped before its run on ${list.document}: it could pass the cap of ${usd(purse.cap)} (${usd(purse.spent + cost)} spent)`,
        cost,
      };
    }
    const called = askLens(charter, list, env);
    cost += called.cost;
    if ("failed" in called) {
      return {
        failed: `the run on ${list.document} failed: ${called.failed}`,
        cost,
      };
    }
    outputs[list.document] = called.findings;
    const result = countDocument(list, lens, called.findings);
    if ("refused" in result) {
      return { failed: result.refused, cost };
    }
    counted.push(result.counts);
  }
  return { counts: sumCounts(counted), outputs, cost };
};

const numbersOf = ({ own, clean, others, trap }: Counts): Numbers => ({
  own,
  clean,
  others,
  trap,
});

const countText = (c: Counts): string =>
  `own ${c.own}, clean ${c.clean}, others ${c.others}, trap ${c.trap ? "yes" : "no"}, unplaced ${c.unplaced}`;

const writeLens = (
  lens: string,
  planted: Planted,
  kept: UnknownRecord,
  result: { readonly counts: Counts; readonly outputs: unknown },
  out: string | undefined,
  env: Env
): string => {
  const file = numbersFile(lens, env);
  const versions = { ...kept, "0": numbersOf(result.counts) };
  writeAtomic(
    file,
    `${JSON.stringify({ planted: planted.hash, versions }, null, 2)}\n`
  );
  if (out) {
    writeAtomic(
      path.join(out, `${lens}.json`),
      `${JSON.stringify(result.outputs, null, 2)}\n`
    );
  }
  return file;
};

const notRun = (lenses: readonly string[]): string[] =>
  lenses.length ? [`Not run: ${lenses.join(", ")}.`] : [];

// What one lens came to: what it cost, whether its numbers were written, and whether the run stops.
interface Step {
  readonly cost: number;
  readonly isWritten: boolean;
  readonly isStop: boolean;
}

// One lens, under its lock: the check for version 0, its runs, and its numbers.
const recordLens = (
  lens: string,
  planted: Planted,
  spent: number,
  options: Options,
  later: readonly string[],
  env: Env
): Step => {
  const kept = keptVersions(lens, planted.hash, env);
  if (typeof kept === "string") {
    console.error(kept);
    return { cost: 0, isWritten: false, isStop: false };
  }
  if (!fits(spent, planted.lists.length * PER_CALL_USD, options.cap)) {
    console.error(
      [
        `Stopped before ${lens}: its runs could pass the cap of ${usd(options.cap)} (${usd(spent)} spent).`,
        ...notRun([lens, ...later]),
      ].join(" ")
    );
    return { cost: 0, isWritten: false, isStop: true };
  }
  const result = runLens(lens, planted, { spent, cap: options.cap }, env);
  if ("stopped" in result) {
    console.error(
      [
        `${lens}: ${result.stopped}. Nothing was written for it.`,
        ...notRun(later),
      ].join("\n")
    );
    return { cost: result.cost, isWritten: false, isStop: true };
  }
  if ("failed" in result) {
    console.error(`${lens}: ${result.failed}. Nothing was written for it.`);
    return { cost: result.cost, isWritten: false, isStop: false };
  }
  const file = writeLens(lens, planted, kept, result, options.out, env);
  console.log(
    `${lens}: ${countText(result.counts)}. ${usd(result.cost)}. Written: ${file}.`
  );
  return { cost: result.cost, isWritten: true, isStop: false };
};

// Records version 0 for each lens asked for, until the cap. Exit 0 only when every one was written.
// A lens is locked from its check for version 0 to its write, so two runs can't both record it.
const record = (
  sets: ReadonlyMap<string, Planted>,
  options: Options,
  env: Env
): number => {
  const lenses = [...sets.keys()];
  let spent = 0;
  let isWhole = true;
  for (const [i, [lens, planted]] of [...sets].entries()) {
    const lock = path.join(
      path.dirname(numbersFile(lens, env)),
      "baseline.lock"
    );
    if (!takeLock(lock)) {
      console.error(
        `${lens}: another baseline run is at work on it. Nothing was run.`
      );
      isWhole = false;
      continue;
    }
    let step: Step;
    try {
      step = recordLens(
        lens,
        planted,
        spent,
        options,
        lenses.slice(i + 1),
        env
      );
    } finally {
      releaseLock(lock);
    }
    spent += step.cost;
    isWhole &&= step.isWritten;
    if (step.isStop) {
      break;
    }
  }
  console.log(`Spent ${usd(spent)} of the ${usd(options.cap)} cap.`);
  return isWhole ? EXIT.ok : EXIT.refused;
};

// ad.ts panel baseline: what is asked is checked whole before anything is run.
export const baseline = (
  args: readonly string[],
  env: Env = process.env
): number => {
  const options = optionsOf(args);
  const stranger = options.lenses.find((lens) => !rosterOf(lens));
  if (stranger !== undefined) {
    console.error(
      `${JSON.stringify(stranger.slice(0, 80))} is not a lens of the spec or business roster.`
    );
    return EXIT.refused;
  }
  const sets = plantedFor(options.lenses, options.dir);
  if (typeof sets === "string") {
    console.error(`${sets}\nNothing was run.`);
    return EXIT.refused;
  }
  return record(sets, options, env);
};
