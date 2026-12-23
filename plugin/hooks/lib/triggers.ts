// The triggers of RSI increment 3 (design 3.2 step 2, 3.8, and 4 stages 4 to 7): pure functions that
// count ledger lines and say which proposal would be due. In observe nothing is proposed: the rule
// rules/triggers.ts writes one line to the observe log for each result.
//
// A result holds ids, hashes and counts only, never text a person typed, a model said or a tool
// returned. A check is named by a hash of its command, the way the ledger names a plan. The key
// names the evidence: the same evidence gives the same key on every later run, so a trigger is
// logged once for it.
import { createHash } from "node:crypto";

import { reasonToRefuseCheck } from "../rules/guard.ts";
import { hasAmpersandRedirect, isGrouped, standsAlone } from "./check-form.ts";
import type { Env } from "./flags.ts";
import { CHECK_LENGTH } from "./ledger.ts";
import type { LedgerLine } from "./ledger.ts";
import { maskCommand } from "./mask.ts";

export type TriggerUnit = "facts" | "skill";

export interface Fired {
  readonly unit: TriggerUnit;
  readonly trigger: string;
  readonly stage: number;
  readonly key: string;
  readonly counts: Readonly<Record<string, number>>;
  // a facts result only: the check, as checkName spells it. The observe log never holds it.
  readonly check?: string;
}

export interface TriggerContext {
  readonly now: number;
  readonly project: string;
  // the checks a person named in .agenticdaddy.json
  readonly named: readonly string[];
  // where guard reads a check, as it does for the check of a plan
  readonly worktree: string;
  readonly env: Env;
}

// Every trigger, in the order a count prints them: its unit, name and stage.
export const TRIGGERS: readonly (readonly [TriggerUnit, string, number])[] = [
  ["facts", "check-add", 4],
  ["facts", "check-remove", 4],
  ["skill", "done-runs", 5],
  ["skill", "fixes", 6],
  ["skill", "escape", 6],
  ["skill", "threads-fixed", 7],
  ["skill", "checks-fixed", 7],
];

// How far back a trigger looks (design 4, stage 4: "within 30 days").
export const WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;
// stage 4: "it passed in at least three sessions of the project"
const ADD_SESSIONS = 3;
// stage 4: "two runs in a row ended as never ran"
const REMOVE_RUNS = 2;
// stage 5: "a task that needed three or more done runs and then passed"
const DONE_RUNS = 3;
// stage 6 A: "two or more failed fixes"
const FAILED_FIXES = 2;
// The ids a key may hold, in the form the ledger writes them (lib/ledger.ts).
const PLAN_ID = /^[0-9a-f]{12}$/u;
const TASK_ID = /^T\d{1,4}$/u;
const COMMIT_ID = /^[0-9a-f]{7,40}$/u;
const ID_LENGTH = 12;
// /ad:pr hands over a commit as 10 characters for threads and in full for checks: the triggers
// compare and key it by the first 7, the shortest id the ledger takes.
const COMMIT_KEY_LENGTH = 7;
const RUN_EVENTS: ReadonlySet<string> = new Set([
  "check",
  "done",
  "red-recorded",
  "red-refused",
]);

const hashOf = (...parts: readonly string[]): string =>
  createHash("sha256")
    .update(parts.join("\0"))
    .digest("hex")
    .slice(0, ID_LENGTH);

// A space or a tab. A newline is not one: it ends a command, as ; does.
const SPACE = /[ \t]/u;

// Runs of spaces and tabs outside quotes become one space; inside single or double quotes they stay,
// because the shell passes them on. A newline stays as written. A backslash outside single quotes
// escapes the next character, so an escaped space is part of a word and folds nothing after it.
const foldSpaces = (command: string): string => {
  let out = "";
  let quote: string | null = null;
  // Where the last separator space ends in `out`: only a space right after it folds.
  let separatorEnd = -1;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command.charAt(i);
    if (ch === "\\" && quote !== "'") {
      out += ch + command.charAt(i + 1);
      i += 1;
    } else if (quote !== null) {
      quote = ch === quote ? null : quote;
      out += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
    } else if (!SPACE.test(ch)) {
      out += ch;
    } else if (separatorEnd !== out.length) {
      out += " ";
      separatorEnd = out.length;
    }
  }
  return out.trim();
};

// One spelling for one check: masked as the ledger keeps it, and spaces folded outside quotes.
export const checkName = (command: string): string =>
  foldSpaces(maskCommand(command).trim());

const isPass = (l: LedgerLine): boolean => l.exit === 0;

