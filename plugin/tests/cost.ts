#!/usr/bin/env node
// The cost test (hooks spec 7): time each registration of hooks.json the way Claude Code runs it,
// its command line with sh, and fail when a tool-call event's median is the budget or more above
// the median of a bare Node start, timed run by run beside it (R8 of the TypeScript port spec).
// A bare Node start alone took more than the budget on a busy Mac, so the budget counts only what
// the hook adds to it.
//   node plugin/tests/cost.ts [--budget <ms>] [--runs <n>]
// With --compare, the same cases run on a clone of main as well, the two sides run by run, and it
// fails when a median here is more than 3 ms above main's (TypeScript port spec R8).
//   node plugin/tests/cost.ts --compare <folder of a clone of main> [--runs <n>]
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { loadavg } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import {
  PLUGIN,
  fixture,
  gitRepo,
  must,
  tmp,
  write,
  env,
  SESSION,
} from "./helpers.ts";

const { values } = parseArgs({
  options: {
    budget: { type: "string", default: "60" },
    runs: { type: "string", default: "200" },
    compare: { type: "string" },
  },
});
const budget = Number(values.budget);
const runs = Number(values.runs);
const MARGIN_MS = 3;
// Runs before timing starts, so the compile cache is filled and the file cache warm on both sides.
const WARM_RUNS = 3;

const repo = gitRepo();
write(
  path.join(repo, ".serena", "memories", "ad", "handoff", "main.md"),
  "Next: nothing.\n"
);
const transcript = path.join(
  import.meta.dirname,
  "fixtures",
  "transcript",
  "session.jsonl"
);
const at = { session_id: SESSION, cwd: repo, transcript_path: transcript };
const edit = fixture("PostToolUse/edit.json");

// [label, the event and rules of its registration, input, counts against the per-call budget]
const CASES = [
  [
    "PreToolUse Bash (ls)",
    "PreToolUse",
    {
      ...fixture("PreToolUse/bash.json"),
      ...at,
      tool_input: { command: "ls -la" },
    },
    true,
  ],
  [
    "PreToolUse Bash (git push)",
    "PreToolUse",
    {
      ...fixture("PreToolUse/bash.json"),
      ...at,
      tool_input: { command: "git push origin feat/x" },
    },
    true,
  ],
  [
    "PostToolUse Edit",
    "PostToolUse edits",
    {
      ...edit,
      ...at,
      tool_input: {
        ...edit.tool_input,
        file_path: path.join(repo, "src", "a.ts"),
      },
    },
    true,
  ],
  [
    "PostToolUse Bash (npm test)",
    "PostToolUse edits",
    {
      ...fixture("PostToolUse/bash-exit0.json"),
      ...at,
      tool_input: { command: "npm test" },
    },
    true,
  ],
  [
    "PostToolUse AskUserQuestion",
    "PostToolUse enhance",
    {
      ...fixture("PostToolUse/bash-exit0.json"),
      ...at,
      tool_name: "AskUserQuestion",
      tool_input: { questions: [] },
    },
    true,
  ],
  [
    "PostToolUseFailure Bash",
    "PostToolUseFailure",
    {
      ...fixture("PostToolUseFailure/bash-exit1.json"),
      ...at,
      tool_input: { command: "npm test" },
    },
    true,
  ],
  [
    "SessionStart startup",
    "SessionStart",
    { ...fixture("SessionStart/startup.json"), ...at },
    false,
  ],
  [
    "UserPromptExpansion",
    "UserPromptExpansion",
    { ...fixture("verb/user-prompt-expansion.json"), ...at },
    false,
  ],
  [
    "UserPromptSubmit (an answer)",
    "UserPromptSubmit",
    {
      session_id: SESSION,
      cwd: repo,
      transcript_path: transcript,
      hook_event_name: "UserPromptSubmit",
      prompt: "go on",
    },
    false,
  ],
  [
    "UserPromptSubmit (tell, enhance)",
    "UserPromptSubmit",
    {
      session_id: SESSION,
      cwd: repo,
      transcript_path: transcript,
      hook_event_name: "UserPromptSubmit",
      prompt: "Build me something that tracks my invoices.",
    },
    false,
  ],
  [
    "Stop enhance, verify, tell",
    "Stop enhance verify tell",
    { ...fixture("Stop/stop.json"), ...at },
    false,
  ],
  [
    "Stop save, learn, triggers",
    "Stop save learn triggers",
    { ...fixture("Stop/stop.json"), ...at },
    false,
  ],
  // The learn rule is on in both. It starts the worker, detached, unless one is still going for
  // this session. The worker finds no signal in the fixture transcript and makes no call.
  [
    "SessionEnd (save, learn)",
    "SessionEnd",
    { ...fixture("SessionEnd/end.json"), ...at },
    false,
  ],
  [
    "PreCompact (learn)",
    "PreCompact",
    { ...fixture("PreCompact/manual.json"), ...at },
    false,
  ],
] as const;

