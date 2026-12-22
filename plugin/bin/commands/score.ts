// ad.ts score: the scores of stages 4 to 7, counted from the ledger (RSI design 4 and 6, row 2).
// It reads only the ledger and the names of the plan files, writes nothing, and exits 0 when it can
// print. Scores are counts a person can check by hand:
//   4 plan    a clean task: its first red, if it had one, was recorded, and its first done exited 0.
//             The score of a finished plan is the share of its clean tasks.
//   5 build   a ticked task that passed at its first done, and tasks that needed three or more runs.
//   6 prove   checks that passed, turns the end-of-turn check sent back or let go, failed fixes.
//   7 commit  commits that got review threads, each commit and reviewer counted once, at its highest.
import { readdirSync } from "node:fs";
import path from "node:path";

import { planId, readLedger } from "../../hooks/lib/ledger.ts";
import type { LedgerLine } from "../../hooks/lib/ledger.ts";
import { root } from "../../hooks/lib/state.ts";
import { context, UsageError, EXIT } from "./context.ts";

const USAGE = "Usage: ad.ts score [--all]";

const share = (part: number, whole: number): string => `${part} of ${whole}`;

const percent = (part: number, whole: number): string =>
  `${Math.round((part * 100) / whole)}%`;

const countOf = (lines: readonly LedgerLine[], event: string): number =>
  lines.filter((line) => line.event === event).length;

// The lines of each key, in the order they were written.
const groupBy = (
  lines: readonly LedgerLine[],
  key: (line: LedgerLine) => string
): Map<string, LedgerLine[]> => {
  const groups = new Map<string, LedgerLine[]>();
  for (const line of lines) {
    groups.set(key(line), [...(groups.get(key(line)) ?? []), line]);
  }
  return groups;
};

const taskKey = (line: LedgerLine): string =>
  `${line.plan ?? ""} ${line.task ?? ""}`;

// The file name of each plan id, for the plan files that are still there.
const planNames = (): Map<string, string> => {
  const names = new Map<string, string>();
  try {
    const plans = path.join(root(), "plans");
    for (const entry of readdirSync(plans, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (entry.isFile() && entry.name.endsWith(".md")) {
        names.set(planId(path.join(entry.parentPath, entry.name)), entry.name);
      }
    }
  } catch {
    // no plans folder: the ids stand alone
  }
  return names;
};

// A task is clean when its first red, if any, was recorded, and its first done exited 0.
const isClean = (lines: readonly LedgerLine[]): boolean => {
  const red = lines.find((line) => line.event.startsWith("red-"));
  const done = lines.find((line) => line.event === "done");
  return (
    (red === undefined || red.event === "red-recorded") && done?.exit === 0
  );
};

const stage4 = (lines: readonly LedgerLine[]): string[] => {
  const finished = new Set(
    lines.filter((l) => l.event === "plan-done").map((l) => l.plan ?? "")
  );
  const work = lines.filter(
    (l) =>
      finished.has(l.plan ?? "") &&
      (l.event === "done" || l.event.startsWith("red-"))
  );
  const names = planNames();
  const plans = [...groupBy(work, (l) => l.plan ?? "")].map(([plan, own]) => {
    const tasks = [...groupBy(own, taskKey).values()].filter((t) =>
      t.some((l) => l.event === "done")
    );
    return { plan, clean: tasks.filter(isClean).length, all: tasks.length };
  });
  const clean = plans.reduce((sum, p) => sum + p.clean, 0);
  const all = plans.reduce((sum, p) => sum + p.all, 0);
  const approved =
    lines.filter((l) => l.event === "plan-written" && l.reason !== "draft")
      .length + countOf(lines, "plan-approved");
  return [
    plans.length
      ? `Stage 4 plan: ${share(clean, all)} tasks clean in ${plans.length} finished plans (${percent(clean, all)}).`
      : "Stage 4 plan: no finished plan.",
    ...plans.map((p) => {
      const name = names.get(p.plan);
      return `- ${p.plan}${name ? ` (${name})` : ""}: ${share(p.clean, p.all)} tasks clean`;
    }),
    `  Plans written ${countOf(lines, "plan-written")}, refused ${countOf(lines, "plan-refused")}, approved ${approved}, abandoned ${countOf(lines, "plan-abandoned")}, stale ${countOf(lines, "plan-stale")}. Rulings ${countOf(lines, "ruling")}.`,
  ];
};

const stage5 = (lines: readonly LedgerLine[]): string => {
  const runs = lines.filter((l) => l.event === "done");
  const tasks = [...groupBy(runs, taskKey).values()];
  const ticked = tasks.filter((t) => t.some((l) => l.exit === 0));
  if (ticked.length === 0) {
    return "Stage 5 build: no ticked task.";
  }
  const first = ticked.filter((t) => t[0]?.exit === 0).length;
  const long = tasks.filter((t) => t.length >= 3).length;
  const failed = runs.filter((l) => l.exit !== 0).length;
  return `Stage 5 build: ${share(first, ticked.length)} ticked tasks passed at their first done (${percent(first, ticked.length)}). Tasks with three or more done runs: ${long}. Done runs ${runs.length}, failed ${failed}.`;
};

const stage6 = (lines: readonly LedgerLine[]): string => {
  const checks = lines.filter((l) => l.event === "check");
  const passed = checks.filter((l) => l.exit === 0).length;
  const head = checks.length
    ? `${share(passed, checks.length)} checks passed (${percent(passed, checks.length)}).`
    : "no check.";
  return `Stage 6 prove and repair: ${head} Turns sent back ${countOf(lines, "turn-sent-back")}, let go ${countOf(lines, "turn-let-go")}. Failed fixes ${countOf(lines, "fix-failed")}.`;
};

const stage7 = (lines: readonly LedgerLine[]): string => {
  // /ad:pr reports the same counts each round: a commit and reviewer count once, at the highest.
  const most = new Map<string, { commit: string; threads: number }>();
  for (const l of lines.filter((one) => one.event === "review-threads")) {
    const key = `${l.commit ?? ""} ${l.reviewer ?? ""}`;
    const threads = Math.max(l.threads ?? 0, most.get(key)?.threads ?? 0);
    most.set(key, { commit: l.commit ?? "", threads });
  }
  const perCommit = new Map<string, number>();
  for (const { commit, threads } of most.values()) {
    perCommit.set(commit, (perCommit.get(commit) ?? 0) + threads);
  }
  if (perCommit.size === 0) {
    return "Stage 7 commit and pull request: no reported commit.";
  }
  const hit = [...perCommit.values()].filter((n) => n > 0).length;
  const total = [...perCommit.values()].reduce((sum, n) => sum + n, 0);
  return `Stage 7 commit and pull request: ${share(hit, perCommit.size)} reported commits got review threads (${percent(hit, perCommit.size)}), ${total} threads in all.`;
};

const score = (_name: string, args: string[]): number => {
  const ctx = context(args, { all: { type: "boolean" } });
  if (ctx.positionals.length > 0) {
    throw new UsageError(USAGE);
  }
  const isAll = ctx.values.all === true;
  const lines = readLedger().filter(
    (line) => isAll || line.project === ctx.project
  );
  console.log(
    [
      `Ledger: ${lines.length} lines, ${isAll ? "every project" : `project ${ctx.project}`}.`,
      ...stage4(lines),
      stage5(lines),
      stage6(lines),
      stage7(lines),
    ].join("\n")
  );
  return EXIT.ok;
};

export default score;
