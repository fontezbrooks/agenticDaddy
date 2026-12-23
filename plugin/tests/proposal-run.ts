// Shared by the proposal tests: a temporary home and repository, ad.ts proposal with the loops
// switched on, and staged proposals. Every test runs with its own HOME (AGENTS.md).
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { project as projectOf } from "../hooks/lib/state.ts";
import { ad, gitRepo, tmp, write } from "./helpers.ts";
import type { Run, Vars } from "./helpers.ts";

// The loops may write, and memory is kept in files under the temporary home, never in Serena.
export const WRITING: Vars = {
  AGENTICDADDY_LOOPS: "facts,skill,lens",
  AGENTICDADDY_MEMORY: "files",
  AGENTICDADDY_PROFILE: "standard",
};

export interface Place {
  readonly home: string;
  readonly cwd: string;
}

export const place = (): Place => ({ home: tmp(), cwd: gitRepo() });

export const proposalsDir = (home: string): string =>
  path.join(home, ".claude", "agenticdaddy", "proposals");

export const proposalFiles = (home: string): string[] => {
  const dir = proposalsDir(home);
  return existsSync(dir) ? readdirSync(dir).toSorted() : [];
};

export const proposalText = (home: string, id: string): string =>
  readFileSync(path.join(proposalsDir(home), `${id}.md`), "utf-8");

// Changes one front matter line of a staged proposal, the way a test stages a state.
export const setFrontLine = (
  home: string,
  id: string,
  key: string,
  value: string
): void => {
  const file = path.join(proposalsDir(home), `${id}.md`);
  const text = readFileSync(file, "utf-8");
  const line = new RegExp(`^${key}:.*$`, "mu");
  if (!line.test(text)) {
    throw new Error(`no front line ${key} in ${id}`);
  }
  writeFileSync(file, text.replace(line, `${key}: ${value}`));
};

export const proposal = (
  args: readonly string[],
  { home, cwd }: Place,
  input = "",
  extra: Vars = {}
): Run =>
  ad(["proposal", ...args], {
    home,
    cwd,
    input,
    extra: { ...WRITING, ...extra },
  });

// The memory ad/facts/checks of the test repository, in the files backend.
export const factsFile = ({ home, cwd }: Place): string =>
  path.join(
    home,
    ".claude",
    "agenticdaddy",
    "memory",
    "projects",
    path.basename(cwd),
    "ad",
    "facts",
    "checks.md"
  );

export const skillsDir = (home: string): string =>
  path.join(home, ".claude", "skills");

export const skillFile = (home: string, name: string): string =>
  path.join(skillsDir(home), name, "SKILL.md");

// A learned skill as the plugin writes one.
export const learnedSkill = (
  name: string,
  description = "Use when a flaky build needs a second look at its cache keys",
  body = "# Cache keys\n\nRead the cache key before the build.\n"
): string =>
  [
    "---",
    `name: ${name}`,
    `description: "${description}"`,
    "metadata:",
    "  origin: agenticdaddy-learn",
    "  scope: global",
    "  learned: 2026-12-01",
    "  session: s1",
    "  revised: 0",
    "  revised_on: ",
    "---",
    body,
  ].join("\n");

export const writeSkill = (home: string, name: string, text: string): string =>
  write(skillFile(home, name), text);

export interface Draft {
  readonly unit: string;
  readonly target: string;
  readonly after: string;
  readonly evidence: readonly string[];
}

export const LINE = '{"at":"2026-12-20T10:00:00.000Z","session":"s1"}';

export const draft = (o: Partial<Draft> = {}): string =>
  JSON.stringify({
    unit: "skill",
    target: "learned-cache-keys",
    after: learnedSkill("learned-cache-keys"),
    evidence: [LINE],
    ...o,
  });

// Writes a proposal with `ad.ts proposal new` and returns its id.
export const staged = (
  at: Place,
  o: Partial<Draft> = {},
  extra: Vars = {}
): string => {
  const r = proposal(["new"], at, draft(o), extra);
  if (r.status !== 0) {
    throw new Error(`proposal new: ${r.status} ${r.stderr}`);
  }
  const id = r.stdout.match(/Proposal written: (?<id>\S+)/u)?.groups?.id;
  if (!id) {
    throw new Error(`no id in: ${r.stdout}`);
  }
  return id;
};

// Ledger lines in the month file of their time, as increment 2 will write them.
export const ledger = (home: string, lines: readonly string[]): void => {
  for (const line of lines) {
    const at = String(JSON.parse(line).at);
    const file = path.join(
      home,
      ".claude",
      "agenticdaddy",
      "outcomes",
      `${at.slice(0, 7)}.jsonl`
    );
    const old = existsSync(file) ? readFileSync(file, "utf-8") : "";
    write(file, `${old}${line}\n`);
  }
};

// --- ledger runs of a check, for the check facts (RSI design 4, stage 4) ---

const MINUTE = 60_000;
let runTick = 0;

// One ledger line of a check in the project of `cwd`, `days` days before now. Lines made one
// after the other keep their order in time.
export const runLine = (
  cwd: string,
  session: string,
  fields: Readonly<Record<string, unknown>>,
  days = 1
): string => {
  runTick += 1;
  return JSON.stringify({
    at: new Date(
      Date.now() - days * 86_400_000 - 10 * MINUTE + runTick
    ).toISOString(),
    session,
    project: projectOf(cwd),
    person: true,
    stage: 6,
    event: "check",
    ...fields,
  });
};

// Runs that meet the add rule for `check`: a fail, an edit and a pass in s1, a pass in s2 and s3.
// Written to the ledger; the check lines are returned as evidence.
export const addRuns = (
  { home, cwd }: Place,
  check = "npm test",
  days = 1
): string[] => {
  const failed = runLine(cwd, "s1", { exit: 1, check }, days);
  const edit = runLine(cwd, "s1", { event: "edit", stage: 6 }, days);
  const passed = ["s1", "s2", "s3"].map((session) =>
    runLine(cwd, session, { exit: 0, check }, days)
  );
  ledger(home, [failed, edit, ...passed]);
  const runs = [failed, ...passed];
  return runs;
};

// Two runs in a row of `check` that never ran its test. Written to the ledger and returned.
export const neverRanRuns = (
  { home, cwd }: Place,
  check = "npm run e2e",
  days = 1
): string[] => {
  const runs = ["s1", "s2"].map((session) =>
    runLine(
      cwd,
      session,
      { event: "done", stage: 5, exit: 1, reason: "never-ran", check },
      days
    )
  );
  ledger(home, runs);
  return runs;
};
