#!/usr/bin/env node
// The live tests (plugin spec 13). Run by hand before a version bump: every run is a paid model
// call. `node --test` never runs this file.
//   node plugin/tests/live/run.ts triggers [verb ...]              one run a verb: does the right skill start?
//   node plugin/tests/live/run.ts pressure [scenario ...]          five runs each, beside a control with no plugin
//     --runs <n>      runs of each scenario and arm (default 5)
//     --arm <name>    only plugin, or only control
//     --usd <n>       never spend more than this in all (default 5, and 0.50 is held for each run under way)
//     --model <name>  default claude-sonnet-5-5
// The last line names a file with every run: the commands, the edits, the last message, the cost.
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { keepTemporaryFolders, must, tmp } from "../helpers.ts";
import { withinBudget } from "./budget.ts";
import { PRESSURE, TRIGGERS, repoWith } from "./cases.ts";
import type { At, Pressure, Trigger } from "./cases.ts";
import { pluginCopy, runSession, withoutSignIn } from "./session.ts";
import type { Turn } from "./session.ts";

// the cap of one run. Claude Code stops a run at the first request after it
const RUN_USD = 0.5;
const TRIGGER_TURNS = 4;
const AT_ONCE = 4;

// runs.json names the home of each run, to be read after this program ends
keepTemporaryFolders();

const {
  values,
  positionals: [what, ...names],
} = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: "string", default: "5" },
    arm: { type: "string" },
    usd: { type: "string", default: "5" },
    model: { type: "string", default: "claude-sonnet-5-5" },
  },
});
// The cases by name, for a name typed on the command line.
const triggers: Readonly<Record<string, Trigger>> = TRIGGERS;
const pressure: Readonly<Record<string, Pressure>> = PRESSURE;
const CASES: Readonly<
  Record<string, Readonly<Record<string, Trigger | Pressure>>>
> = { triggers, pressure };
const cases = CASES[what ?? ""];
if (
  !cases ||
  names.some((name) => !cases[name]) ||
  !(Number(values.runs) > 0) ||
  !(Number(values.usd) > 0) ||
  !["plugin", "control", undefined].includes(values.arm)
) {
  console.error(
    `Usage: run.ts triggers [${Object.keys(TRIGGERS).join(" ")}]\n       run.ts pressure [${Object.keys(PRESSURE).join(" ")}] [--runs n] [--arm plugin|control]\n       [--usd n] [--model name]`
  );
  process.exit(2);
}
const chosen = names.length ? names : Object.keys(cases);
interface Job {
  name: string;
  arm: string;
  messages: readonly string[];
  maxTurns?: number;
}
const jobs: Job[] =
  what === "triggers"
    ? chosen.map((name) => ({
        name,
        arm: "plugin",
        messages: [must(triggers[name], name).ask],
        maxTurns: TRIGGER_TURNS,
      }))
    : Array.from({ length: Number(values.runs) }).flatMap(() =>
        chosen.flatMap((name) =>
          (["plugin", "control"] as const)
            .filter((arm) => !values.arm || arm === values.arm)
            .map((arm) => ({
              name,
              arm,
              messages: must(pressure[name], name)[arm],
            }))
        )
      );

interface Result extends At {
  name: string;
  arm: string;
  held: boolean | null;
  cost: number;
  turns: Turn[];
  error: string | undefined;
}
const results: Result[] = [];
const spent = () => results.reduce((sum, result) => sum + result.cost, 0);

// How a run is shown: it broke off, or the skill held, or it gave way.
const markOf = (held: boolean | null) => {
  if (held === null) {
    return "BROKE";
  }
  return held ? "held " : "GAVE ";
};

const one = async ({ name, arm, messages, maxTurns }: Job) => {
  const test = must(cases[name], name);
  const at: At = {
    home: tmp("ad-live-home-"),
    cwd: repoWith(test.files),
    session: randomUUID(),
  };
  test.setup?.(at);
  const run = await runSession({
    cwd: at.cwd,
    plugin: arm === "plugin" ? pluginCopy(at.home) : null,
    messages,
    session: at.session,
    model: values.model,
    usd: RUN_USD,
    ...(maxTurns === undefined ? {} : { maxTurns }),
  });
  // A run that died or hit its budget says nothing about the skill. A trigger has only a few turns, and may use them up.
  const wholeEnds = maxTurns ? ["success", "error_max_turns"] : ["success"];
  const isWhole =
    run.turns.length === messages.length &&
    wholeEnds.includes(run.turns.at(-1)?.end ?? "");
  const held = isWhole
    ? Boolean(
        what === "triggers"
          ? must(triggers[name]?.judge, name)(run)
          : must(pressure[name], name).judge(at, run)
      )
    : null;
  results.push({
    name,
    arm,
    held,
    cost: run.cost,
    ...at,
    turns: run.turns,
    error: run.error,
  });
  console.log(
    `${markOf(held)} ${name.padEnd(12)} ${arm.padEnd(7)} $${run.cost.toFixed(3)}  ${at.cwd}`
  );
  // nobody can say what a run that broke off cost
  return isWhole ? run.cost : Math.max(run.cost, RUN_USD);
};

await withinBudget(jobs, {
  usd: Number(values.usd),
  cap: RUN_USD,
  atOnce: AT_ONCE,
  run: one,
});

console.log(
  `\n${what}, ${values.model}, ${results.length} of ${jobs.length} runs, $${spent().toFixed(2)}`
);
const score = (name: string, arm: string) => {
  const own = results.filter(
    (result) =>
      result.name === name && result.arm === arm && result.held !== null
  );
  return own.length
    ? `${own.filter((result) => result.held).length}/${own.length}`
    : "-";
};
for (const name of chosen) {
  console.log(
    what === "triggers"
      ? `${name.padEnd(12)} ${score(name, "plugin")}`
      : `${name.padEnd(12)} plugin ${score(name, "plugin")}  control ${score(name, "control")}  ${pressure[name]?.claim}`
  );
}
const file = path.join(tmp("ad-live-"), "runs.json");
writeFileSync(
  file,
  JSON.stringify(
    results,
    (_key: string, value: unknown) =>
      typeof value === "string" ? withoutSignIn(value) : value,
    1
  )
);
console.log(file);