// A run that failed on its result: not one that never ran its test or did not finish.
const isFail = (l: LedgerLine): boolean =>
  typeof l.exit === "number" && l.exit !== 0 && l.reason !== "never-ran";

// The name of the check a line ran, or null. The ledger keeps the first CHECK_LENGTH characters of a
// check: one that long may have been cut, so two checks that share that part are not told apart and
// the whole command is lost. A cut check is no evidence for a check fact.
const runName = (l: LedgerLine): string | null =>
  RUN_EVENTS.has(l.event) &&
  typeof l.check === "string" &&
  l.check.length < CHECK_LENGTH
    ? checkName(l.check)
    : null;

// Is the line a run of the check with this name.
export const isRunOf = (l: LedgerLine, name: string): boolean =>
  runName(l) === name;

// The runs of each check, in the order they were written.
const runsByCheck = (
  lines: readonly LedgerLine[]
): Map<string, LedgerLine[]> => {
  const runs = new Map<string, LedgerLine[]>();
  for (const l of lines) {
    const name = runName(l);
    if (name !== null) {
      runs.set(name, [...(runs.get(name) ?? []), l]);
    }
  }
  return runs;
};

// In one session: a failed run of the check, then an edit, then a passed run. The sessions where
// that happened.
const failedThenPassed = (
  lines: readonly LedgerLine[],
  name: string
): Set<string> => {
  const step = new Map<string, "failed" | "edited">();
  const found = new Set<string>();
  for (const l of lines) {
    const isRun = runName(l) === name;
    const now = step.get(l.session);
    if (isRun && isFail(l)) {
      step.set(l.session, "failed");
    } else if (l.event === "edit" && now === "failed") {
      step.set(l.session, "edited");
    } else if (isRun && isPass(l) && now === "edited") {
      found.add(l.session);
    }
  }
  return found;
};

// The add rule of stage 4, on its counts: passed in at least three sessions, and in one session a
// failed run, then an edit, then a passed run. The writer and the gate count it the same way.
export const meetsAddRule = (
  lines: readonly LedgerLine[],
  name: string
): boolean =>
  new Set(
    lines.filter((l) => isRunOf(l, name) && isPass(l)).map((l) => l.session)
  ).size >= ADD_SESSIONS && failedThenPassed(lines, name).size > 0;

// The remove rule of stage 4 for a kept fact: its last two runs ended as never ran. An older streak
// that a later run broke does not count.
export const meetsRemoveRule = (
  lines: readonly LedgerLine[],
  name: string
): boolean => {
  const last = lines.filter((l) => isRunOf(l, name)).slice(-REMOVE_RUNS);
  return (
    last.length === REMOVE_RUNS && last.every((l) => l.reason === "never-ran")
  );
};

// Check 4 of the gate for a check fact: guard accepts it as a plan's check, and it stands alone.
const isProvingForm = (name: string, ctx: TriggerContext): boolean =>
  !isGrouped(name) &&
  !hasAmpersandRedirect(name) &&
  standsAlone(name) &&
  reasonToRefuseCheck(name, ctx.worktree, ctx.env) === null;

const checkAdd = (
  lines: readonly LedgerLine[],
  name: string,
  runs: readonly LedgerLine[],
  ctx: TriggerContext
): Fired[] => {
  const passes = runs.filter(isPass);
  const sessions = new Set(passes.map((l) => l.session));
  if (sessions.size < ADD_SESSIONS) {
    return [];
  }
  const proven = failedThenPassed(lines, name);
  if (proven.size === 0 || !isProvingForm(name, ctx)) {
    return [];
  }
  return [
    {
      unit: "facts",
      trigger: "check-add",
      stage: 4,
      key: `check-add:${hashOf(ctx.project, name)}`,
      counts: {
        sessions: sessions.size,
        passes: passes.length,
        failsThenPassed: proven.size,
      },
      check: name,
    },
  ];
};

// Each streak of runs in a row that never ran, two long or more: one result, keyed by where it starts.
const checkRemove = (
  name: string,
  runs: readonly LedgerLine[],
  ctx: TriggerContext
): Fired[] => {
  const out: Fired[] = [];
  let first: LedgerLine | null = null;
  let count = 0;
  const close = (): void => {
    if (first && count >= REMOVE_RUNS) {
      out.push({
        unit: "facts",
        trigger: "check-remove",
        stage: 4,
        key: `check-remove:${hashOf(ctx.project, name)}:${hashOf(first.session, first.at)}`,
        counts: { neverRan: count },
        check: name,
      });
    }
    first = null;
    count = 0;
  };
  for (const l of runs) {
    if (l.reason === "never-ran") {
      first ??= l;
      count += 1;
    } else {
      close();
    }
  }
  close();
  return out;
};

