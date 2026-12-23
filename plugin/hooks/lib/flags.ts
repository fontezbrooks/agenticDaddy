// Which rules run. Three switches, each an environment variable with a plugin option
// behind it (the option reaches a hook as CLAUDE_PLUGIN_OPTION_<NAME>, as in ecc's hook-flags.js).
//   AGENTICDADDY=off                          everything off
//   AGENTICDADDY_PROFILE=minimal|standard|observe   default standard
//   AGENTICDADDY_DISABLED=<id,id>             single rules off; merge is the merge rule of guard
//   AGENTICDADDY_MERGE=log|deny               the merge rule only logs (default) or denies

export type Env = Readonly<Record<string, string | undefined>>;
export type Rule =
  | "load"
  | "guard"
  | "edits"
  | "verify"
  | "save"
  | "verb"
  | "learn"
  | "tell"
  | "enhance"
  | "who"
  | "fresh"
  | "onboard"
  | "triggers";
export type Profile = "minimal" | "standard" | "observe";

const EVENT_RULES: Readonly<Record<string, readonly Rule[]>> = {
  // enhance prints nothing here
  SessionStart: ["enhance", "load"],
  // verb and edits print nothing here. They are first because an output of guard ends the run
  PreToolUse: ["verb", "edits", "guard"],
  // one registration each: enhance runs only for an answered question
  PostToolUse: ["edits", "enhance"],
  PostToolUseFailure: ["edits"],
  // triggers only writes the observe log, in every profile (RSI design 3.8)
  Stop: ["enhance", "verify", "tell", "save", "learn", "triggers"],
  SessionEnd: ["save", "learn"],
  PreCompact: ["learn"],
  UserPromptExpansion: ["verb"],
  // who first: the others ask who is there. onboard after enhance, and fresh after it: its line comes last
  UserPromptSubmit: ["who", "verb", "tell", "enhance", "onboard", "fresh"],
};

const MINIMAL: ReadonlySet<Rule> = new Set<Rule>([
  "load",
  "guard",
  "save",
  "verb",
  "learn",
  "tell",
  "who",
  "triggers",
]);
// In minimal, the ledger-only part of edits and verify runs at these events and no other: it writes
// the ledger's check, edit and turn lines, and does nothing else (rules/edits.ts, rules/verify.ts).
const MINIMAL_LEDGER: Readonly<Record<string, readonly Rule[]>> = {
  PostToolUse: ["edits"],
  PostToolUseFailure: ["edits"],
  Stop: ["verify"],
};
const PROFILES: readonly Profile[] = ["minimal", "standard", "observe"];
const OFF_VALUES: ReadonlySet<string> = new Set(["off", "false", "0", "no"]);

const setting = (env: Env, name: string, option: string): string | undefined =>
  env[name] ?? env[option];

const isProfile = (value: string): value is Profile =>
  PROFILES.some((name) => name === value);

export const profile = (env: Env = process.env): Profile => {
  const raw = String(
    setting(env, "AGENTICDADDY_PROFILE", "CLAUDE_PLUGIN_OPTION_PROFILE") ?? ""
  )
    .trim()
    .toLowerCase();
  return isProfile(raw) ? raw : "standard";
};

// observe: the standard rules run, but guard, verify and enhance only log what they would have done.
export const isObserve = (env: Env = process.env): boolean =>
  profile(env) === "observe";

// minimal: edits and verify only write the ledger.
export const isMinimal = (env: Env = process.env): boolean =>
  profile(env) === "minimal";

// The loops a person let write proposals (RSI design 3.8): a comma-separated list, empty by default.
export const loops = (env: Env = process.env): string[] =>
  String(setting(env, "AGENTICDADDY_LOOPS", "CLAUDE_PLUGIN_OPTION_LOOPS") ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);

// Both switches of design 3.8: the profile `now` is not observe, and the option loops names the loop.
export const mayWrite = (
  loop: string,
  now: Profile,
  env: Env = process.env
): boolean => now !== "observe" && loops(env).includes(loop);

export type MergeMode = "log" | "deny";

// The merge rule of guard (design 7.1, decision 9). It denies only when a person set deny where
// Claude Code starts, or in the plugin option. Anything else only writes down what it would deny.
export const mergeMode = (env: Env = process.env): MergeMode =>
  String(setting(env, "AGENTICDADDY_MERGE", "CLAUDE_PLUGIN_OPTION_MERGE") ?? "")
    .trim()
    .toLowerCase() === "deny"
    ? "deny"
    : "log";

const isOff = (env: Env): boolean => {
  const raw = String(
    setting(env, "AGENTICDADDY", "CLAUDE_PLUGIN_OPTION_ENABLED") ?? ""
  )
    .trim()
    .toLowerCase();
  return OFF_VALUES.has(raw);
};

// The rules a person switched off one by one.
export const disabled = (env: Env = process.env): Set<string> => {
  const raw = String(
    setting(env, "AGENTICDADDY_DISABLED", "CLAUDE_PLUGIN_OPTION_DISABLED") ?? ""
  );
  return new Set(
    raw
      .split(",")
      .map((id) => id.trim().toLowerCase())
      .filter(Boolean)
  );
};

// The rules to run for an event, in order. `only` limits a registration to some rules
// (Stop has two registrations: one for enhance, verify and tell, one async for save and learn).
export const rulesFor = (
  event: string | undefined,
  env: Env = process.env,
  only: readonly string[] = []
): Rule[] => {
  if (isOff(env)) {
    return [];
  }
  const off = disabled(env);
  const minimal = profile(env) === "minimal";
  return (EVENT_RULES[event ?? ""] ?? [])
    .filter((rule) => only.length === 0 || only.includes(rule))
    .filter((rule) => !off.has(rule))
    .filter(
      (rule) =>
        !minimal ||
        MINIMAL.has(rule) ||
        (MINIMAL_LEDGER[event ?? ""] ?? []).includes(rule)
    );
};
