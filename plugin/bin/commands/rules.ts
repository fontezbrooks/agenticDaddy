// ad.ts rules: install, list and uninstall the coding-rule packs the plugin ships
// (plugin/rules/README.md). It installs only what is named, and only when it is called.
// Exit 0 on success, 1 for a refusal or when uninstall had to keep a file, 2 for a wrong call.
import { existsSync } from "node:fs";
import path from "node:path";

import { context, refuse, UsageError, EXIT } from "./context.ts";
import type { CommandContext } from "./context.ts";
import {
  shipped,
  rulesDir,
  projectRulesDir,
  baseDir,
  planInstall,
  apply,
  planUninstall,
  applyUninstall,
  installedState,
  scan,
  shows,
  isPackName,
  RulesError,
  BASE_PACK,
} from "./rulepacks.ts";
import type { Pack, RuleAction } from "./rulepacks.ts";

const USAGE = [
  "Usage: ad.ts rules [list]",
  "       ad.ts rules install <pack>... [--project] [--dry-run] [--force]",
  "       ad.ts rules uninstall <pack>... | --all [--project] [--dry-run] [--force]",
  "Without --project the packs go to your user rules. --force replaces or removes a file you edited.",
].join("\n");

const README = "plugin/rules/README.md";

type Packs = ReadonlyMap<string, Pack>;
// [label, folder], as ["user", "~/.claude/rules"]
type Scope = readonly [string, string];

const packNames = (names: readonly string[]): string[] => {
  const bad = names.find((name) => !isPackName(name));
  if (bad !== undefined) {
    throw new UsageError(`not a pack name: ${bad}\n${USAGE}`);
  }
  return [...new Set(names)];
};

// "2 added, 1 kept" from the actions of one pack, in a fixed order. `words` maps action to word.
const counts = (
  actions: readonly RuleAction[],
  words: Readonly<Record<string, string>>
): string =>
  Object.entries(words)
    .map(
      ([action, word]) =>
        [actions.filter((a) => a.action === action).length, word] as const
    )
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(", ");

const column = (names: readonly string[]): number =>
  Math.max(...names.map((name) => name.length));
const kept = (actions: readonly RuleAction[]): string[] =>
  actions
    .filter((a) => a.action === "keep")
    .map((a) => `  ${a.pack}/${a.file}`);

const eccLine = (dirs: readonly string[]): string[] => {
  const found = dirs.filter((dir) => existsSync(path.join(dir, "ecc")));
  return found.length
    ? [
        `ECC's rules are also installed in ${found.map((dir) => `${dir}/ecc`).join(" and ")}. Both sets load, and neither overrides the other: see ${README}.`,
      ]
    : [];
};

// Every pack extends common, so common comes along, as in ECC. So does any pack a named one extends.
const withExtended = (names: readonly string[], all: Packs): Pack[] => {
  const closure = new Map<string, Pack>();
  const add = (name: string): void => {
    const pack = all.get(name);
    if (closure.has(name) || !pack) {
      return;
    }
    closure.set(name, pack);
    for (const other of pack.extends) {
      add(other);
    }
  };
  for (const name of [BASE_PACK, ...names]) {
    add(name);
  }
  return [...closure.values()].toSorted((a, b) => (a.name < b.name ? -1 : 1));
};

// The note for a pack written for one framework, put in the user rules.
const narrowNote = (
  wanted: readonly Pack[],
  names: readonly string[]
): string[] => {
  const narrow = wanted
    .filter((pack) => pack.scope === "project" && names.includes(pack.name))
    .map((pack) => pack.name);
  if (narrow.length === 0) {
    return [];
  }
  const isMany = narrow.length > 1;
  return [
    `Note: ${narrow.join(", ")} ${isMany ? "are" : "is"} written for one framework. In your user rules ${isMany ? "they load" : "it loads"} in every project whose files match; --project keeps ${isMany ? "them" : "it"} to one.`,
  ];
};

