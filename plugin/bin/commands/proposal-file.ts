// The proposal file of RSI increment 1 (design 3.4): one file a change, in
// ~/.claude/agenticdaddy/proposals/<date>-<unit>-<n>.md, with front matter like a plan.
// Before and after are kept as JSON strings, one line each, so that a revert gives back every byte.
// Its text came from a model run that read parts of sessions: it is data, never instructions.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Env } from "../../hooks/lib/flags.ts";
import { at } from "../../hooks/lib/read.ts";
import { root, writeAtomic } from "../../hooks/lib/state.ts";

export const UNITS = ["facts", "skill", "lens"] as const;
export type Unit = (typeof UNITS)[number];

export const STATUSES = [
  "proposed",
  "passed",
  "failed",
  "approved",
  "kept",
  "rejected",
  "reverting",
  "reverted",
  "lapsed",
] as const;
export type Status = (typeof STATUSES)[number];

// At most five wait for the person, two tries for one proposal, and 14 days to approve one.
export const MAX_OPEN = 5;
export const MAX_TRIES = 2;
export const LAPSE_MS = 14 * 86_400_000;

export interface Proposal {
  readonly id: string;
  readonly unit: Unit;
  readonly target: string;
  readonly status: Status;
  readonly tries: number;
  readonly created: string;
  // the git root the proposal was written in: a facts target is a memory of that project
  readonly worktree: string;
  // "none", "pass <digest>", or "<check>: <reason>"
  readonly gate: string;
  readonly approved: string;
  readonly kept: string;
  readonly reverted: string;
  // the version of the target this proposal made, when it was kept
  readonly version: number;
  // null: the target did not exist
  readonly before: string | null;
  readonly after: string;
  readonly evidence: readonly string[];
}

const ID = /^\d{4}-\d{2}-\d{2}-(?:facts|skill|lens)-[1-9]\d{0,3}$/u;
const FRONT_KEYS = [
  "id",
  "unit",
  "target",
  "status",
  "tries",
  "created",
  "worktree",
  "gate",
  "approved",
  "kept",
  "reverted",
  "version",
] as const;
type FrontKey = (typeof FRONT_KEYS)[number];
const LINE_END = /[\r\n\u2028\u2029]/gu;

export const isId = (id: unknown): id is string =>
  typeof id === "string" && ID.test(id);

export const isUnit = (unit: unknown): unit is Unit =>
  UNITS.some((name) => name === unit);

const isStatus = (status: string): status is Status =>
  STATUSES.some((name) => name === status);

export const proposalsDir = (env: Env = process.env): string =>
  path.join(root(env), "proposals");

// The file of a proposal. The id is checked first, so it can't name a path outside the folder.
export const fileOf = (id: string, env: Env = process.env): string => {
  if (!isId(id)) {
    throw new Error(`invalid proposal id: ${JSON.stringify(id)}`);
  }
  return path.join(proposalsDir(env), `${id}.md`);
};

// One line of front matter can't hold a line break: it would start a key of its own.
const oneLine = (value: string): string => value.replaceAll(LINE_END, " ");

export const format = (p: Proposal): string =>
  [
    "---",
    ...FRONT_KEYS.map((key) => `${key}: ${oneLine(String(p[key]))}`),
    "---",
    `Before: ${JSON.stringify(p.before)}`,
    `After: ${JSON.stringify(p.after)}`,
    "Evidence:",
    ...p.evidence.map(oneLine),
    "",
  ].join("\n");

const FRONT_END = "\n---\n";

const frontOf = (text: string): Map<string, string> | null => {
  const end = text.startsWith("---\n") ? text.indexOf(FRONT_END, 4) : -1;
  if (end === -1) {
    return null;
  }
  return new Map(
    text
      .slice(4, end)
      .split("\n")
      .map((line): [string, string] => {
        const colon = line.indexOf(":");
        return [line.slice(0, colon), line.slice(colon + 1).trim()];
      })
  );
};

const jsonLine = (lines: readonly string[], key: string): unknown => {
  const line = lines.find((each) => each.startsWith(`${key}: `));
  if (line === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(line.slice(key.length + 2));
  } catch {
    return undefined;
  }
};

// A proposal file read back, or null when any field is not what format() writes.
export const parse = (text: string): Proposal | null => {
  const front = frontOf(text);
  if (!front) {
    return null;
  }
  const get = (key: FrontKey): string => front.get(key) ?? "";
  const lines = text
    .slice(text.indexOf(FRONT_END) + FRONT_END.length)
    .split("\n");
  const before = jsonLine(lines, "Before");
  const after = jsonLine(lines, "After");
  const unit = get("unit");
  const status = get("status");
  const tries = Number(get("tries"));
  const version = Number(get("version"));
  const evidenceAt = lines.indexOf("Evidence:");
  if (
    !isId(get("id")) ||
    !isUnit(unit) ||
    !isStatus(status) ||
    !Number.isInteger(tries) ||
    !Number.isInteger(version) ||
    (before !== null && typeof before !== "string") ||
    typeof after !== "string" ||
    evidenceAt === -1
  ) {
    return null;
  }
  return {
    id: get("id"),
    unit,
    target: get("target"),
    status,
    tries,
    created: get("created"),
    worktree: get("worktree"),
    gate: get("gate"),
    approved: get("approved"),
    kept: get("kept"),
    reverted: get("reverted"),
    version,
    before,
    after,
    evidence: lines.slice(evidenceAt + 1).filter((line) => line !== ""),
  };
};

