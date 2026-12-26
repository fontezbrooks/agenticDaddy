// ad.ts plan new | status | abandon (plugin spec 6.2, 6.4, 11).
// plan new is the only way a plan file is written. It has no argument that approves a
// plan: a plan is approved by its size, by an unattended session, by the verb hook when a
// person types /ad:implement, or by the grant that hook sets when a person types /ad:task.
// A large plan is approved only by a typed /ad:implement, also when nobody is there.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

import { writeSignal } from "../../hooks/lib/ledger.ts";
import type { Reason } from "../../hooks/lib/ledger.ts";
import { judgeDocument } from "../../hooks/lib/panel-outcome.ts";
import { documentPath } from "../../hooks/lib/panel.ts";
import {
  parsePlan,
  validatePlan,
  plansDir,
  plansFor,
  planLine,
  setFront,
  isStale,
  SIZES,
} from "../../hooks/lib/plans.ts";
import type { PlanSummary, Task } from "../../hooks/lib/plans.ts";
import { textAt } from "../../hooks/lib/read.ts";
import { writeAtomic, update, sessionKind } from "../../hooks/lib/state.ts";
import type { SessionState } from "../../hooks/lib/state.ts";
import { reasonToRefuseCheck } from "../../hooks/rules/guard.ts";
import {
  context,
  findPlan,
  setActivePlan,
  refuse,
  oneLine,
  UsageError,
  EXIT,
} from "./context.ts";
import type { CommandContext } from "./context.ts";

const STATUS_CAP = 4000;
const SLUG_LENGTH = 50;
const DESIGN_LENGTH = 300;
const DAY_MS = 86_400_000;
const CUT = "\n[cut: read the plan file for the rest]";
const WAITING = "Waiting for approval: the person types /ad:implement.";
const NOBODY = [
  "A large plan waits for a person, and nobody is here. Stop now.",
  'Run: ad.ts note "stopped: a large plan waits for approval". Then end the run, and say where the plan is.',
  "The next session in this worktree shows the plan. To approve it, the person types /ad:implement there.",
].join("\n");

// A file name, or 0 for standard input.
const readText = (file: string | number): string => readFileSync(file, "utf-8");

const freeFile = (dir: string, title: string, date: string): string => {
  const slug =
    title
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/gu, "-")
      .replaceAll(/^-+|-+$/gu, "")
      .slice(0, SLUG_LENGTH) || "plan";
  for (let n = 1; ; n += 1) {
    const file = path.join(dir, `${date}-${slug}${n > 1 ? `-${n}` : ""}.md`);
    if (!existsSync(file)) {
      return file;
    }
  }
};

// A tick, a Red: line and a Done: line are evidence. Only red and done write them, after running the check.
const evidenceOf = (t: Task): string[] => [
  ...(t.done
    ? [
        `${t.id} is already ticked. A new plan starts with every box empty: "- [ ] ${t.id}".`,
      ]
    : []),
  ...(t.red
    ? [`${t.id} has a "Red:" line. Only ad.ts red writes one. Remove it.`]
    : []),
  ...(t.doneLine
    ? [`${t.id} has a "Done:" line. Only ad.ts done writes one. Remove it.`]
    : []),
];

// Who approves a plan of this size as it is written, or null for a draft. The order is size,
// then session kind, then the grant the verb hook set when a person typed /ad:task. The grant
// approves one standard plan, never a large one.
const approver = (
  size: string,
  isAttended: boolean,
  state: SessionState | null
): Reason | null => {
  let standardBy: Reason | null = null;
  if (!isAttended) {
    standardBy = "unattended";
  } else if (state?.taskGrant) {
    standardBy = "task";
  }
  const approvers = new Map<string, Reason | null>([
    ["small", "size"],
    ["standard", standardBy],
    ["large", null],
  ]);
  return approvers.get(size) ?? null;
};

// When the last task of a plan file was ticked, as milliseconds; 0 when none was.
const lastDone = (file: string): number =>
  Math.max(
    0,
    ...parsePlan(readText(file)).tasks.map(
      (t) => Date.parse(String(t.doneLine.split(" ")[0])) || 0
    )
  );

