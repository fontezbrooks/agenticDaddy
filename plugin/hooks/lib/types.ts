// The shapes that cross a border: what Claude Code sends a hook, and what a hook prints back.
// Types only. A rule gets HookInput, whose fields are unknown until a reader in read.ts checks them.
import type { Env } from "./flags.ts";

export type HookEvent =
  | "SessionStart"
  | "PreToolUse"
  | "PostToolUse"
  | "PostToolUseFailure"
  | "Stop"
  | "SessionEnd"
  | "PreCompact"
  | "UserPromptExpansion"
  | "UserPromptSubmit";

/** The event JSON on standard input, after dispatch saw that it is an object. */
export type HookInput = Readonly<Record<string, unknown>>;

export interface RuleContext {
  readonly event: HookEvent;
  readonly env: Env;
}

export interface PreToolUseDeny {
  hookSpecificOutput: {
    hookEventName: "PreToolUse";
    permissionDecision: "deny";
    permissionDecisionReason: string;
  };
}

export interface ContextOutput {
  hookSpecificOutput: { hookEventName: HookEvent; additionalContext: string };
}

export interface BlockOutput {
  decision: "block";
  reason: string;
}

/** Shown to the person, not to the model. */
export interface SystemMessageOutput {
  systemMessage: string;
}

/** What a rule returns: nothing, plain text, or one JSON object for Claude Code. */
export type RuleOutput =
  | null
  | undefined
  | string
  | PreToolUseDeny
  | ContextOutput
  | BlockOutput
  | SystemMessageOutput;

export type RuleRun = (
  input: HookInput,
  context: RuleContext
) => RuleOutput | Promise<RuleOutput>;
