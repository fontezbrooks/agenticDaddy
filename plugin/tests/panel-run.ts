// What the panel tests share: a document to review, a run as the skill hands it to
// `ad.ts panel record`, and the store as it lies on disk in the test's temporary home.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import type { PanelRun as PanelRunFile } from "../hooks/lib/panel.ts";
import { ad, tmp, write } from "./helpers.ts";
import type { Run } from "./helpers.ts";

export const DOC_TEXT = [
  "# Export design",
  "The export runs nightly at 02:00.",
  "It must be fast.",
  "Failures are retried.",
  "Each file is | split by a pipe.",
  "",
].join("\n");

export interface Row {
  readonly severity?: string;
  readonly lens: string;
  readonly quote: string;
  readonly why?: string;
  readonly fix?: string;
  readonly question?: string;
}

export interface PanelRun {
  readonly document: string;
  readonly mode?: string;
  readonly lenses: readonly string[];
  readonly rows: readonly Row[];
  readonly changes?: readonly {
    readonly text: string;
    readonly findings: readonly number[];
  }[];
}

export const row = (lens: string, quote: string, severity = "minor"): Row => ({
  severity,
  lens,
  quote,
  why: `why ${quote}`,
  fix: `fix ${quote}`,
});

// A repo folder with the document in it, and a home of its own.
export const place = (
  text = DOC_TEXT
): { home: string; cwd: string; doc: string } => {
  const cwd = tmp("ad-panel-");
  const doc = write(path.join(cwd, "docs", "design", "export.md"), text);
  return { home: tmp("ad-home-"), cwd, doc };
};

// A run on the document: two lenses, two findings, one change for each.
export const twoFindings = (document: string): PanelRun => ({
  document,
  mode: "critique",
  lenses: ["Requirements", "Failure"],
  rows: [
    row("Requirements", "It must be fast.", "serious"),
    row("Failure", "Failures are retried."),
  ],
  changes: [
    { text: "Say how fast", findings: [1] },
    { text: "Name the retry limit", findings: [2] },
  ],
});

export const record = (
  run: PanelRun | string,
  where: { home: string; cwd: string },
  extra: Readonly<Record<string, string>> = {}
): Run =>
  ad(["panel", "record"], {
    ...where,
    input: typeof run === "string" ? run : JSON.stringify(run),
    extra,
  });

export const panelDir = (home: string): string =>
  path.join(home, ".claude", "agenticdaddy", "panel");

export const runFiles = (home: string): string[] => {
  const dir = path.join(panelDir(home), "runs");
  return existsSync(dir) ? readdirSync(dir).toSorted() : [];
};

export const readRun = (home: string, name: string): PanelRunFile =>
  JSON.parse(readFileSync(path.join(panelDir(home), "runs", name), "utf-8"));

// The lines of one lens's findings file, parsed; [] when there is none.
export const lensLines = (
  home: string,
  lens: string
): Record<string, unknown>[] => {
  const file = path.join(panelDir(home), lens, "findings.jsonl");
  return existsSync(file)
    ? readFileSync(file, "utf-8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
};

// The lens folders that hold a findings file.
export const lensesWithFindings = (home: string): string[] =>
  existsSync(panelDir(home))
    ? readdirSync(panelDir(home))
        .filter((name) =>
          existsSync(path.join(panelDir(home), name, "findings.jsonl"))
        )
        .toSorted()
    : [];