// A design named for a plan is looked at again for the panel's record (RSI design 5.2, Applied).
// The plan is written already: a store that can't be written to is not its failure.
const judgeDesign = (
  design: string | undefined,
  session: string | null
): void => {
  const document = design ? documentPath(design, process.cwd()) : undefined;
  if (document === undefined) {
    return;
  }
  try {
    judgeDocument(document, process.env, session);
  } catch (error) {
    console.error(`The panel's record was not updated: ${String(error)}`);
  }
};

const create = (args: string[]): number => {
  const ctx = context(args, {
    size: { type: "string" },
    design: { type: "string" },
  });
  const size = textAt(ctx.values, "size");
  const design = textAt(ctx.values, "design");
  if (size === undefined || !SIZES.includes(size)) {
    throw new UsageError(`plan new needs --size ${SIZES.join(", ")}.`);
  }
  const body = readText(0).replaceAll("\r\n", "\n").trim();
  if (body.startsWith("---")) {
    return refuse(
      "The body starts with front matter. Send the title, goal, constraints and tasks only: plan new writes the front matter. Nothing was written."
    );
  }
  const plan = parsePlan(body);
  const evidence = plan.tasks.flatMap(evidenceOf);
  // red and done refuse such a check too. Here the person hears it before they approve the plan.
  const unsafe = plan.tasks.flatMap((t) => {
    const reason = reasonToRefuseCheck(t.check, ctx.worktree, process.env);
    return reason ? [`${t.id}: ${reason}`] : [];
  });
  const problems = [...validatePlan(plan, size), ...evidence, ...unsafe];
  if (problems.length) {
    writeSignal(ctx.session, ctx.worktree, { event: "plan-refused" });
    return refuse(
      ...problems,
      "Nothing was written. Fix the body and run plan new again."
    );
  }

  const isAttended = sessionKind(ctx.state) === "attended";
  const by = approver(size, isAttended, ctx.state);
  const at = new Date().toISOString();
  const front = [
    "---",
    `status: ${by ? "approved" : "draft"}`,
    `approved:${by ? ` ${at}, by: ${by}` : ""}`,
    `size: ${size}`,
    `worktree: ${ctx.worktree}`,
    `branch: ${ctx.git?.branch ?? ""}`,
    `design: ${oneLine(design, DESIGN_LENGTH) || "none"}`,
    "---",
  ];
  // One plan waits per worktree: a bare /ad:implement must never approve a forgotten draft.
  // An approved plan written with nobody here leaves the draft: it waits for a person.
  if (isAttended || !by) {
    for (const old of plansFor(ctx.project, ctx.worktree).filter(
      (p) => p.status === "draft"
    )) {
      writeAtomic(
        old.file,
        setFront(readText(old.file), { status: "abandoned" })
      );
      writeSignal(ctx.session, ctx.worktree, {
        event: "plan-abandoned",
        plan: old.file,
        reason: "replaced",
      });
    }
  }
  // Used up before the plan is written: if the write fails, the cost is one more typed command.
  if (by === "task") {
    update(ctx.session, (s) => ({ ...s, taskGrant: null }));
  }
  const file = freeFile(plansDir(ctx.project), plan.title, at.slice(0, 10));
  writeAtomic(
    file,
    `${front.join("\n")}\n${body}\n${/^Rulings:/mu.test(body) ? "" : "\nRulings:\n"}`
  );
  setActivePlan(ctx, file);
  writeSignal(ctx.session, ctx.worktree, {
    event: "plan-written",
    plan: file,
    reason: by ?? "draft",
  });
  judgeDesign(design, ctx.session);
  console.log(
    `Plan written: ${file}\nStatus: ${by ? `approved, by: ${by}.` : `draft. ${isAttended ? WAITING : NOBODY}`}`
  );
  return EXIT.ok;
};

