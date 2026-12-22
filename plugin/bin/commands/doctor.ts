// ad.ts doctor (plugin spec 13): is the plugin installed, and does it work here? One line a
// check, and under each that fails one line that says what to do. It reads and it asks a hook
// one question. It writes nothing, starts no model, and works before the first session.
//   ok    works        FAIL  needs something from you        note  a fact, or nothing to judge yet
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import {
  readLog,
  logPath,
  spentThisMonth,
  monthLimit,
} from "../../hooks/lib/learn-state.ts";
import { at, textOf } from "../../hooks/lib/read.ts";
import { root } from "../../hooks/lib/state.ts";
import { memory } from "../../memory/index.ts";
import { fileStore } from "../../memory/store.ts";
import { context, UsageError, EXIT } from "./context.ts";
import type { CommandContext } from "./context.ts";

const PLUGIN_ROOT = path.join(import.meta.dirname, "..", "..");
const KEY = "ad@agenticdaddy";
const INSTALL =
  "In a terminal: claude plugin install ad --marketplace fontezbrooks/agenticDaddy. Then start a new session.";
// runs a .ts file with no flag
const LEAST_NODE = [22, 18] as const;
const RUNS = 10;
const FAILURES = 3;
// A look that made no call says nothing about whether the runs work (rules/load.ts).
const NO_CALL: ReadonlySet<unknown> = new Set(["quiet", "limit", "busy"]);
const STATE_FILE = /^[\w-]+\.json$/u;
const ERROR_LINE = /Error/u;
const GUARD_ANSWER = /guard: A forced push to main/u;

interface Result {
  readonly status: "ok" | "note" | "FAIL";
  readonly text: string;
  readonly advice?: string;
}

type Check = (ctx: CommandContext) => Result | Promise<Result>;

const ok = (text: string): Result => ({ status: "ok", text });
const note = (text: string): Result => ({ status: "note", text });
const fail = (text: string, advice: string): Result => ({
  status: "FAIL",
  text,
  advice,
});

const tilde = (text: string): string =>
  text.replaceAll(`${process.env.HOME}/`, "~/");
const configDir = (): string =>
  process.env.CLAUDE_CONFIG_DIR ||
  path.join(textOf(process.env.HOME, "HOME"), ".claude");
const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf-8")) ?? {};
  } catch {
    return {};
  }
};
// What installed_plugins.json lists, or an empty object.
const installed = (): NonNullable<unknown> =>
  at(
    readJson(path.join(configDir(), "plugins", "installed_plugins.json")),
    "plugins"
  ) ?? {};
// The first item of a list in a JSON file, or undefined when it is no list.
const first = (value: unknown): unknown =>
  Array.isArray(value) ? value[0] : undefined;

export const isNewEnough = (version: string): boolean => {
  const parts = version.split(".");
  const major = Number(parts[0]);
  const minor = Number(parts[1]);
  return (
    major > LEAST_NODE[0] || (major === LEAST_NODE[0] && minor >= LEAST_NODE[1])
  );
};

const node = (): Result =>
  isNewEnough(process.versions.node)
    ? ok(process.version)
    : fail(
        `${process.version} is too old, and then every hook is silent.`,
        `Install Node ${LEAST_NODE.join(".")} or newer.`
      );

// The session's own line: whether a hook of the plugin ran in it, and with which switches.
const inSession = (name: string, ctx: CommandContext): Result | null => {
  if (!ctx.state) {
    return null;
  }
  // The load rule writes both when the session starts.
  if (!ctx.state.kind) {
    return fail(
      `${name}: no hook of it has run in this session.`,
      "Start a new session. Still the same: /plugin shows whether ad is there and enabled, and AGENTICDADDY=off in the environment switches it off."
    );
  }
  const profile = ctx.state.setup?.profile ?? "unknown";
  const off = ctx.state.setup?.off ?? [];
  const observes =
    profile === "observe"
      ? ": guard, verify and the enhancer only write down what they would have done"
      : "";
  return ok(
    `${name}, loaded in this session. Profile ${profile}${observes}.${off.length ? ` Off: ${off.join(", ")}.` : ""}`
  );
};

