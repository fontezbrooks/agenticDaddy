// ad.mjs changed [--stage [<path>...]] (plugin spec 6.10): what this session's edit tools
// changed in this worktree, and the one way /ad:git stages. It lists only what git still
// reports as changed, so a file that was committed or edited back is not offered again.
// Without --stage it exits 0 whenever it can print: the git skill opens with its output.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";

import { maskCommand } from "../../hooks/lib/mask.ts";
import { projectDesignDir } from "../../hooks/rules/edits.ts";
import { memory } from "../../memory/index.ts";
import { context, refuse, UsageError, EXIT } from "./context.ts";
import type { CommandContext } from "./context.ts";

const CAP = 4000;
const NONE = "Changed: none";
const UNVERIFIED = "Unverified: files changed and no check has passed since.";

// What git says of one path: the index and work tree letters, and the old path of a rename.
interface StatusEntry {
  readonly index: string;
  readonly tree: string;
  readonly from: string | undefined;
}

type Status = ReadonlyMap<string, StatusEntry>;

// One path git reports, with what git says of it.
type Row = readonly [file: string, entry: StatusEntry];

interface ChangedContext extends CommandContext {
  readonly isMemory: (file: string) => boolean;
}

// The path with its folder's symlinks resolved, so /tmp/x and /private/tmp/x are one file.
// The file itself may be gone (a deleted file is still a change), so only the folder is resolved.
const real = (file: string): string => {
  try {
    return path.join(realpathSync(path.dirname(file)), path.basename(file));
  } catch {
    return file;
  }
};

const realDir = (dir: string): string => {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
};

// `file` relative to the worktree, or null when it is outside it.
const inside = (worktree: string, file: string): string | null => {
  const rel = path.relative(worktree, real(file));
  return rel === "" || rel.startsWith("..") || path.isAbsolute(rel)
    ? null
    : rel;
};

// The folder this project's own memories are in, relative to the worktree, or null when it is
// outside it. In a repo with a .serena folder the handoff and the notes are files in the repo.
// They show in `git status` (phase 4, question 1), and this command never lists or stages one.
const memoryFolder = async (worktree: string): Promise<string | null> => {
  try {
    const store = await memory({ cwd: worktree });
    const own = store.ownDirs.project;
    return own === undefined ? null : inside(worktree, own);
  } catch {
    return null;
  }
};

// What git reports as changed: Map of path -> { index, tree, from }. With -z a path is
// printed as it is, and a rename is two fields: the new path, then the old one.
const gitStatus = (worktree: string): Map<string, StatusEntry> => {
  const r = spawnSync(
    "git",
    ["status", "--porcelain", "-z", "--untracked-files=all"],
    { cwd: worktree, encoding: "utf-8" }
  );
  const entries = new Map<string, StatusEntry>();
  if (r.status !== 0) {
    return entries;
  }
  // A rename takes the field after it, so the loop and the rename read one iterator.
  const fields = r.stdout.split("\0").values();
  for (const field of fields) {
    if (field.length < 4) {
      continue;
    }
    const index = field.charAt(0);
    const tree = field.charAt(1);
    const renamed =
      index === "R" || index === "C" || tree === "R" || tree === "C";
    entries.set(field.slice(3), {
      index,
      tree,
      from: renamed ? fields.next().value : undefined,
    });
  }
  return entries;
};

const describe = ({ index, tree, from }: StatusEntry): string => {
  if (from) {
    return `renamed from ${from}`;
  }
  if (index === "?" || index === "A") {
    return "new";
  }
  if (index === "D" || tree === "D") {
    return "deleted";
  }
  return "modified";
};

const isUntracked = (entry: StatusEntry): boolean => entry.index === "?";
const isStaged = (entry: StatusEntry): boolean =>
  entry.index !== " " && entry.index !== "?";
const hasUnstaged = (entry: StatusEntry): boolean => entry.tree !== " ";

// Rows in the order of the paths, as a sort of the paths alone puts them: by UTF-16 code units.
const byPath = ([a]: Row, [b]: Row): number => Number(a > b) - Number(a < b);