// The newest plan for this worktree that was finished in the last 24 hours. /ad:verify
// often runs in a fresh session right after the last task was ticked.
const justFinished = (ctx: CommandContext): PlanSummary | null =>
  plansFor(ctx.project, ctx.worktree)
    .filter((plan) => plan.status === "done")
    .map((plan) => ({ plan, at: lastDone(plan.file) }))
    .filter(({ at }) => Date.now() - at < DAY_MS)
    .toSorted((a, b) => b.at - a.at)[0]?.plan ?? null;

const lastLine = (plan: PlanSummary, ctx: CommandContext): string => {
  if (plan.status !== "draft") {
    return "";
  }
  if (isStale(plan)) {
    return "This draft is more than 7 days old, so /ad:implement will not approve it. Run /ad:plan to write a fresh one.";
  }
  return sessionKind(ctx.state) === "attended"
    ? WAITING
    : "Draft, not approved, and nobody is here to approve it. ad.ts done will refuse it. A person approves it by typing /ad:implement in this worktree.";
};

const render = (plan: PlanSummary, ctx: CommandContext): string => {
  const text = readText(plan.file);
  const parsed = parsePlan(text);
  const next = parsed.tasks.find((t) => !t.done);
  const head = [
    planLine(plan),
    `Approved: ${parsed.front.approved || "no"}`,
    `Size: ${parsed.front.size}. Worktree: ${parsed.front.worktree}. Branch: ${parsed.front.branch}. Design: ${parsed.front.design || "none"}.`,
    `# ${parsed.title}`,
    `Goal: ${parsed.goal}`,
    `Constraints:${/\n/u.test(parsed.constraints) ? "\n" : " "}${parsed.constraints}`,
    "Tasks:",
    ...parsed.tasks.map((t) => `- [${t.done ? "x" : " "}] ${t.id} ${t.title}`),
    ...(next
      ? ["Next task:", ...text.split("\n").slice(next.line, next.end)]
      : []),
    "Rulings:",
    ...(parsed.rulings.length
      ? parsed.rulings.map((ruling) => `- ${ruling}`)
      : ["- none"]),
  ].join("\n");
  const last = lastLine(plan, ctx);
  const tail = last ? `\n${last}` : "";
  const room = STATUS_CAP - tail.length - 1;
  return (
    (head.length > room ? `${head.slice(0, room - CUT.length)}${CUT}` : head) +
    tail
  );
};

// Always exits 0 when it can print: the implement skill opens with this output, and a
// non-zero exit would replace the skill's text with an error.
const status = (args: string[]): number => {
  const ctx = context(args);
  const named = textAt(ctx.values, "plan");
  const plan = findPlan(ctx) ?? (named ? null : justFinished(ctx));
  if (named && !plan) {
    return refuse(`No plan at ${named}.`);
  }
  if (!plan) {
    console.log("Plan: none");
    return EXIT.ok;
  }
  if (ctx.state && !ctx.state.activePlan) {
    setActivePlan(ctx, plan.file);
  }
  console.log(render(plan, ctx));
  return EXIT.ok;
};

const abandon = (args: string[]): number => {
  const ctx = context(args);
  const plan = findPlan(ctx);
  if (!plan) {
    return refuse("No plan to abandon.");
  }
  if (plan.status === "done") {
    return refuse(`The plan is done, so it is not abandoned: ${plan.file}`);
  }
  writeAtomic(
    plan.file,
    setFront(readText(plan.file), { status: "abandoned" })
  );
  if (ctx.state?.activePlan === plan.file) {
    setActivePlan(ctx, null);
  }
  writeSignal(ctx.session, ctx.worktree, {
    event: "plan-abandoned",
    plan: plan.file,
    reason: "command",
  });
  console.log(`Abandoned: ${plan.file}`);
  return EXIT.ok;
};

const SUBCOMMANDS = new Map<string, (args: string[]) => number>([
  ["new", create],
  ["status", status],
  ["abandon", abandon],
]);

const plan = (_name: string, [sub, ...args]: string[]): number => {
  const run = SUBCOMMANDS.get(sub ?? "");
  if (!run) {
    throw new UsageError(
      `Usage: ad.ts plan ${[...SUBCOMMANDS.keys()].join(" | ")}`
    );
  }
  return run(args);
};

export default plan;
