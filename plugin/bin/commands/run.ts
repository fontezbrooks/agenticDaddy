// ad.ts red <task> and ad.ts done <task>: the two hard checks (plugin spec 6.5, 6.7).
// A box is ticked only here, after this script ran the task's check and it exited 0.
// A new test is ticked only after `red` recorded that it failed before the change.
// Neither command has a timer: the Bash tool's timeout ends a hung check, and that kills
// this process before it writes anything.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { recordCheck } from "../../hooks/lib/checks.ts";
import {
  defaultBranch,
  dueLine,
  headOf,
  mapPlace,
} from "../../hooks/lib/index-map.ts";
import { writeSignal } from "../../hooks/lib/ledger.ts";
import type { Signal } from "../../hooks/lib/ledger.ts";
import { parsePlan, setFront } from "../../hooks/lib/plans.ts";
import type { PlanSummary } from "../../hooks/lib/plans.ts";
import { textAt } from "../../hooks/lib/read.ts";
import { branchName, update, writeAtomic } from "../../hooks/lib/state.ts";
import { reasonToRefuseCheck } from "../../hooks/rules/guard.ts";
import {
  context,
  findPlan,
  refuse,
  oneLine,
  UsageError,
  EXIT,
} from "./context.ts";
import type { CommandContext } from "./context.ts";
import { reasonNotRed, failingLines } from "./failure.ts";

const LAST_LINE_LENGTH = 200;
const MAX_OUTPUT = 64 * 1024 * 1024;

// What a check did. exit is null when the check did not finish (a signal, or it never started).
interface CheckResult {
  readonly exit: number | null;
  readonly last: string;
  readonly output: string;
  readonly why: string;
}

// Runs the check with sh in the plan's worktree, prints all of its output, and returns
// { exit, last, output }. exit is null when the check did not finish (a signal, or it never started).
const runCheck = (command: string, cwd: string): CheckResult => {
  const r = spawnSync("sh", ["-c", `exec 2>&1\n${command}`], {
    cwd,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: MAX_OUTPUT,
  });
  const output = r.stdout ?? "";
  process.stdout.write(
    output.endsWith("\n") || output === "" ? output : `${output}\n`
  );
  const last =
    output
      .split("\n")
      .map((line) => line.trim())
      .findLast((line) => line !== "") ?? "";
  return {
    exit: r.error ? null : r.status,
    last: oneLine(last, LAST_LINE_LENGTH),
    output,
    why: r.error?.message ?? (r.signal ? `signal ${r.signal}` : ""),
  };
};

// The plan text with one line set under a task, replacing an older line with the same
// label. Nothing else in the text changes, except the tick when `tick` is set.
const withLine = (
  text: string,
  id: string,
  label: string,
  value: string,
  tick = false
): string => {
  const lines = text.split("\n");
  const task = parsePlan(text).tasks.find((t) => t.id === id);
  if (!task) {
    throw new Error(
      `the plan has no task ${id} to write a ${label} line under`
    );
  }
  const sameLabel = new RegExp(`^\\s+${label}:`, "u");
  const block = lines
    .slice(task.line, task.end)
    .filter((line) => !sameLabel.test(line))
    .map((line, i) =>
      tick && i === 0 ? line.replace(/^- \[ \]/u, "- [x]") : line
    );
  return [
    ...lines.slice(0, task.line),
    ...block,
    `  ${label}: ${value}`.trimEnd(),
    ...lines.slice(task.end),
  ].join("\n");
};

// Writes the ledger line of one run of a task's check: the plan and the task are filled in.
type Say = (signal: Omit<Signal, "plan" | "task">) => void;

// A red run ends a stretch of edits, as a recorded check does (lib/checks.ts): the edit that makes
// the test pass then writes an edit line to the ledger. Its exit is not the session's check result,
// so lastCheck and unverified stay as they are. A session id that is none, or a state that can't be
// written, loses only that line.
const endEditStretch = (session: unknown): void => {
  try {
    update(session, (s) => ({ ...s, isEditLogged: false }));
  } catch {
    // the red run goes on: the ledger misses one edit line
  }
};

const red = (
  plan: PlanSummary,
  id: string,
  result: CheckResult,
  catches: string,
  say: Say
): number => {
  const recorded = `nothing is recorded for ${id}`;
  if (result.exit === null) {
    say({ event: "red-refused", exit: null, reason: "did-not-finish" });
    return refuse(`The check did not finish (${result.why}), so ${recorded}.`);
  }
  if (result.exit === 0) {
    say({ event: "red-refused", exit: 0, reason: "passes" });
    return refuse(
      `The check passes before the change, so this test catches nothing yet, and ${recorded}.`
    );
  }
  const why = reasonNotRed(result.exit, result.output);
  if (why) {
    say({ event: "red-refused", exit: result.exit, reason: "never-ran" });
    return refuse(
      oneLine(why, LAST_LINE_LENGTH * 2),
      `That is no failing test, so ${recorded}. The test has to run and fail on its result.`,
      "When it needs a file or a function that does not exist yet, add it empty first. Then run red again."
    );
  }
  const failing = failingLines(result.output).map((line) =>
    oneLine(line, LAST_LINE_LENGTH)
  );
  const at = new Date().toISOString();
  writeAtomic(
    plan.file,
    withLine(
      readFileSync(plan.file, "utf-8"),
      id,
      "Red",
      `${at} exit ${result.exit} ${failing[0] ?? ""}`
    )
  );
  say({ event: "red-recorded", exit: result.exit });
  console.log(
    [
      `Red recorded for ${id}: the check exited ${result.exit}. What failed:`,
      ...(failing.length
        ? failing
        : [`nothing was printed (exit ${result.exit})`]
      ).map((line) => `  ${line}`),
      `Catches: ${catches}`,
      `If these lines are not that break, the test fails for another reason: fix the test and run ad.ts red ${id} again.`,
      `If they are, make the change, then run: ad.ts done ${id}`,
    ].join("\n")
  );
  return EXIT.ok;
};

