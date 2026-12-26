// What learning keeps outside the skills themselves, moved whole out of learned.ts so that
// neither file passes 800 lines: the lock a run holds, what it keeps about one session, the
// notice a person is told from, and the log of runs with what they spent. learned.ts decides
// with these whether a run may start (reasonNotToRun, startRun).
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import type { Env } from "./flags.ts";
import { at } from "./read.ts";
import type { UnknownRecord } from "./read.ts";
import { isSessionId, root, writeAtomic } from "./state.ts";

// Where a learned skill is kept: the personal skills folder, or the project's.
export type Place = "project" | "personal";

export const STALE_LOCK_MS = 10 * 60 * 1000;
export const DAY_MS = 86_400_000;
const AMOUNT = /^\d+(?:\.\d+)?$/u;

// A name this session wrote, for the record and the 24-hour rule.
export interface Written {
  readonly name: string;
  readonly result: string;
  readonly at: string;
}

// What learning keeps about one session.
export interface LearnState {
  readonly offset: number;
  readonly written: readonly Written[];
  readonly tries: number;
  // the keys of the triggers that started a run of this session (lib/learn-trigger.ts)
  readonly used?: readonly string[];
}

// One JSON line a learning run: time, session, event, result, skill name, cost, seconds. No transcript text.
// A run that makes a paid call has a line before it too: startRun().
export const logPath = (env: Env = process.env): string =>
  path.join(root(env), "learn.log");

// --- the lock: a file made with "fail if it exists" ---

// True when this process now holds the lock. A lock older than ten minutes is taken over:
// the worker ends itself after about four.
export const takeLock = (file: string): boolean => {
  mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(
        file,
        JSON.stringify({ pid: process.pid, at: new Date().toISOString() }),
        { flag: "wx" }
      );
      return true;
    } catch (error) {
      if (at(error, "code") !== "EEXIST") {
        throw error;
      }
    }
    const made =
      statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Date.now();
    if (Date.now() - made < STALE_LOCK_MS) {
      return false;
    }
    rmSync(file, { force: true });
  }
  return false;
};

// Keeps a lock this process holds from going stale while its work goes on: call it before each step
// that may take long, such as a paid call.
export const renewLock = (file: string): void => {
  try {
    const now = new Date();
    utimesSync(file, now, now);
  } catch {
    // gone: the work goes on without it, as it would have after a stale lock
  }
};

export const releaseLock = (file: string): void => {
  rmSync(file, { force: true });
};

// --- what learning keeps about one session: its marker, the names it wrote, and how many paid runs in a row failed ---
// A file of its own, so the worker never writes the state file the session's hooks write.

const learnFile = (session: unknown, env: Env): string => {
  if (!isSessionId(session)) {
    throw new Error("invalid session id");
  }
  return path.join(root(env), "state", `${session}.learn`);
};
const learnPath = (session: unknown, env: Env = process.env): string =>
  `${learnFile(session, env)}.json`;
export const lockPath = (session: unknown, env: Env = process.env): string =>
  `${learnFile(session, env)}.lock`;

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && typeof value === "number" && value >= 0;

const writtenEntry = (entry: unknown): Written[] => {
  const name = at(entry, "name");
  const result = at(entry, "result");
  if (typeof name !== "string" || typeof result !== "string") {
    return [];
  }
  return [{ name, result, at: String(at(entry, "at") ?? "") }];
};

export const readLearn = (
  session: unknown,
  env: Env = process.env
): LearnState => {
  // Read as far as it can be: the save rule reads this at every Stop, and a marker that is
  // not a byte count would leave the stretch unread for ever.
  try {
    const kept: unknown = JSON.parse(
      readFileSync(learnPath(session, env), "utf-8")
    );
    const offset = at(kept, "offset");
    const written = at(kept, "written");
    const tries = at(kept, "tries");
    const used = at(kept, "used");
    return {
      offset: isCount(offset) ? offset : 0,
      written: Array.isArray(written) ? written.flatMap(writtenEntry) : [],
      tries: isCount(tries) ? tries : 0,
      ...(Array.isArray(used)
        ? { used: used.filter((key) => typeof key === "string") }
        : {}),
    };
  } catch {
    return { offset: 0, written: [], tries: 0 };
  }
};

export const writeLearn = (
  session: unknown,
  data: LearnState,
  env: Env = process.env
): void => {
  writeAtomic(learnPath(session, env), JSON.stringify(data, null, 1));
};

// --- telling a person ---

// One small file for each skill a person has not been told about yet. rules/tell.ts reads and removes it.
export const noticesDir = (env: Env = process.env): string =>
  path.join(root(env), "learned-new");