const filesOf = (rows: readonly Row[]): string[] => rows.map(([file]) => file);

interface Groups {
  readonly session: Row[];
  readonly design: Row[];
  readonly other: Row[];
  readonly staged: Row[];
}

// The groups, each a list of rows sorted by their path relative to the worktree.
const groups = (ctx: ChangedContext, status: Status): Groups => {
  const worktree = realDir(ctx.worktree);
  const edited = new Set<string | undefined>(
    (ctx.state?.edited ?? [])
      .map((file) => inside(worktree, file))
      .filter((file): file is string => Boolean(file))
  );
  const designDir = `${projectDesignDir(ctx.worktree)}/`;
  const rows = [...status].toSorted(byPath);
  // A file the session edited and then moved with `git mv` is reported under its new path.
  // A memory file is in no group that can be staged. One a person staged is still named under
  // "Already staged": a commit would take it, and the git skill has to say so.
  const fromSession = ([file, { from }]: Row): boolean =>
    !ctx.isMemory(file) && (edited.has(file) || edited.has(from));
  const isDesign = ([file, entry]: Row): boolean =>
    isUntracked(entry) && file.startsWith(designDir);
  return {
    session: rows.filter((row) => fromSession(row) && !isDesign(row)),
    design: rows.filter((row) => fromSession(row) && isDesign(row)),
    other: rows.filter(
      (row) => !ctx.isMemory(row[0]) && !fromSession(row) && hasUnstaged(row[1])
    ),
    // Every path in the index, the session's own included: a commit takes what the person
    // staged in a file before the session edited it.
    staged: rows.filter(([, entry]) => isStaged(entry)),
  };
};

const KEPT_PER_GROUP = 5;

// One group of the output: its title and its entries.
interface Group {
  readonly title: string;
  readonly entries: readonly string[];
}

// A group, or null when it has no entries.
const group = (title: string, entries: readonly string[]): Group | null =>
  entries.length ? { title, entries } : null;

interface Line {
  readonly text: string;
  readonly keep: boolean;
}

const cutLine = (n: number): string =>
  `[cut: ${n} more lines. Run git status for the rest.]`;

// The groups as text, cut to the cap with a count of what was left out. Every title, the
// first entries of every group and the closing lines are always printed: the git skill
// acts on "Already staged" and "Unverified", and git status can't stand in for either.
// ponytail: with very long paths the kept lines alone can pass the cap. Cut the paths then.
const capped = (
  parts: readonly (Group | null)[],
  closing: readonly string[] = []
): string => {
  const lines: Line[] = [
    ...parts
      .filter((part): part is Group => part !== null)
      .flatMap(({ title, entries }) => [
        { text: title, keep: true },
        ...entries.map((entry, i) => ({
          text: `- ${entry}`,
          keep: i < KEPT_PER_GROUP,
        })),
      ]),
    ...closing.map((text) => ({ text, keep: true })),
  ];
  const whole = lines.map((line) => line.text).join("\n");
  if (whole.length + 1 <= CAP) {
    return whole;
  }
  let room =
    CAP -
    cutLine(lines.length).length -
    2 -
    lines
      .filter((line) => line.keep)
      .reduce((sum, line) => sum + line.text.length + 1, 0);
  let full = false;
  const kept = lines.filter((line) => {
    if (line.keep) {
      return true;
    }
    full ||= line.text.length + 1 > room;
    if (!full) {
      room -= line.text.length + 1;
    }
    return !full;
  });
  return [
    ...kept.map((line) => line.text),
    cutLine(lines.length - kept.length),
  ].join("\n");
};

// Each path with what happened to it.
const described = (rows: readonly Row[]): string[] =>
  rows.map(([file, entry]) => `${file} (${describe(entry)})`);