const checkFacts = (
  lines: readonly LedgerLine[],
  ctx: TriggerContext
): Fired[] => {
  const named = new Set(ctx.named.map(checkName));
  return [...runsByCheck(lines)]
    .filter(([name]) => !named.has(name))
    .flatMap(([name, runs]) => [
      ...checkAdd(lines, name, runs, ctx),
      ...checkRemove(name, runs, ctx),
    ]);
};

// A passing check: through the Bash tool, or the check of a plan's task.
const isPassingCheck = (l: LedgerLine): boolean =>
  (l.event === "check" || l.event === "done") && l.exit === 0;

// The lines of each session, in the order they were written.
const bySession = (lines: readonly LedgerLine[]): LedgerLine[][] => {
  const sessions = new Map<string, LedgerLine[]>();
  for (const l of lines) {
    sessions.set(l.session, [...(sessions.get(l.session) ?? []), l]);
  }
  return [...sessions.values()];
};

// Stage 5: a task whose first passing done is its third run or later.
const doneRuns = (lines: readonly LedgerLine[]): Fired[] => {
  const tasks = new Map<string, LedgerLine[]>();
  for (const l of lines) {
    if (
      l.event === "done" &&
      PLAN_ID.test(l.plan ?? "") &&
      TASK_ID.test(l.task ?? "")
    ) {
      const key = `${l.plan}:${l.task}`;
      tasks.set(key, [...(tasks.get(key) ?? []), l]);
    }
  }
  return [...tasks].flatMap(([key, runs]) => {
    const first = runs.findIndex(isPass);
    return first + 1 >= DONE_RUNS
      ? [
          {
            unit: "skill" as const,
            trigger: "done-runs",
            stage: 5,
            key: `done-runs:${key}`,
            counts: { runs: first + 1, failed: first },
          },
        ]
      : [];
  });
};

// Stage 6 A: in one session two or more failed fixes, then a passing check. A passing check ends
// the stretch, whatever came before it.
const fixes = (lines: readonly LedgerLine[]): Fired[] =>
  bySession(lines).flatMap((own) => {
    const out: Fired[] = [];
    let first: LedgerLine | null = null;
    let count = 0;
    for (const l of own) {
      if (l.event === "fix-failed") {
        first ??= l;
        count += 1;
      } else if (isPassingCheck(l)) {
        if (first && count >= FAILED_FIXES) {
          out.push({
            unit: "skill",
            trigger: "fixes",
            stage: 6,
            key: `fixes:${hashOf(first.session, first.at)}`,
            counts: { fixes: count },
          });
        }
        first = null;
        count = 0;
      }
    }
    return out;
  });

const commitOf = (l: LedgerLine): string =>
  String(l.commit).slice(0, COMMIT_KEY_LENGTH);

const isThreadsLine = (l: LedgerLine): boolean =>
  l.event === "review-threads" && COMMIT_ID.test(l.commit ?? "");

// The threads of each commit: /ad:pr reports the same counts each round, so a commit and a
// reviewer count once, at the highest, as ad.ts score counts them.
const threadsByCommit = (
  lines: readonly LedgerLine[]
): Map<string, Map<string, number>> => {
  const commits = new Map<string, Map<string, number>>();
  for (const l of lines.filter(isThreadsLine)) {
    const commit = commitOf(l);
    const reviewers = commits.get(commit) ?? new Map<string, number>();
    const reviewer = l.reviewer ?? "";
    reviewers.set(
      reviewer,
      Math.max(l.threads ?? 0, reviewers.get(reviewer) ?? 0)
    );
    commits.set(commit, reviewers);
  }
  return commits;
};

const sum = (values: Iterable<number>): number =>
  [...values].reduce((all, n) => all + n, 0);

const isRedChecksLine = (l: LedgerLine): boolean =>
  l.event === "ci-checks" && COMMIT_ID.test(l.commit ?? "");

// The failed CI checks of each commit, at the highest count /ad:pr reported.
const redChecksByCommit = (
  lines: readonly LedgerLine[]
): Map<string, number> => {
  const commits = new Map<string, number>();
  for (const l of lines.filter(isRedChecksLine)) {
    const commit = commitOf(l);
    commits.set(commit, Math.max(l.failed ?? 0, commits.get(commit) ?? 0));
  }
  return commits;
};