// The event and rules a command line hands the dispatcher, without what the shell does around it.
const registered = (command: string) =>
  must(command.split(/dispatch\.\w+" /u)[1], command).split(" || ")[0] ?? "";

// What hooks.json holds, as far as it is read here.
interface HookGroup {
  hooks: { command: string }[];
}
// One side: a plugin folder, its registrations, and its own home and data folder.
const side = (label: string, root: string) => {
  const { hooks }: { hooks: Record<string, HookGroup[]> } = JSON.parse(
    readFileSync(path.join(root, "hooks", "hooks.json"), "utf-8")
  );
  const commands = new Map(
    Object.values(hooks)
      .flat()
      .flatMap((group) => group.hooks)
      .map(({ command }): [string, string] => [registered(command), command])
  );
  const home = tmp();
  // The node that runs this script runs the hooks too.
  const extra = {
    PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}`,
    CLAUDE_PLUGIN_ROOT: root,
    CLAUDE_PLUGIN_DATA: path.join(home, "plugin-data"),
    AGENTICDADDY_LEARN_WAIT_MS: "0",
  };
  return { label, home, commands, env: env(home, extra) };
};

type Side = ReturnType<typeof side>;

// A hook that failed still exits 0 behind `|| true`, and fast: what it wrote to stderr gives it away.
const once = (where: Side, registration: string, input: string) => {
  const command = where.commands.get(registration);
  if (!command) {
    throw new Error(
      `${where.label}: hooks.json has no registration for ${registration}`
    );
  }
  const started = performance.now();
  const r = spawnSync("sh", ["-c", command], {
    input,
    env: where.env,
    encoding: "utf-8",
  });
  const ms = performance.now() - started;
  if (r.status !== 0 || r.stderr !== "") {
    throw new Error(
      `${where.label}: ${registration} exited ${r.status}: ${r.stderr}`
    );
  }
  return ms;
};

const median = (times: readonly number[]) =>
  must(
    times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)],
    "the median"
  );
const loadAverage = () =>
  loadavg()
    .map((n) => n.toFixed(2))
    .join(" ");

const bareStart = () => {
  const started = performance.now();
  spawnSync(process.execPath, ["-e", "0"]);
  return performance.now() - started;
};

// Case by case; within a case the sides and a bare Node start alternate run by run, so all see
// the same load.
const measure = (sides: readonly Side[]) =>
  CASES.map(([label, registration, input, budgeted]) => {
    const text = JSON.stringify(input);
    for (const where of sides) {
      for (let i = 0; i < WARM_RUNS; i += 1) {
        once(where, registration, text);
      }
    }
    const times = sides.map((): number[] => []);
    const bare: number[] = [];
    for (let i = 0; i < runs; i += 1) {
      for (const [n, where] of sides.entries()) {
        must(times[n], where.label).push(once(where, registration, text));
      }
      bare.push(bareStart());
    }
    return { label, budgeted, medians: times.map(median), bare: median(bare) };
  });

const here = side("this", PLUGIN);
const mainRoot =
  values.compare &&
  [path.join(values.compare, "plugin"), values.compare].find((dir) =>
    existsSync(path.join(dir, "hooks", "hooks.json"))
  );
if (values.compare && !mainRoot) {
  throw new Error(`${values.compare} holds no plugin/hooks/hooks.json`);
}
const sides = mainRoot ? [side("main", mainRoot), here] : [here];

let failed = false;
console.log(
  `${mainRoot ? `compared with ${mainRoot}, at most ${MARGIN_MS} ms above it` : `budget ${budget} ms per tool call above a bare node start`}, ${runs} runs each, node ${process.version}, load average ${loadAverage()}`
);
for (const { label, budgeted, medians, bare } of measure(sides)) {
  if (mainRoot) {
    const before = must(medians[0], "the median of main");
    const after = must(medians[1], "the median of this");
    const more = after - before;
    const over = more > MARGIN_MS;
    failed ||= over;
    console.log(
      `${over ? "FAIL" : "ok  "} ${before.toFixed(1).padStart(6)} ms main  ${after.toFixed(1).padStart(6)} ms this  ${more >= 0 ? "+" : ""}${more.toFixed(1)} ms  ${label}`
    );
  } else {
    const ms = must(medians[0], "the median");
    const more = ms - bare;
    const over = budgeted && more >= budget;
    failed ||= over;
    console.log(
      `${over ? "FAIL" : "ok  "} ${ms.toFixed(1).padStart(6)} ms  ${bare.toFixed(1).padStart(6)} ms bare  +${more.toFixed(1)} ms  ${label}${budgeted ? "" : "  (not a tool call, no budget)"}`
    );
  }
}
console.log(`load average after: ${loadAverage()}`);
// No worker outlives this script: the last one removes the session's lock as it ends.
for (const { home } of sides) {
  const lock = path.join(
    home,
    ".claude",
    "agenticdaddy",
    "state",
    `${SESSION}.learn.lock`
  );
  for (let waited = 0; existsSync(lock) && waited < 5000; waited += 50) {
    // oxlint-disable-next-line no-await-in-loop -- it looks for the lock again only after a wait, until the worker has removed it
    await sleep(50);
  }
}
await sleep(200);
process.exit(failed ? 1 : 0);