// The session record's "Learned skills written" reads the first, and the person is told from the second.
export const noteWritten = (
  session: unknown,
  done: {
    readonly name: string;
    readonly result: string;
    readonly path: string;
  },
  place: Place,
  env: Env
): void => {
  const when = new Date().toISOString();
  const folder = path.dirname(done.path);
  // two repos can hold one name
  const repo =
    place === "project"
      ? `${createHash("sha256").update(folder).digest("hex").slice(0, 12)}-`
      : "";
  const kept = readLearn(session, env);
  writeLearn(
    session,
    {
      ...kept,
      written: [
        ...kept.written,
        { name: done.name, result: done.result, at: when },
      ],
    },
    env
  );
  mkdirSync(noticesDir(env), { recursive: true });
  try {
    // "fail if it exists": a skill nobody was told about is still new to them after an update.
    writeFileSync(
      path.join(noticesDir(env), `${place}-${repo}${done.name}.json`),
      JSON.stringify({
        name: done.name,
        result: done.result,
        place,
        path: folder,
        session,
        at: when,
      }),
      { flag: "wx" }
    );
  } catch (error) {
    if (at(error, "code") !== "EEXIST") {
      throw error;
    }
  }
};

// --- what a run keeps to ---

// The cap of one run, its two calls together, and of a calendar month (UTC), all runs together.
export const RUN_USD = 0.5;
const MONTH_USD = 20;

const DEFAULT_MODEL = "sonnet";
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]*$/u;

// The model of learning's tool-less runs, and of a lens run alone on the planted documents (RSI
// design 5.7): the person's choice when it is a model name, else sonnet.
export const learnModel = (env: Env = process.env): string => {
  const name =
    env.AGENTICDADDY_LEARN_MODEL ?? env.CLAUDE_PLUGIN_OPTION_LEARN_MODEL ?? "";
  return MODEL_NAME.test(name) ? name : DEFAULT_MODEL;
};

export const STARTED = "started";

// One line of the log, as JSON gave it: any object. Its fields are read as unknown.
export type LogEntry = UnknownRecord;

const isLogEntry = (value: unknown): value is LogEntry =>
  typeof value === "object" && value !== null;

// Every line of the log that can be read.
export const logLines = (env: Env): LogEntry[] => {
  // ponytail: reads the whole log, two lines a run and never trimmed. Read the tail when it passes a megabyte.
  let text: string;
  try {
    text = readFileSync(logPath(env), "utf-8");
  } catch {
    return [];
  }
  return text
    .trim()
    .split("\n")
    .flatMap((line) => {
      try {
        const entry: unknown = JSON.parse(line);
        return isLogEntry(entry) ? [entry] : [];
      } catch {
        return [];
      }
    });
};

// What each run came to. A run that only started has no result and no cost yet.
export const readLog = (env: Env = process.env): LogEntry[] =>
  logLines(env).filter((entry) => entry.result !== STARTED);

// What the runs among `lines` that are still going may spend. One that died says nothing more,
// so a line counts for as long as a lock does: longer than a worker can live.
export const held = (
  lines: readonly LogEntry[],
  all: readonly LogEntry[]
): number => {
  const ended = new Set(
    all.filter((entry) => entry.result !== STARTED).map((entry) => entry.run)
  );
  return (
    RUN_USD *
    lines.filter(
      (entry) =>
        entry.result === STARTED &&
        !ended.has(entry.run) &&
        Date.now() - Date.parse(String(entry.at)) < STALE_LOCK_MS
    ).length
  );
};

const costOf = (entry: LogEntry): number =>
  typeof entry.cost === "number" && Number.isFinite(entry.cost)
    ? entry.cost
    : 0;

export const spentThisMonth = (
  env: Env = process.env,
  lines: readonly LogEntry[] = readLog(env)
): number => {
  const month = new Date().toISOString().slice(0, 7);
  return lines
    .filter(
      (entry) =>
        String(entry.at).startsWith(month) &&
        typeof entry.cost === "number" &&
        Number.isFinite(entry.cost)
    )
    .reduce((sum, entry) => sum + costOf(entry), 0);
};

export const monthLimit = (env: Env = process.env): number => {
  const value =
    env.AGENTICDADDY_LEARN_MONTH ?? env.CLAUDE_PLUGIN_OPTION_LEARN_MONTH ?? "";
  return AMOUNT.test(value) ? Number(value) : MONTH_USD;
};

// Why one more run may not start, or ''. `ahead` are the lines whose runs go before it.
export const pastMonth = (
  env: Env,
  lines: readonly LogEntry[],
  ahead: readonly LogEntry[] = lines
): string => {
  const limit = monthLimit(env);
  return spentThisMonth(env, lines) + held(ahead, lines) + RUN_USD > limit
    ? `the next run could pass the limit of $${limit.toFixed(2)} a month`
    : "";
};