const plugin = (ctx: CommandContext): Result => {
  const version = at(
    readJson(path.join(PLUGIN_ROOT, ".claude-plugin", "plugin.json")),
    "version"
  );
  const name = `ad ${String(version)}`;
  const session = inSession(name, ctx);
  if (session) {
    return session;
  }
  if (!at(installed(), KEY)) {
    return fail(`${name} is not installed for this user.`, INSTALL);
  }
  if (
    at(
      readJson(path.join(configDir(), "settings.json")),
      "enabledPlugins",
      KEY
    ) !== true
  ) {
    return fail(
      `${name} is installed and not enabled.`,
      `In Claude Code, type /plugin enable ${KEY}.`
    );
  }
  return ok(
    `${name}, installed and enabled. Run this in a session to see whether it loads there.`
  );
};

// Runs the command hooks.json names, the way Claude Code does, and asks guard about a forced push
// to main. Guard answers that from the words alone: no process, no file, nothing pushed.
const hooks = (): Result => {
  const advice =
    'Run /plugin and install the plugin again. "node" has to be on the PATH Claude Code was started with.';
  const events =
    at(readJson(path.join(PLUGIN_ROOT, "hooks", "hooks.json")), "hooks") ?? {};
  const command = at(
    first(at(first(at(events, "PreToolUse")), "hooks")),
    "command"
  );
  if (typeof command !== "string" || !command) {
    return fail("hooks.json names no hook for a command.", advice);
  }
  const input = JSON.stringify({
    session_id: "doctor",
    cwd: PLUGIN_ROOT,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command: "git push --force origin main" },
  });
  const env = {
    ...process.env,
    CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT,
    AGENTICDADDY: "on",
    AGENTICDADDY_PROFILE: "standard",
    AGENTICDADDY_DISABLED: "",
  };
  const r = spawnSync("sh", ["-c", command], {
    input,
    env,
    encoding: "utf-8",
  });
  // Guard's own reason: when guard is broken the dispatcher denies as well, with another one.
  if (!GUARD_ANSWER.test(r.stdout ?? "")) {
    const why = r.stderr
      ? `: ${
          r.stderr
            .trim()
            .split("\n")
            .find((l) => ERROR_LINE.test(l)) ?? `exit ${r.status}`
        }`
      : ".";
    return fail(`guard did not answer a test question${why}`, advice);
  }
  return ok(
    `${Object.keys(events).length} events registered, and guard denied a forced push to main in a test.`
  );
};

const stateFolders = (): Result => {
  const broken = ["state", "sessions", "plans"]
    .map((name) => fileStore(path.join(root(), name)).health())
    .filter((health) => !health.ok);
  if (broken.length) {
    return fail(
      tilde(broken.map((health) => health.detail).join("; ")),
      "Look at the owner and the rights of that folder. Without it nothing is kept from one session to the next."
    );
  }
  return ok(
    `${tilde(root())} ${existsSync(root()) ? "can be written" : "is made by the first session"}.`
  );
};

const memoryStore = async (): Promise<Result> => {
  const advice =
    "Look at the owner and the rights of that folder, or choose the other backend: the plugin option memory_backend, serena or files.";
  try {
    const store = await memory({ cwd: process.cwd() });
    const { ok: isOk, detail } = await store.health();
    return isOk
      ? ok(
          `${store.name}, in ${tilde(textOf(store.ownDirs.project, "the project folder"))}.`
        )
      : fail(`${store.name}: ${detail}`, advice);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), advice);
  }
};

const list = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir) : [];

// The folders in `dir`, by name. A file there, such as the .DS_Store of Finder, is no project.
const folders = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    : [];

// The newest session before this one, by its state file, and the record the save rule made of it.
const lastSession = (ctx: CommandContext): Result => {
  const dir = path.join(root(), "state");
  const [last] = list(dir)
    .filter((name) => STATE_FILE.test(name) && name !== `${ctx.session}.json`)
    .map((name) => ({
      id: name.slice(0, -5),
      at: statSync(path.join(dir, name)).mtimeMs,
    }))
    .toSorted((a, b) => b.at - a.at);
  if (!last) {
    return note("none yet. A record is written at the end of each turn.");
  }
  const sessions = path.join(root(), "sessions");
  const [record] = folders(sessions).flatMap((project) =>
    list(path.join(sessions, project))
      .filter((name) => name.endsWith(`-${last.id}.md`))
      .map((name) => path.join(sessions, project, name))
  );
  if (record) {
    return ok(
      `a record from ${new Date(statSync(record).mtimeMs).toISOString().slice(0, 10)}: ${tilde(record)}`
    );
  }
  if (at(readJson(path.join(dir, `${last.id}.json`)), "ended")) {
    return fail(
      `${last.id} ended without a record.`,
      "See whether save is switched off: the plugin option disabled, or AGENTICDADDY_DISABLED."
    );
  }
  return note(
    `${last.id} has no record yet. It is open, or was closed before its first turn ended.`
  );
};