// A major task (spec "Index on first run", Q6): a standard or large plan done on the default branch.
const MAJOR: ReadonlySet<string> = new Set(["standard", "large"]);

// After a major task the map of the repository is due: the next first prompt asks for it again.
// The tick stands when the mark can't be written; the look finds a stale map later.
const markMajor = (plan: PlanSummary): void => {
  const place = MAJOR.has(plan.size) ? mapPlace(plan.worktree) : null;
  if (place === null || branchName(plan.worktree) !== defaultBranch(place)) {
    return;
  }
  try {
    const why = `a ${plan.size} plan was done`;
    // The worktree's HEAD holds the finished work; origin's branch may not have it yet.
    writeAtomic(place.due, dueLine(why, headOf(place) ?? ""));
  } catch (error) {
    console.error(`No due mark for the map: ${String(error)}`);
  }
};

const done = (
  plan: PlanSummary,
  id: string,
  result: CheckResult,
  ctx: CommandContext,
  check: string,
  say: Say
): number => {
  if (ctx.session) {
    recordCheck(ctx.session, check, result.exit ?? 1);
  }
  say({
    event: "done",
    exit: result.exit,
    check,
    ...(result.exit === null ? { reason: "did-not-finish" } : {}),
  });
  if (result.exit !== 0) {
    console.error(
      `${id} is not ticked: its check ${result.exit === null ? `did not finish (${result.why})` : `exited ${result.exit}`}. Fix the cause and run ad.ts done ${id} again.`
    );
    return result.exit ?? EXIT.refused;
  }
  const at = new Date().toISOString();
  const ticked = withLine(
    readFileSync(plan.file, "utf-8"),
    id,
    "Done",
    `${at} exit 0 ${result.last}`,
    true
  );
  const next = parsePlan(ticked).tasks.find((t) => !t.done);
  writeAtomic(plan.file, next ? ticked : setFront(ticked, { status: "done" }));
  if (!next) {
    say({ event: "plan-done" });
    markMajor(plan);
  }
  console.log(
    next
      ? `${id} done. Next: ${next.id} ${next.title}`
      : `${id} done. Every task is ticked, so the plan is done. Next: /ad:verify`
  );
  return EXIT.ok;
};

const run = (name: string, args: string[]): number => {
  const ctx = context(args);
  const id = ctx.positionals[0]?.toUpperCase() ?? "";
  if (!/^T\d+$/u.test(id)) {
    throw new UsageError(
      `Usage: ad.ts ${name} <task>, for example: ad.ts ${name} T1`
    );
  }
  const plan = findPlan(ctx);
  const named = textAt(ctx.values, "plan");
  if (!plan) {
    return refuse(
      named
        ? `No plan at ${named}.`
        : "No plan for this worktree. Write one with ad.ts plan new."
    );
  }
  const task = parsePlan(readFileSync(plan.file, "utf-8")).tasks.find(
    (t) => t.id === id
  );
  if (!task) {
    return refuse(`No task ${id} in ${plan.file}.`);
  }
  if (plan.status === "draft") {
    return refuse(
      `The plan is a draft, so nothing is run or ticked. A person approves it by typing /ad:implement. Plan: ${plan.file}`
    );
  }
  if (plan.status !== "approved") {
    return refuse(
      `The plan is ${plan.status || "not approved"}, so nothing is run or ticked. Plan: ${plan.file}`
    );
  }
  if (task.done) {
    return refuse(`${id} is already ticked.`);
  }
  if (name === "done" && task.test === "new" && !task.red) {
    return refuse(
      `${id} is "Test: new" and has no failing run on record. Write the test first, then run: ad.ts red ${id}`
    );
  }
  const unsafe = reasonToRefuseCheck(task.check, plan.worktree, process.env);
  if (unsafe) {
    return refuse(
      `${id}: ${unsafe}`,
      `The check was not run. Plan: ${plan.file}`
    );
  }
  const result = runCheck(task.check, plan.worktree);
  const say: Say = (signal) =>
    writeSignal(ctx.session, ctx.worktree, {
      ...signal,
      plan: plan.file,
      task: id,
    });
  if (name === "red") {
    endEditStretch(ctx.session);
  }
  return name === "red"
    ? red(plan, id, result, task.catches, (signal) =>
        say({ ...signal, check: task.check })
      )
    : done(plan, id, result, ctx, task.check, say);
};

export default run;
