// ad.ts memory list | load | migrate (plugin spec 8.1, 8.4). The model reads a memory by
// name here without knowing which backend is in use. list and load read any memory in the
// store, the person's own included. Nothing in this file writes one, except migrate --apply.
import path from "node:path";
import type { ParseArgsOptionsConfig } from "node:util";

import { textAt } from "../../hooks/lib/read.ts";
import { root, sessionKind, writeAtomic } from "../../hooks/lib/state.ts";
import { memory, BACKENDS } from "../../memory/index.ts";
import { plan, apply, SCOPES } from "../../memory/migrate.ts";
import type { Action, Row } from "../../memory/migrate.ts";
import type { MemoryBackend } from "../../memory/store.ts";
import { context, refuse, UsageError, EXIT } from "./context.ts";
import type { CommandContext } from "./context.ts";
import { readRecords, projectWorktrees } from "./records.ts";

const LOAD_CAP = 20_000;
const USAGE = [
  "Usage: ad.ts memory list [--global | --project <name>]",
  "       ad.ts memory load <key> [--global | --project <name>]",
  "       ad.ts memory migrate --to <backend> [--scope project|global] [--apply <id>]",
].join("\n");
const INVALID_KEY = /invalid memory key/u;
const TIME_MARKS = /[:.]/gu;

const OPTIONS: ParseArgsOptionsConfig = {
  global: { type: "boolean" },
  project: { type: "string" },
  to: { type: "string" },
  scope: { type: "string" },
  apply: { type: "string" },
};

interface Target {
  readonly store: MemoryBackend;
  readonly scope: string;
}

// The store and the scope a list or a load means, or a refusal. --project names another
// project: its store is found from the session records, the way search finds it.
const target = async (ctx: CommandContext): Promise<Target | string> => {
  const isGlobal = Boolean(ctx.values.global);
  const project = textAt(ctx.values, "project");
  if (isGlobal && project !== undefined) {
    throw new UsageError(`--project and --global can't go together.\n${USAGE}`);
  }
  if (project === undefined || project === ctx.project) {
    return {
      store: await memory({ cwd: process.cwd() }),
      scope: isGlobal ? "global" : "project",
    };
  }
  const worktree = projectWorktrees(readRecords()).get(project);
  if (worktree === undefined) {
    return `No session record names a project called ${project}.`;
  }
  if (!worktree) {
    return `Every worktree the session records name for ${project} is gone, so its memory can't be found.`;
  }
  return { store: await memory({ cwd: worktree }), scope: "project" };
};

const list = async (ctx: CommandContext): Promise<number> => {
  if (ctx.positionals.length !== 1) {
    throw new UsageError(USAGE);
  }
  const found = await target(ctx);
  if (typeof found === "string") {
    return refuse(found);
  }
  const listed = await found.store.list({ scope: found.scope });
  const entries = listed.toSorted((a, b) => (a.key < b.key ? -1 : 1));
  console.log(
    entries.length
      ? entries
          .map((entry) => `${entry.key}  ${entry.updated.slice(0, 10)}`)
          .join("\n")
      : "Memory: none"
  );
  return EXIT.ok;
};

const load = async (ctx: CommandContext): Promise<number> => {
  const [, key] = ctx.positionals;
  if (ctx.positionals.length !== 2 || key === undefined) {
    throw new UsageError(USAGE);
  }
  const found = await target(ctx);
  if (typeof found === "string") {
    return refuse(found);
  }
  const { store, scope } = found;
  let text;
  try {
    text = await store.load({ scope, key });
  } catch (error) {
    if (error instanceof Error && INVALID_KEY.test(error.message)) {
      throw new UsageError(error.message);
    }
    throw error;
  }
  // A missing memory is a refusal, never an empty text: the model would call the note empty.
  if (text === null) {
    return refuse(`No memory named ${key} in the ${scope} scope.`);
  }
  // The text as it is, with no line break added.
  process.stdout.write(
    text.length > LOAD_CAP
      ? `${text.slice(0, LOAD_CAP)}\n[cut: ${text.length - LOAD_CAP} more characters]\n`
      : text
  );
  return EXIT.ok;
};

const count = (rows: readonly Row[], action: Action): number =>
  rows.filter((row) => row.action === action).length;
const named = (rows: readonly Row[], action: Action): string =>
  rows
    .filter((row) => row.action === action)
    .map((row) => `${row.scope} ${row.key}`)
    .join(", ");