// What the gate passed: the change and where it lands. Keep refuses a proposal whose digest moved
// since, because it re-runs only checks 1, 2 and 5 (design 3.7).
export const digest = (p: Proposal): string =>
  createHash("sha256")
    .update(
      JSON.stringify([
        p.unit,
        p.target,
        p.worktree,
        p.before,
        p.after,
        p.evidence,
      ])
    )
    .digest("hex")
    .slice(0, 16);

export const writeProposal = (p: Proposal, env: Env = process.env): void => {
  writeAtomic(fileOf(p.id, env), format(p));
};

// Open: it waits for the gate, for the person, for its one rewrite, or to be written to its target.
export const isOpen = (p: Proposal): boolean =>
  p.status === "proposed" ||
  p.status === "passed" ||
  p.status === "approved" ||
  (p.status === "failed" && p.tries < MAX_TRIES);

// Not approved within 14 days. An approved one waits only for its write, so it never lapses.
const hasLapsed = (p: Proposal, now: number): boolean =>
  isOpen(p) &&
  p.status !== "approved" &&
  now - Date.parse(p.created) > LAPSE_MS;

// The proposal with this id, or null when there is none or it can't be read. One that lapsed
// is written as lapsed here: there is no timer.
export const readProposal = (
  id: string,
  env: Env = process.env,
  now = Date.now()
): Proposal | null => {
  if (!isId(id)) {
    return null;
  }
  let p: Proposal | null;
  try {
    p = parse(readFileSync(fileOf(id, env), "utf-8"));
  } catch {
    return null;
  }
  if (p?.id !== id) {
    return null;
  }
  if (!hasLapsed(p, now)) {
    return p;
  }
  const lapsed: Proposal = { ...p, status: "lapsed" };
  writeProposal(lapsed, env);
  return lapsed;
};

// Every proposal that can be read, newest first.
export const allProposals = (
  env: Env = process.env,
  now = Date.now()
): Proposal[] => {
  const dir = proposalsDir(env);
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .flatMap((name) => {
      const p = readProposal(name.slice(0, -3), env, now);
      return p ? [p] : [];
    })
    .toSorted((a, b) => b.created.localeCompare(a.created));
};

// The next free id of a unit on a date. The folder is made here, so the id names a place.
export const freeId = (
  unit: Unit,
  date: string,
  env: Env = process.env
): string => {
  mkdirSync(proposalsDir(env), { recursive: true });
  for (let n = 1; ; n += 1) {
    const id = `${date}-${unit}-${n}`;
    if (!existsSync(fileOf(id, env))) {
      return id;
    }
  }
};

// The largest number an id may end in: ID above allows four digits.
const MAX_N = 9999;

// True when this call made the file. With the flag wx the file is made only when no file has
// its name yet, so of two runs that write the same name at once, one gets EEXIST.
const madeHere = (file: string, text: string): boolean => {
  try {
    writeFileSync(file, text, { flag: "wx" });
    return true;
  } catch (error) {
    if (at(error, "code") === "EEXIST") {
      return false;
    }
    throw error;
  }
};

// Writes a new proposal under the first id of its unit and date that no file holds, and returns
// it with that id. A free id found by freeId can be taken by another `proposal new` before this
// one writes it: then the next number is tried, so no proposal is ever written over.
export const createProposal = (
  p: Proposal,
  env: Env = process.env
): Proposal => {
  const date = p.created.slice(0, 10);
  const first = Number(freeId(p.unit, date, env).split("-").at(-1));
  for (let n = first; n <= MAX_N; n += 1) {
    const made: Proposal = { ...p, id: `${date}-${p.unit}-${n}` };
    if (madeHere(fileOf(made.id, env), format(made))) {
      return made;
    }
  }
  throw new Error(`no free proposal id for ${p.unit} on ${date}`);
};

// --- the lock of proposal new ---
// The limit of open proposals is read and then a proposal is written. Two runs at once could both
// read four and both write: one lock file, made with wx, makes the two one step. A lock older than
// LOCK_STALE_MS was left by a run that died, and is taken over. Two runs that find the same stale lock
// at the same instant can both take it: that needs a crash first, and costs one proposal over five.
const LOCK = ".new.lock";
const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 5000;
const LOCK_POLL_MS = 20;

// True when this call made the lock. A stale lock is removed, and the next try can make it.
const tookLock = (file: string): boolean => {
  if (madeHere(file, `${process.pid}\n`)) {
    return true;
  }
  try {
    if (Date.now() - statSync(file).mtimeMs > LOCK_STALE_MS) {
      rmSync(file, { force: true });
    }
  } catch {
    // removed by its owner between the two calls: the next try sees
  }
  return false;
};

// Runs `work` while this run holds the lock, and removes the lock after it, also when it throws.
// Null when the lock was not got within LOCK_WAIT_MS: nothing ran.
export const withNewLock = async <T>(
  work: () => Promise<T> | T,
  env: Env = process.env
): Promise<T | null> => {
  mkdirSync(proposalsDir(env), { recursive: true });
  const file = path.join(proposalsDir(env), LOCK);
  const until = Date.now() + LOCK_WAIT_MS;
  while (!tookLock(file)) {
    if (Date.now() > until) {
      return null;
    }
    // oxlint-disable-next-line no-await-in-loop -- waits for the other run, one try at a time
    await sleep(LOCK_POLL_MS);
  }
  try {
    return await work();
  } finally {
    rmSync(file, { force: true });
  }
};