const install = (ctx: CommandContext, dir: string, all: Packs): number => {
  const names = packNames(ctx.positionals);
  // --all belongs to uninstall. Install takes names, so that nothing is installed that was not asked for.
  if (names.length === 0 || ctx.values.all) {
    throw new UsageError(USAGE);
  }
  const unknown = names.filter((name) => !all.has(name));
  if (unknown.length) {
    return refuse(
      `unknown pack: ${unknown.join(", ")}. The packs are: ${[...all.keys()].join(", ")}.`
    );
  }
  const wanted = withExtended(names, all);
  const dry = Boolean(ctx.values["dry-run"]);
  const plan = planInstall(dir, wanted, { force: Boolean(ctx.values.force) });
  const changes = plan.actions.some(
    (a) => a.action === "add" || a.action === "update" || a.action === "remove"
  );
  if (!dry) {
    apply(plan);
  }

  const words = dry
    ? { add: "to add", update: "to update", remove: "to remove", keep: "kept" }
    : { add: "added", update: "updated", remove: "removed", keep: "kept" };
  const width = column(wanted.map((pack) => pack.name));
  const lines = [];
  if (dry) {
    lines.push("Dry run. Nothing was written.");
  }
  const keeping = kept(plan.actions);
  if (!changes && !plan.recordChanged) {
    lines.push(
      keeping.length
        ? "Nothing was written."
        : "Everything is current. Nothing was written."
    );
  }
  lines.push(`${dry ? "Would install" : "Installed"} in ${plan.base}:`);
  for (const pack of wanted) {
    lines.push(
      `  ${pack.name.padEnd(width)}  ${
        counts(
          plan.actions.filter((a) => a.pack === pack.name),
          words
        ) || "current"
      }`
    );
  }
  if (keeping.length) {
    lines.push(
      "Kept, because it was edited after install or was not installed by this command (--force replaces it):",
      ...keeping
    );
  }
  if (!ctx.values.project) {
    lines.push(...narrowNote(wanted, names));
  }
  lines.push(...eccLine([dir]));
  console.log(lines.join("\n"));
  return EXIT.ok;
};

const uninstall = (ctx: CommandContext, dir: string, all: Packs): number => {
  const names = packNames(ctx.positionals);
  const isAll = Boolean(ctx.values.all);
  if (isAll ? names.length > 0 : names.length === 0) {
    throw new UsageError(USAGE);
  }
  const dry = Boolean(ctx.values["dry-run"]);
  const plan = planUninstall(dir, isAll ? null : names, {
    force: Boolean(ctx.values.force),
    extendsOf: (name) => all.get(name)?.extends ?? [],
  });
  const unknown = plan.notInstalled.filter((name) => !all.has(name));
  if (unknown.length) {
    return refuse(`unknown pack: ${unknown.join(", ")}. Nothing was removed.`);
  }
  if (!dry) {
    applyUninstall(plan);
  }

  const words = dry
    ? { remove: "to remove", gone: "already gone", keep: "kept" }
    : { remove: "removed", gone: "already gone", keep: "kept" };
  const shown = [...plan.going, ...plan.notInstalled];
  const width = shown.length ? column(shown) : 0;
  const lines = [];
  if (dry) {
    lines.push("Dry run. Nothing was removed.");
  }
  if (shown.length === 0) {
    lines.push(`No packs are installed in ${plan.base}.`);
  } else {
    lines.push(`${dry ? "Would uninstall" : "Uninstalled"} from ${plan.base}:`);
  }
  for (const name of plan.going) {
    lines.push(
      `  ${name.padEnd(width)}  ${
        counts(
          plan.actions.filter((a) => a.pack === name),
          words
        ) || "nothing to remove"
      }`
    );
  }
  for (const name of plan.notInstalled) {
    lines.push(`  ${name.padEnd(width)}  not installed`);
  }
  console.log(lines.join("\n"));
  const keeping = kept(plan.actions);
  if (keeping.length === 0) {
    return EXIT.ok;
  }
  return refuse(
    "Kept, because it was edited after install (--force removes it):",
    ...keeping
  );
};

