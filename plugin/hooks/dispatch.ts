#!/usr/bin/env node
// One process per hook event: node dispatch.ts <event> [rule ...]
// Reads the event JSON on standard input, runs the rules that are switched on for the
// event, and prints at most one result. Only the rules for this event are imported.
// The first rule with an output ends the run: at a Stop, a notice waits when verify blocks.
// On a prompt the outputs are joined: a field each, and the texts for Claude one after the other.
//
// Fail open: a rule that throws allows the call with no output. The one exception is
// guard, the safety rule: if its input can't be parsed, the call is denied.
import { readFileSync } from "node:fs";

import { rulesFor } from "./lib/flags.ts";
import { at, isRecord } from "./lib/read.ts";
import type { UnknownRecord } from "./lib/read.ts";
import type {
  HookEvent,
  HookInput,
  PreToolUseDeny,
  RuleOutput,
  RuleRun,
} from "./lib/types.ts";

interface RuleModule {
  readonly default: RuleRun;
}

const HOOK_EVENTS: readonly HookEvent[] = [
  "SessionStart",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "Stop",
  "SessionEnd",
  "PreCompact",
  "UserPromptExpansion",
  "UserPromptSubmit",
];

const isHookEvent = (value: string | undefined): value is HookEvent =>
  HOOK_EVENTS.some((name) => name === value);

const [event, ...only] = process.argv.slice(2);
const rules = rulesFor(event, process.env, only);
const isJoined = event === "UserPromptSubmit";

const denyUnparsed = (): PreToolUseDeny => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason:
      "agenticDaddy guard could not read this tool call, so it was not run. Retry the command. If it keeps happening, set AGENTICDADDY_DISABLED=guard for this run and report it.",
  },
});

const print = (output: RuleOutput | UnknownRecord): void => {
  if (output === undefined || output === null || output === "") {
    return;
  }
  process.stdout.write(
    typeof output === "string" ? output : JSON.stringify(output)
  );
};

// The fields of an output or of the event. Every rule that runs on a prompt returns an object or nothing.
const fieldsOf = (value: unknown): UnknownRecord =>
  isRecord(value) ? value : {};

const join = (
  before: UnknownRecord | undefined,
  output: RuleOutput
): UnknownRecord => {
  const texts = [before, output]
    .map((o) => at(o, "hookSpecificOutput", "additionalContext"))
    .filter(Boolean);
  const both = { ...fieldsOf(before), ...fieldsOf(output) };
  return texts.length < 2
    ? both
    : {
        ...both,
        hookSpecificOutput: {
          ...fieldsOf(both.hookSpecificOutput),
          additionalContext: texts.join("\n\n"),
        },
      };
};

// The event JSON, or undefined when it is no object. An array is an object here, as it always
// was: it has none of the fields a rule reads.
const readInput = (): HookInput | undefined => {
  try {
    const parsed: unknown = JSON.parse(readFileSync(0, "utf-8"));
    return parsed !== null && typeof parsed === "object"
      ? fieldsOf(parsed)
      : undefined;
  } catch {
    return undefined;
  }
};

const main = async (): Promise<void> => {
  // rulesFor finds no rule for an event that is not one of these.
  if (rules.length === 0 || !isHookEvent(event)) {
    return;
  }
  const input = readInput();
  if (input === undefined) {
    if (rules.includes("guard")) {
      print(denyUnparsed());
    }
    return;
  }
  let joined: UnknownRecord | undefined;
  for (const rule of rules) {
    try {
      // The rules run one after the other: the first output ends the run, and on a prompt
      // the outputs are joined in this order.
      // oxlint-disable-next-line no-await-in-loop -- one rule at a time, in order
      const { default: run }: RuleModule = await import(`./rules/${rule}.ts`);
      // oxlint-disable-next-line no-await-in-loop -- one rule at a time, in order
      const output = await run(input, { event, env: process.env });
      if (output === undefined || output === null || output === "") {
        continue;
      }
      if (!isJoined) {
        return print(output);
      }
      joined = join(joined, output);
    } catch {
      if (rule === "guard") {
        return print(denyUnparsed());
      }
    }
  }
  print(joined);
};

await main();