// Was the commit caught: a line with review threads or with failed checks on it.
const isCaught = (l: LedgerLine, commit: string): boolean =>
  ((isThreadsLine(l) && (l.threads ?? 0) > 0) ||
    (isRedChecksLine(l) && (l.failed ?? 0) > 0)) &&
  commitOf(l) === commit;

// The key of a commit's evidence. A fork and its upstream share commits: the project keeps them apart.
const commitKey = (trigger: string, project: string, commit: string): string =>
  `${trigger}:${hashOf(project, commit)}`;

// Stage 6 B: an escape. A commit got review threads or a red CI check, after a check had passed in
// the project.
const escapes = (lines: readonly LedgerLine[], project: string): Fired[] => {
  const threads = threadsByCommit(lines);
  const red = redChecksByCommit(lines);
  return [...new Set([...threads.keys(), ...red.keys()])].flatMap((commit) => {
    const reviewers = threads.get(commit) ?? new Map<string, number>();
    const counts = {
      threads: sum(reviewers.values()),
      reviewers: [...reviewers.values()].filter((n) => n > 0).length,
      failedChecks: red.get(commit) ?? 0,
    };
    const firstCaught = lines.findIndex((l) => isCaught(l, commit));
    const passedBefore = lines.slice(0, firstCaught).some(isPassingCheck);
    return firstCaught > 0 && passedBefore
      ? [
          {
            unit: "skill" as const,
            trigger: "escape",
            stage: 6,
            key: commitKey("escape", project, commit),
            counts,
          },
        ]
      : [];
  });
};

// Stage 7: something caught a commit (a line `caught` counts above 0), then in the
// same session an edit, and after it a passing check. One result for each commit. Each
// source (`source` of a line) counts once, at its highest, and the sources add up.
const fixedAfter = (
  lines: readonly LedgerLine[],
  project: string,
  trigger: string,
  caught: (l: LedgerLine) => number,
  source: (l: LedgerLine) => string,
  field: string
): Fired[] => {
  const found = new Map<string, Fired>();
  for (const own of bySession(lines)) {
    const open = new Map<string, Map<string, number>>();
    const edited = new Set<string>();
    for (const l of own) {
      const count = caught(l);
      if (count > 0) {
        const commit = commitOf(l);
        const sources = open.get(commit) ?? new Map<string, number>();
        const from = source(l);
        sources.set(from, Math.max(count, sources.get(from) ?? 0));
        open.set(commit, sources);
      } else if (l.event === "edit") {
        for (const commit of open.keys()) {
          edited.add(commit);
        }
      } else if (isPassingCheck(l)) {
        for (const commit of edited) {
          found.set(commit, {
            unit: "skill",
            trigger,
            stage: 7,
            key: commitKey(trigger, project, commit),
            counts: { [field]: sum(open.get(commit)?.values() ?? []) },
          });
          open.delete(commit);
        }
        edited.clear();
      }
    }
  }
  return [...found.values()];
};

const threadsFixed = (lines: readonly LedgerLine[], project: string): Fired[] =>
  fixedAfter(
    lines,
    project,
    "threads-fixed",
    (l) => (isThreadsLine(l) ? (l.threads ?? 0) : 0),
    (l) => l.reviewer ?? "",
    "threads"
  );

// A commit's CI checks are one snapshot each round, not one per source: the highest count only.
const checksFixed = (lines: readonly LedgerLine[], project: string): Fired[] =>
  fixedAfter(
    lines,
    project,
    "checks-fixed",
    (l) => (isRedChecksLine(l) ? (l.failed ?? 0) : 0),
    () => "",
    "failedChecks"
  );

// The lines of the project from the last 30 days, in the order they were written.
const inWindow = (
  lines: readonly LedgerLine[],
  ctx: TriggerContext
): LedgerLine[] => {
  const since = ctx.now - WINDOW_DAYS * DAY_MS;
  return lines.filter(
    (l) => l.project === ctx.project && Date.parse(l.at) >= since
  );
};

// Every trigger whose rule the lines meet, one result for each piece of evidence.
export const fired = (
  lines: readonly LedgerLine[],
  ctx: TriggerContext
): Fired[] => {
  const recent = inWindow(lines, ctx);
  return [
    ...checkFacts(recent, ctx),
    ...doneRuns(recent),
    ...fixes(recent),
    ...escapes(recent, ctx.project),
    ...threadsFixed(recent, ctx.project),
    ...checksFixed(recent, ctx.project),
  ];
};