// One scope's state for a pack, as words. A record that cannot be trusted says so in place.
const stateOf = (dir: string, pack: Pack): string | null => {
  try {
    const state = installedState(dir, pack.name, pack);
    if (!state) {
      return null;
    }
    if (state.edited) {
      return `${state.edited} edited`;
    }
    return state.update ? "update available" : "installed";
  } catch (error) {
    if (!(error instanceof RulesError)) {
      throw error;
    }
    return "record unreadable";
  }
};

const costOf = (pack: Pack): string => {
  const { always, scoped } = pack.tokens;
  if (scoped === 0) {
    return `~${always} tokens, always loaded`;
  }
  if (always === 0) {
    return `~${scoped} tokens, on matching files`;
  }
  return `~${always} tokens always, ~${scoped} on matching files`;
};

const list = (
  ctx: CommandContext,
  scopes: readonly Scope[],
  all: Packs
): number => {
  if (ctx.positionals.length) {
    throw new UsageError(USAGE);
  }
  const packs = [...all.values()];
  const states = new Map(
    packs.map((pack) => [
      pack.name,
      scopes.flatMap(([label, dir]) => {
        const state = stateOf(dir, pack);
        return state ? [`${label}: ${state}`] : [];
      }),
    ])
  );
  const statesOf = (pack: Pack): string[] => states.get(pack.name) ?? [];
  const rows = packs.map(
    (pack) =>
      [
        pack.name,
        pack.summary,
        costOf(pack),
        statesOf(pack).join(", ") || "not installed",
      ] as const
  );
  const width = (cell: 0 | 1 | 2): number =>
    Math.max(...rows.map((row) => row[cell].length));
  const [name, summary, cost] = [width(0), width(1), width(2)];
  const lines = [
    "Rule packs. A token is counted as 4 bytes.",
    ...rows.map(
      (row) =>
        `  ${[row[0].padEnd(name), row[1].padEnd(summary), row[2].padEnd(cost), row[3]].join("  ")}`
    ),
  ];
  for (const [label, dir] of scopes) {
    lines.push(`${label} rules: ${baseDir(dir)}`);
  }

  const facts = scan(ctx.worktree);
  const suggested = packs
    .filter(
      (pack) =>
        pack.name !== BASE_PACK &&
        statesOf(pack).length === 0 &&
        shows(pack, facts)
    )
    .map((pack) => pack.name);
  if (suggested.length) {
    lines.push(
      `This project shows: ${suggested.join(", ")}`,
      `To install them here: ad.ts rules install --project ${suggested.join(" ")}`
    );
  }
  lines.push(...eccLine(scopes.map(([, dir]) => dir)));
  console.log(lines.join("\n"));
  return EXIT.ok;
};

const rules = (_name: string, args: string[]): number => {
  const ctx = context(args, {
    project: { type: "boolean" },
    "dry-run": { type: "boolean" },
    force: { type: "boolean" },
    all: { type: "boolean" },
  });
  const [verb = "list", ...rest] = ctx.positionals;
  const call = { ...ctx, positionals: rest };
  const all = shipped();
  const user = rulesDir("user", { worktree: ctx.worktree });
  const project = rulesDir("project", { worktree: ctx.worktree });
  try {
    if (verb === "list") {
      const scopes: Scope[] =
        user === project
          ? [["user", user]]
          : [
              ["user", user],
              ["project", project],
            ];
      return list(call, scopes, all);
    }
    if (verb === "install") {
      return install(
        call,
        ctx.values.project ? projectRulesDir(ctx.worktree) : user,
        all
      );
    }
    if (verb === "uninstall") {
      return uninstall(
        call,
        ctx.values.project ? projectRulesDir(ctx.worktree) : user,
        all
      );
    }
  } catch (error) {
    if (!(error instanceof RulesError)) {
      throw error;
    }
    return refuse(error.message);
  }
  throw new UsageError(USAGE);
};

export default rules;