const isOnPath = (name: string): boolean =>
  (process.env.PATH ?? "")
    .split(path.delimiter)
    .some((dir) => dir && existsSync(path.join(dir, name)));

const learning = (): Result => {
  const runs = readLog()
    .filter((entry) => !NO_CALL.has(entry.result))
    .slice(-RUNS);
  const spent = `$${spentThisMonth().toFixed(2)} of $${monthLimit().toFixed(2)} spent this month.`;
  const newest = runs.slice(-FAILURES);
  if (
    newest.length === FAILURES &&
    newest.every((entry) => entry.result === "failed")
  ) {
    return fail(
      `failed three times in a row: ${String(at(newest.at(-1), "detail") || "no reason given")}. ${spent}`,
      `Each run has a line in ${tilde(logPath())}. When it says that claude exited, type /login in Claude Code.`
    );
  }
  if (!process.env.AGENTICDADDY_CLAUDE && !isOnPath("claude")) {
    return fail(
      "claude is not on the PATH, and a learning run starts it.",
      "Put the folder of the claude program on the PATH."
    );
  }
  if (runs.length === 0) {
    return note(
      "no run yet. One starts by itself after a session that held something to learn."
    );
  }
  const counts = new Map<unknown, number>();
  for (const { result } of runs) {
    counts.set(result, (counts.get(result) ?? 0) + 1);
  }
  return ok(
    `last ${runs.length} runs: ${[...counts].map(([result, n]) => `${n} ${String(result)}`).join(", ")}. Last on ${String(at(runs.at(-1), "at")).slice(0, 10)}. ${spent}`
  );
};

const superClaude = (): Result => {
  const dir = path.join(configDir(), "commands", "sc");
  const commands = existsSync(dir)
    ? readdirSync(dir).filter((name) => name.endsWith(".md")).length
    : 0;
  return note(
    commands
      ? `${commands} /sc: command${commands === 1 ? "" : "s"} in ${tilde(dir)}. They work beside /ad:.`
      : "not found."
  );
};

const ecc = (): Result => {
  const plugins = installed();
  const key = Object.keys(plugins).find((name) => name.startsWith("ecc@"));
  const rules = path.join(configDir(), "rules", "ecc");
  const found = [
    key &&
      `plugin ${String(at(first(at(plugins, key)), "version") ?? "")}`.trim(),
    existsSync(rules) && `rules in ${tilde(rules)}`,
  ].filter(Boolean);
  return note(
    found.length
      ? `${found.join(", ")}. Its hooks and rules work beside this plugin's, so some advice comes twice.`
      : "not found."
  );
};

const CHECKS: readonly (readonly [string, Check])[] = [
  ["Node", node],
  ["Plugin", plugin],
  ["Hooks", hooks],
  ["State folders", stateFolders],
  ["Memory", memoryStore],
  ["Last session", lastSession],
  ["Learning", learning],
  ["SuperClaude", superClaude],
  ["ecc", ecc],
];

// A check that throws fails with the reason, and the ones after it are still made.
const safely = async (check: Check, ctx: CommandContext): Promise<Result> => {
  try {
    return await check(ctx);
  } catch (error) {
    return fail(
      `could not be checked: ${tilde(error instanceof Error ? error.message : String(error))}.`,
      "Look at the owner and the rights of that file or folder."
    );
  }
};

const doctor = async (_name: string, args: string[]): Promise<number> => {
  const ctx = context(args);
  if (ctx.positionals.length) {
    throw new UsageError("Usage: ad.ts doctor");
  }
  let failed = 0;
  for (const [name, check] of CHECKS) {
    // oxlint-disable-next-line no-await-in-loop -- one check at a time: the lines come in the order of CHECKS
    const { status, text, advice } = await safely(check, ctx);
    console.log(
      `${status.padEnd(4)} ${name}: ${text}${advice ? `\n     -> ${advice}` : ""}`
    );
    if (status === "FAIL") {
      failed += 1;
    }
  }
  console.log(
    failed
      ? `${failed} check${failed === 1 ? "" : "s"} failed.`
      : "Everything the plugin needs works."
  );
  return failed ? EXIT.refused : EXIT.ok;
};

export default doctor;
