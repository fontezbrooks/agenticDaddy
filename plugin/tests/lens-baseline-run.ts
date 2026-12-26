// What the tests of `ad.ts panel baseline` share: a stand-in for `claude` that answers each planted
// document with its own findings, the run of the command in a temporary home, and readers for the
// calls it made and the numbers it wrote. No test reaches the real `claude`.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { ad, must, tmp } from "./helpers.ts";
import type { Run, Vars } from "./helpers.ts";
import { lensDir } from "./lens-gate-run.ts";
import type { Outputs } from "./lens-gate-run.ts";

export const BY_INPUT = path.join(
  import.meta.dirname,
  "fixtures",
  "claude-stubs",
  "by-input.ts"
);

// What `claude -p --output-format json --json-schema` prints: the answer under structured_output and
// the cost beside it. A cost of null leaves the field out.
export const reply = (
  findings: readonly unknown[],
  cost: number | null = 0.03
): string =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    ...(cost === null ? {} : { total_cost_usd: cost }),
    structured_output: { findings },
  });

export interface Call {
  readonly args: readonly string[];
  readonly stdin: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

export interface StubSettings {
  // the first line of a planted document, then the reply for it
  readonly byInput?: readonly (readonly [string, string])[];
  readonly stdout?: string;
  readonly exit?: number;
  readonly sleep?: number;
}

export type BaselineRun = Run & { readonly calls: readonly Call[] };

const readCalls = (file: string): Call[] =>
  existsSync(file)
    ? readFileSync(file, "utf-8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];

// Runs `ad.ts panel baseline <args>` with the stand-in, in the given home.
export const baseline = (
  home: string,
  args: readonly string[],
  stub: StubSettings = {},
  extra: Vars = {}
): BaselineRun => {
  const calls = path.join(tmp("ad-calls-"), "calls.jsonl");
  const r = ad(["panel", "baseline", ...args], {
    home,
    cwd: tmp("ad-cwd-"),
    extra: {
      AGENTICDADDY_CLAUDE: BY_INPUT,
      STUB_CALLS: calls,
      STUB_BY_INPUT: JSON.stringify(stub.byInput ?? []),
      STUB_STDOUT: stub.stdout ?? reply([]),
      STUB_EXIT: String(stub.exit ?? 0),
      STUB_SLEEP_MS: String(stub.sleep ?? 0),
      ...extra,
    },
  });
  return { ...r, calls: readCalls(calls) };
};

// The first line of a planted document: it names the document in what a call was sent.
export const titleOf = (dir: string, roster: string, document: string) =>
  must(
    readFileSync(path.join(dir, roster, document), "utf-8").split("\n")[0],
    "a first line"
  );

// The stand-in's replies for findings given per document, each finding with a reason.
export const repliesFor = (
  dir: string,
  roster: string,
  outputs: Outputs,
  cost = 0.03
): [string, string][] =>
  Object.entries(outputs).map(([document, findings]) => [
    titleOf(dir, roster, document),
    reply(
      findings.map((f) => ({ quote: f.quote, why: "a reason" })),
      cost
    ),
  ]);

export const numbersFile = (home: string, lens: string): string =>
  path.join(lensDir(home, lens), "numbers.json");

export const readNumbers = (home: string, lens: string): unknown =>
  existsSync(numbersFile(home, lens))
    ? JSON.parse(readFileSync(numbersFile(home, lens), "utf-8"))
    : null;

// The value after a flag in a call's arguments.
export const after = (call: Call, flag: string): string | undefined => {
  const i = call.args.indexOf(flag);
  return i === -1 ? undefined : call.args[i + 1];
};

const SPENT = /Spent \$(?<usd>\d+\.\d+)/u;

// The total a run printed as spent.
export const spentOf = (r: Run): number =>
  Number(SPENT.exec(r.stdout)?.groups?.usd ?? Number.NaN);
