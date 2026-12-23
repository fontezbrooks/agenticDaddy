// verify (Stop): don't finish a turn with unchecked edits (hooks spec 5.4).
// It blocks once per turn: when stop_hook_active is true the stop goes through and one
// note is left for the record. It is true as well when the enhancer carried the turn on, and that
// was no block of this rule: isCarriedOn says so. It runs no checks itself; that is the model's job.
// In minimal it never blocks: it only writes the ledger line of a turn it would have sent back.
// The checks it names: the person's in .agenticdaddy.json, then the check facts the person kept for
// the project (RSI increment 4), then the session's.
import { existsSync } from "node:fs";
import path from "node:path";

import { FACTS_TARGET, commandOf, readFacts } from "../lib/facts.ts";
import { isMinimal, isObserve } from "../lib/flags.ts";
import type { Env } from "../lib/flags.ts";
import { writeSignal } from "../lib/ledger.ts";
import { maskCommand } from "../lib/mask.ts";
import { at } from "../lib/read.ts";
import { read, update, observe } from "../lib/state.ts";
import type { RuleRun } from "../lib/types.ts";
import { projectChecks } from "./edits.ts";

const MAX_FILES = 20;
const STOP_NOTE = "verify: the turn stopped with unchecked edits";
const DEFAULT_HINT = "the project's test, typecheck or lint command";

// The commands of the kept check facts of the project. A memory that is not there or can't be read
// names none: the other checks are named all the same.
const factChecks = async (cwd: unknown, env: Env): Promise<string[]> => {
  if (typeof cwd !== "string" || cwd === "") {
    return [];
  }
  try {
    const { memory } = await import("../../memory/index.ts");
    const store = await memory({ cwd, env });
    const text = await store.load({ scope: "project", key: FACTS_TARGET });
    return readFacts(text).checks.flatMap((line) => commandOf(line) ?? []);
  } catch {
    return [];
  }
};

const verify: RuleRun = async (input, { env }) => {
  const session = at(input, "session_id");
  const state = read(session);
  const last = state.lastCheck;
  const failed = last !== null && last.exit !== 0;
  if (state.changed.length === 0 || !(state.unverified || failed)) {
    return null;
  }

  // In minimal only the ledger part runs: the turn goes on, and the line says it would have been sent back.
  if (isMinimal(env)) {
    writeSignal(
      session,
      at(input, "cwd"),
      { event: "turn-let-go", reason: "minimal" },
      env
    );
    return null;
  }

  if (at(input, "stop_hook_active") && !state.isCarriedOn) {
    // One note, replaced each time: a run of these must not push real notes out of the list.
    update(session, (s) => ({
      ...s,
      notes: [
        ...s.notes.filter((note) => !note.startsWith(STOP_NOTE)),
        `${STOP_NOTE} (${s.changed.length} file(s)).`,
      ],
    }));
    writeSignal(
      session,
      at(input, "cwd"),
      { event: "turn-let-go", reason: "stopped-again" },
      env
    );
    return null;
  }

  const pluginRoot =
    env.CLAUDE_PLUGIN_ROOT || path.join(import.meta.dirname, "..", "..");
  // Masked here too: the repo's own checks were never in the state, and an older state was not masked.
  const known = [
    ...new Set(
      [
        ...projectChecks(at(input, "cwd")),
        ...(await factChecks(at(input, "cwd"), env)),
        ...state.checks.map((c) => c.command),
      ].map(maskCommand)
    ),
  ];
  const why = failed
    ? `The last check failed: \`${maskCommand(last.command)}\` exited ${last.exit}.`
    : "Files changed and no check has passed since.";
  const reason = [
    `agenticDaddy verify: ${why} Run a check, read its output, and fix what fails before finishing.`,
    "Changed files:",
    ...state.changed.slice(0, MAX_FILES).map((file) => `- ${file}`),
    ...(state.changed.length > MAX_FILES
      ? [`- and ${state.changed.length - MAX_FILES} more`]
      : []),
    `Checks: ${known.length ? known.map((c) => `\`${c}\``).join(", ") : DEFAULT_HINT}.`,
    "Run the check as its own command, not piped and not followed by ; or ||, so its exit code is seen.",
    "If no check applies to this change, say why in one line and stop again.",
    // Named only when the plugin ships it, the same way load names only the verbs that exist.
    ...(existsSync(path.join(pluginRoot, "skills", "verify", "SKILL.md"))
      ? ["Use /ad:verify."]
      : []),
  ].join("\n");

  if (isObserve(env)) {
    observe({
      session,
      rule: "verify",
      would: "block",
      reason,
      detail: `${state.changed.length} changed file(s)`,
    });
    writeSignal(
      session,
      at(input, "cwd"),
      { event: "turn-let-go", reason: "observe" },
      env
    );
    return null;
  }
  if (state.isCarriedOn) {
    update(session, (s) => ({ ...s, isCarriedOn: false }));
  }
  writeSignal(session, at(input, "cwd"), { event: "turn-sent-back" }, env);
  return { decision: "block", reason };
};

export default verify;