const show = (ctx: ChangedContext, status: Status): number => {
  const g = groups(ctx, status);
  const session = filesOf(g.session);
  const checks = ctx.state?.checks ?? [];
  console.log(
    capped(
      [
        g.session.length
          ? group("Changed this session:", described(g.session))
          : { title: NONE, entries: [] },
        group(
          "Design docs written this session, not staged unless named:",
          filesOf(g.design)
        ),
        group(
          "Also changed in this worktree, not by this session's edit tools:",
          described(g.other)
        ),
        group(
          "Already staged before this command:",
          filesOf(g.staged).map((file) =>
            session.includes(file)
              ? `${file} (also changed this session)`
              : file
          )
        ),
        group(
          "Checks this session:",
          checks.map(
            (check) => `\`${maskCommand(check.command)}\` exit ${check.exit}`
          )
        ),
      ],
      ctx.state?.unverified ? [UNVERIFIED] : []
    )
  );
  return EXIT.ok;
};

// The named paths relative to the worktree, or the reason to refuse the first that can't be staged.
const namedPaths = (
  ctx: ChangedContext,
  status: Status,
  worktree: string
): { readonly named: string[] } | { readonly refusal: string } => {
  const named: string[] = [];
  for (const name of ctx.positionals) {
    const file = inside(worktree, path.resolve(name));
    if (file === null) {
      return {
        refusal: `${name} is outside this worktree. Nothing was staged.`,
      };
    }
    if (ctx.isMemory(file)) {
      return {
        refusal: `${name} is an agenticDaddy memory file. This command never stages one. Nothing was staged.`,
      };
    }
    if (!status.has(file)) {
      return {
        refusal: `${name} is not a path git reports as changed. Nothing was staged.`,
      };
    }
    named.push(file);
  }
  return { named };
};

const stage = (ctx: ChangedContext, status: Status): number => {
  if (!ctx.git) {
    return refuse("This is not a git repo. Nothing was staged.");
  }
  const g = groups(ctx, status);
  const found = namedPaths(ctx, status, realDir(ctx.worktree));
  if ("refusal" in found) {
    return refuse(found.refusal);
  }
  const files = [
    ...new Set([...filesOf(g.session), ...found.named]),
  ].toSorted();
  if (files.length === 0) {
    return refuse(
      "Nothing to stage: this session's edit tools changed no file that git reports, and no path was named."
    );
  }
  // Each path is its own argument and is read as a literal path: git would otherwise read
  // "file*.txt" as a pattern and stage every file that matches it.
  const r = spawnSync("git", ["--literal-pathspecs", "add", "--", ...files], {
    cwd: ctx.worktree,
    encoding: "utf-8",
  });
  if (r.status !== 0) {
    return refuse(
      `git add failed: ${(r.stderr || r.error?.message || "").trim()}`
    );
  }
  const left = (list: readonly string[], why: string): string[] =>
    list
      .filter((file) => !files.includes(file))
      .map((file) => `${file} (${why})`);
  console.log(
    capped([
      group("Staged:", files),
      group("Left out:", [
        ...left(filesOf(g.design), "a design doc: staged only when named"),
        ...left(filesOf(g.other), "not changed by this session's edit tools"),
      ]),
    ])
  );
  return EXIT.ok;
};

const changed = async (_name: string, args: string[]): Promise<number> => {
  const ctx = context(args, { stage: { type: "boolean" } });
  if (!ctx.values.stage && ctx.positionals.length) {
    throw new UsageError("Usage: ad.mjs changed [--stage [<path>...]]");
  }
  const own = ctx.git ? await memoryFolder(realDir(ctx.worktree)) : null;
  const isMemory = (file: string): boolean =>
    own !== null && file.startsWith(`${own}/`);
  // A memory file that is not staged is left out here, so `--stage <path>` can't name one either.
  const status = new Map(
    [...(ctx.git ? gitStatus(ctx.worktree) : [])].filter(
      ([file, entry]) => !isMemory(file) || isStaged(entry)
    )
  );
  return ctx.values.stage
    ? stage({ ...ctx, isMemory }, status)
    : show({ ...ctx, isMemory }, status);
};

export default changed;