// The options of a migration, or a usage error.
const migrateOptions = (
  ctx: CommandContext
): { to: string; scope: string | undefined; id: string | undefined } => {
  const to = textAt(ctx.values, "to");
  const scope = textAt(ctx.values, "scope");
  const id = textAt(ctx.values, "apply");
  if (
    ctx.positionals.length !== 1 ||
    to === undefined ||
    id === "" ||
    (scope !== undefined && !SCOPES.includes(scope))
  ) {
    throw new UsageError(USAGE);
  }
  // Checked here: to memory() an unknown name means Serena, and a typo would copy everything there.
  if (!BACKENDS.includes(to)) {
    throw new UsageError(
      `Unknown backend: ${to}. The backends are ${BACKENDS.join(", ")}.`
    );
  }
  return { to, scope, id };
};

// Without --apply it is a dry run: it prints what it would copy and writes nothing. It never
// prints a memory's text. --apply takes the id the dry run printed, so it copies only what was shown.
const migrate = async (ctx: CommandContext): Promise<number> => {
  const { to, scope, id } = migrateOptions(ctx);
  const source = await memory({ cwd: process.cwd() });
  if (source.name === to) {
    return refuse(`${to} is the backend in use. There is nothing to migrate.`);
  }
  const into = await memory({ cwd: process.cwd(), backend: to });
  const stores = { source, target: into };
  const planned = await plan({
    ...stores,
    scopes: scope ? [scope] : SCOPES,
    project: ctx.project,
  });
  const scopeFlag = scope ? ` --scope ${scope}` : "";

  if (id === undefined) {
    console.log(
      [
        `Migrate agenticDaddy's memories: ${source.name} -> ${to}, project ${ctx.project}`,
        `Target: ${planned.health.detail}${planned.health.ok ? "" : " (--apply will refuse)"}`,
        ...planned.rows.map(
          (row) => `${row.scope}  ${row.key}  ${row.size} bytes  ${row.action}`
        ),
        `copy ${count(planned.rows, "copy")}, same ${count(planned.rows, "same")}, differs ${count(planned.rows, "differs")}`,
        `Passed over: ${planned.passed} ${planned.passed === 1 ? "memory" : "memories"} outside ad/. Not copied, not changed.`,
        `Plan id: ${planned.id}`,
        `To copy what is listed: ad.ts memory migrate --to ${to}${scopeFlag} --apply ${planned.id}`,
        "Dry run. Nothing was written.",
      ].join("\n")
    );
    return EXIT.ok;
  }

  // The kind the load rule recorded for this session wins over a variable put in front of the command.
  if (sessionKind(ctx.state) !== "attended") {
    return refuse(
      "A migration is run by a person, and this is a bot or headless session. Nothing was written. From your own terminal, put AGENTICDADDY_KIND=attended in front of the command."
    );
  }
  if (id !== planned.id) {
    return refuse(
      `The id is not ${planned.id}: a store changed since that dry run, or the id is wrong. Nothing was written. Run the dry run again.`
    );
  }
  if (!planned.health.ok) {
    return refuse(
      `The target can't be written: ${planned.health.detail}. Nothing was written.`
    );
  }

  const rows = await apply(planned, stores);
  const time = new Date().toISOString();
  const runFile = path.join(
    root(),
    "migrations",
    `${time.replaceAll(TIME_MARKS, "-")}-${source.name}-to-${to}.json`
  );
  // What was done, key by key. No memory text.
  writeAtomic(
    runFile,
    `${JSON.stringify({ source: source.name, target: to, project: ctx.project, time, rows }, null, 1)}\n`
  );
  console.log(
    [
      `Migrated agenticDaddy's memories: ${source.name} -> ${to}, project ${ctx.project}`,
      `copied ${count(rows, "copied")}, same ${count(rows, "same")}, differs ${count(rows, "differs")}, failed ${count(rows, "failed")}`,
      ...(count(rows, "differs")
        ? [`differs (left as it is in both stores): ${named(rows, "differs")}`]
        : []),
      ...(count(rows, "failed")
        ? [`failed (not copied): ${named(rows, "failed")}`]
        : []),
      `Run file: ${runFile}`,
      `Nothing was removed or changed in ${source.name}. Every session still reads ${source.name} until the setting changes: set the plugin option memory_backend, or AGENTICDADDY_MEMORY, to ${to}.`,
    ].join("\n")
  );
  return count(rows, "failed") ? EXIT.refused : EXIT.ok;
};

const SUBCOMMANDS = new Map<string, (ctx: CommandContext) => Promise<number>>([
  ["list", list],
  ["load", load],
  ["migrate", migrate],
]);

const memoryCommand = (_name: string, args: string[]): Promise<number> => {
  const ctx = context(args, OPTIONS);
  const run = SUBCOMMANDS.get(ctx.positionals[0] ?? "");
  if (!run) {
    throw new UsageError(USAGE);
  }
  return run(ctx);
};

export default memoryCommand;
