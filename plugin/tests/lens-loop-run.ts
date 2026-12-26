// What the lens loop tests share: a findings file of a lens written as the panel's record writes it,
// with outcomes, in a temporary home; the end of a turn through the dispatcher; and readers for the
// observe log, the learning log and the calls a stand-in for `claude` received.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { plantedHash, readRoster } from "../bin/commands/planted.ts";
import { SESSION, dispatch, fixture, tmp, write } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import { SHIPPED, writeNumbers } from "./lens-gate-run.ts";

const stopEvent = fixture("Stop/stop.json");
const DAY_MS = 86_400_000;

export const agenticdaddy = (home: string): string =>
  path.join(home, ".claude", "agenticdaddy");

export interface Spread {
  // how many findings, on how many runs and documents, and the outcome each gets
  readonly findings: number;
  readonly runs: number;
  readonly documents: number;
  readonly outcome?: string | ((i: number) => string | null);
  readonly severity?: (i: number) => string;
  // how old the first finding is, in days; each next one is a minute newer
  readonly daysAgo?: number;
}

// One line of a findings file per finding, and one outcome line for each that gets one.
export const findingLines = (lens: string, spread: Spread): string[] => {
  const start = Date.now() - (spread.daysAgo ?? 1) * DAY_MS;
  return Array.from({ length: spread.findings }, (_, i) => {
    const runNo = i % spread.runs;
    const run = `2026-12-01-doc${runNo % spread.documents}-${runNo + 1}`;
    const at = new Date(start + i * 60_000).toISOString();
    const finding = {
      kind: "finding",
      run,
      at,
      document: `/docs/doc${runNo % spread.documents}.md`,
      hash: "h",
      n: i + 1,
      severity: spread.severity?.(i) ?? "minor",
      line: i + 1,
      lineHash: `l${i}`,
      quote: `quote ${lens} ${i + 1}`,
      why: `why ${i + 1}`,
      fix: `fix ${i + 1}`,
      changes: [i + 1],
    };
    const raw = spread.outcome ?? "picked";
    const outcome = typeof raw === "function" ? raw(i) : raw;
    const lines = [JSON.stringify(finding)];
    if (outcome) {
      lines.push(
        JSON.stringify({ kind: "outcome", run, n: i + 1, outcome, at })
      );
    }
    return lines.join("\n");
  });
};

export const findingsPath = (home: string, lens: string): string =>
  path.join(agenticdaddy(home), "panel", lens, "findings.jsonl");

export const writeFindings = (
  home: string,
  lens: string,
  spread: Spread
): void => {
  write(findingsPath(home, lens), `${findingLines(lens, spread).join("\n")}\n`);
};

export const DUE: Spread = { findings: 20, runs: 5, documents: 3 };

export const jsonLines = (file: string): Record<string, unknown>[] =>
  existsSync(file)
    ? readFileSync(file, "utf-8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];

export const observeLines = (home: string): Record<string, unknown>[] =>
  jsonLines(path.join(agenticdaddy(home), "observe.jsonl"));

export const lensObserved = (home: string): Record<string, unknown>[] =>
  observeLines(home).filter(
    (l) => l.rule === "triggers" && String(l.unit).startsWith("lens:")
  );

export const learnLog = (home: string): Record<string, unknown>[] =>
  jsonLines(path.join(agenticdaddy(home), "learn.log"));

export const BY_INPUT = path.join(
  import.meta.dirname,
  "fixtures",
  "claude-stubs",
  "by-input.ts"
);

// A home with a stand-in for `claude` that writes down each call it gets.
export const stubbed = (): { home: string; calls: string; vars: Vars } => {
  const home = tmp("ad-home-");
  const calls = path.join(tmp("ad-calls-"), "calls.jsonl");
  return {
    home,
    calls,
    vars: { AGENTICDADDY_CLAUDE: BY_INPUT, STUB_CALLS: calls },
  };
};

// One end of a turn through the async Stop registration of the rule triggers.
export const stop = (home: string, cwd: string, extra: Vars = {}): void => {
  const r = dispatch(
    ["Stop", "triggers"],
    { ...stopEvent, session_id: SESSION, cwd },
    home,
    extra
  );
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
};

export const OBSERVE: Vars = { AGENTICDADDY_PROFILE: "observe" };
export const WRITING: Vars = {
  AGENTICDADDY_PROFILE: "standard",
  AGENTICDADDY_LOOPS: "lens",
};

const hash = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 12);

// The ledger's lens-outcome lines of the findings that writeFindings writes for the same spread:
// the run and the document as hashes, as the ledger keeps them.
export const writeEvidence = (
  home: string,
  lens: string,
  spread: Spread
): void => {
  const lines = findingLines(lens, spread).flatMap((text) => {
    const [finding, outcome] = text.split("\n").map((l) => JSON.parse(l));
    return outcome
      ? [
          JSON.stringify({
            at: outcome.at,
            session: SESSION,
            project: "p",
            person: true,
            stage: 8,
            event: "lens-outcome",
            unit: "lens",
            lens,
            run: hash(finding.run),
            document: hash(finding.document),
            n: finding.n,
            outcome: outcome.outcome,
          }),
        ]
      : [];
  });
  const month = new Date().toISOString().slice(0, 7);
  const file = path.join(agenticdaddy(home), "outcomes", `${month}.jsonl`);
  write(file, `${lines.join("\n")}\n`);
};

// What `claude -p --output-format json --json-schema` prints for an answer.
export const answer = (value: unknown, cost = 0.03): string =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    total_cost_usd: cost,
    structured_output: value,
  });

export const calls = (
  file: string
): { args: string[]; stdin: string; age?: number | null }[] =>
  existsSync(file)
    ? readFileSync(file, "utf-8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];

// Sets the variables in this test process for the length of `run`: proposeDraft reads process.env.
export const withEnv = async <T>(
  vars: Vars,
  run: () => Promise<T>
): Promise<T> => {
  const saved = Object.fromEntries(
    Object.keys(vars).map((key) => [key, process.env[key]])
  );
  Object.assign(process.env, vars);
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  }
};

// The baseline of a lens on record for the shipped planted set: what check 4 compares against, and
// what a draft asks for before it pays.
export const writeBaseline = (home: string, lens: string): void => {
  const spec = readRoster("spec", SHIPPED);
  assert.ok("lists" in spec);
  writeNumbers(home, lens, plantedHash(spec.lists), {
    "0": { own: 2, clean: 0, others: 0, trap: true },
  });
};
