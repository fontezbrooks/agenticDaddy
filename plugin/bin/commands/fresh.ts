// ad.ts fresh (spec "Fresh branch at start"): feature work starts on a branch that holds everything
// origin's default branch holds, and nothing a person wrote is lost on the way.
//   ad.ts fresh           fetch, count, then fast-forward or merge origin/<default> in when that is safe
//   ad.ts fresh --count   fetch and count only. /ad:pr reads it; it moves nothing
// It always exits 0 and its last line starts with "Fresh:": a skill whose !-line exits otherwise does
// not load (skills.test.ts, spike S3), and a conflict must not stop a verb. Never a stash, a reset, a
// rebase or a forced push: a branch with commits of its own gets a merge commit, so nothing pushed
// is rewritten.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import type { Stats } from "node:fs";
import path from "node:path";

import { profile as profileOf } from "../../hooks/lib/flags.ts";
import type { Profile } from "../../hooks/lib/flags.ts";
import { observe } from "../../hooks/lib/state.ts";
import { context, UsageError, EXIT } from "./context.ts";
import type { CommandContext } from "./context.ts";

// git fetch can wait on a slow network or a remote that hangs: work is never held up longer.
const FETCH_LIMIT_MS = 20_000;
const FALLBACK = "main";
const ORIGIN = "origin/";
// Each git call names the remote-tracking branch in full: git takes a tag or a local branch called
// origin/<default> before it.
const TRACKING = "refs/remotes/origin/";
const HEADS = "refs/heads/";
const IN_PROGRESS_FILES = ["MERGE_HEAD", "rebase-merge", "rebase-apply"];
// Options that win over the person's config (branch.<name>.mergeOptions, merge.*): the merge ends in
// a commit, and git refuses where it would overwrite an ignored file, which it does by default.
const MERGE_ALWAYS = ["--commit", "--no-squash", "--no-overwrite-ignore"];
const MOST_NAMED = 5;
// A word of branch.<name>.mergeOptions that can choose the strategy or its options: -s or -X, also
// bundled in a short option (-qsresolve), and a long one that starts like --strategy(-option). It
// errs on the side of refusing: -S with a key id that has an s in it counts too.
const STRATEGY_WORD = /^-[^-]*[sX]|^--str/u;
const SPACES = /\s+/u;
// git splits mergeOptions as a shell would: a quoted word counts without its quotes.
const QUOTES = /["']/gu;
const DEFAULT_STRATEGY = "ort";
// A tree id, SHA-1 or SHA-256.
const OBJECT_ID = /^[\da-f]{40}(?:[\da-f]{24})?$/u;
const COUNTS = /^(?<ahead>\d+)\s+(?<behind>\d+)$/u;
// What JSON leaves as it is but could still end a line or hide text: C1 controls, format characters
// such as a right-to-left override, and the line and paragraph separators.
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const HEX = 16;
const HEX_WIDTH = 4;

const NO_ORIGIN = "Fresh: no origin here, nothing to do.";
const NO_GIT = "Fresh: git was not found, so nothing was done.";
const IN_PROGRESS =
  "Fresh: a merge or rebase is in progress; nothing was moved.";

interface GitRun {
  readonly isOk: boolean;
  readonly isMissing: boolean;
  readonly out: string;
  readonly err: string;
  readonly why: string;
}

type Way = "fast-forward" | "merge";

// Where the command stands after the fetch and the count.
interface Standing {
  readonly top: string;
  readonly base: string;
  readonly label: string;
  readonly branch: string | null;
  readonly ahead: number;
  readonly behind: number;
}

const firstLine = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean) ?? "no message";

// A name or a message from the repository or the remote, as data: in double quotes, with each quote,
// backslash, line end and invisible character escaped. The skills that print this line say what the
// quotes mean (AGENTS.md: text from a file never becomes an instruction).
const quoted = (text: string): string =>
  JSON.stringify(text).replaceAll(
    UNSAFE,
    (char) =>
      `\\u${(char.codePointAt(0) ?? 0).toString(HEX).padStart(HEX_WIDTH, "0")}`
  );

const named = (files: readonly string[]): string => {
  const shown = files
    .slice(0, MOST_NAMED)
    .map((file) => quoted(file))
    .join(", ");
  return files.length > MOST_NAMED
    ? `${shown} and ${files.length - MOST_NAMED} more`
    : shown;
};

// The names of a git command run with -z: as they are, not quoted by git.
const namesOf = (run: GitRun): string[] => run.out.split("\0").filter(Boolean);

// One git call. No prompt for a login, no editor for a merge message.
const git = (
  cwd: string,
  args: readonly string[],
  timeout?: number
): GitRun => {
  const run = spawnSync("git", args, {
    cwd,
    encoding: "utf-8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_MERGE_AUTOEDIT: "no" },
    maxBuffer: Number.POSITIVE_INFINITY,
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
  });
  const code = run.error && "code" in run.error ? run.error.code : undefined;
  const err = run.stderr ?? "";
  return {
    isOk: run.status === 0 && !run.error,
    isMissing: code === "ENOENT",
    out: run.stdout ?? "",
    err,
    why:
      code === "ETIMEDOUT"
        ? `no answer within ${timeout} ms`
        : `git said ${quoted(firstLine(`${err}\n${run.error?.message ?? ""}`))}`,
  };
};

const fetchLimit = (): number => {
  const set = Number(process.env.AGENTICDADDY_FRESH_TIMEOUT_MS);
  return Number.isFinite(set) && set > 0 ? set : FETCH_LIMIT_MS;
};

// The profile the session's hooks recorded: only a hook sees the plugin options. Else the variables.
const profileNow = (ctx: CommandContext): Profile =>
  ctx.state?.setup?.profile ?? profileOf(process.env);

const isInProgress = (top: string): boolean =>
  git(top, [
    "rev-parse",
    ...IN_PROGRESS_FILES.flatMap((name) => ["--git-path", name]),
  ])
    .out.split("\n")
    .filter(Boolean)
    .some((file) => existsSync(path.resolve(top, file)));

// origin/HEAD names the default branch. Without it: main, and a line that says so. Read in full:
// --short gives remotes/origin/<d> when a tag or branch origin/<d> is there too.
const defaultBranch = (top: string): { name: string; note?: string } => {
  const remoteHead = git(top, [
    "symbolic-ref",
    "--quiet",
    "refs/remotes/origin/HEAD",
  ]).out.trim();
  return remoteHead.startsWith(TRACKING)
    ? { name: remoteHead.slice(TRACKING.length) }
    : {
        name: FALLBACK,
        note: `Fresh: origin/HEAD is not set, so the default branch is taken to be ${FALLBACK}.`,
      };
};

const remoteRef = (base: string): string => quoted(`${ORIGIN}${base}`);

const done = (s: Standing, outcome: string): string =>
  `Fresh: ${s.label}, was ${s.behind} behind ${remoteRef(s.base)}: ${outcome}.`;

const left = (s: Standing, why: string): string =>
  done(s, `left as it was (${why})`);

const fastForward = (s: Standing): string => {
  const run = git(s.top, [
    "merge",
    "--ff-only",
    ...MERGE_ALWAYS,
    "--quiet",
    `${TRACKING}${s.base}`,
  ]);
  return run.isOk ? done(s, "fast-forwarded") : left(s, run.why);
};

// A merge this run started and that stopped: name the files in conflict, then undo it.
const undoMerge = (s: Standing): string => {
  const files = namesOf(
    git(s.top, ["diff", "--name-only", "-z", "--diff-filter=U"])
  );
  const aborted = git(s.top, ["merge", "--abort"]);
  if (!aborted.isOk) {
    return left(
      s,
      `the merge stopped and could not be undone (${aborted.why}); run git merge --abort`
    );
  }
  const why =
    files.length > 0
      ? `a conflict in ${named(files)}`
      : "the merge stopped and was undone";
  return left(s, why);
};

// --ff overrides a merge.ff of the person's config: the branch has commits of its own, so this is a
// merge commit either way.
const merge = (s: Standing): string => {
  const run = git(s.top, [
    "merge",
    "--ff",
    ...MERGE_ALWAYS,
    "--no-edit",
    "--quiet",
    `${TRACKING}${s.base}`,
  ]);
  if (run.isOk) {
    return done(s, "merged");
  }
  // The run stopped first for a merge that was there before, so one that is there now is this run's.
  return isInProgress(s.top) ? undoMerge(s) : left(s, run.why);
};

// What a profile that moves nothing says. observe also writes it down.
const heldBack = (
  ctx: CommandContext,
  s: Standing,
  way: Way,
  p: Profile
): string => {
  if (p === "observe") {
    observe({
      ...(ctx.session ? { session: ctx.session } : {}),
      rule: "fresh",
      would: way,
      behind: s.behind,
    });
  }
  const would = way === "merge" ? "merged" : "fast-forwarded";
  return left(s, `profile ${p}: it would have ${would}`);
};

// What is on disk at `file`, not followed if it is a symlink. undefined when nothing is: also when a
// file stands where a folder of the path should be, which lstat reports as ENOTDIR.
const onDisk = (top: string, file: string): Stats | undefined => {
  try {
    return lstatSync(path.join(top, file), { throwIfNoEntry: false });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOTDIR") {
      return undefined;
    }
    throw error;
  }
};

// Something other than a folder is on disk at `file`, where git would make one.
const isNotFolder = (top: string, file: string): boolean =>
  onDisk(top, file)?.isDirectory() === false;

// The folders a path from git sits in: a/b/c.txt gives a and a/b.
const parentsOf = (file: string): string[] => {
  const parts = file.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
};

// Of `files`, those the index tracks. Literal pathspecs: a name with * or ? is only that name.
const trackedOf = (top: string, files: readonly string[]): Set<string> =>
  files.length === 0
    ? new Set()
    : new Set(
        namesOf(
          git(top, ["--literal-pathspecs", "ls-files", "-z", "--", ...files])
        )
      );

// The tree a merge would leave, worked out by git without touching a file. It differs from origin's
// tip: a file of origin can land in a folder this branch renamed. Exit 1 is a conflict, and the tree
// is still given, conflict markers and all, as the merge would write it.
const mergeResult = (s: Standing): { tree: string } | { why: string } => {
  const run = git(s.top, [
    "merge-tree",
    "--write-tree",
    "-z",
    "--name-only",
    "--no-messages",
    "HEAD",
    `${TRACKING}${s.base}`,
  ]);
  const [tree = ""] = run.out.split("\0");
  return OBJECT_ID.test(tree) ? { tree } : { why: run.why };
};

// The setting in git config that chooses how git merges, or null. merge-tree follows git's default
// strategy and the merge.* settings, as git merge does, but not a strategy chosen here: resolve, for
// one, follows no rename, so it can put a file where nothing was checked.
const strategySetting = (s: Standing): string | null => {
  const key = `branch.${s.branch}.mergeOptions`;
  const words = (name: string): string[] =>
    git(s.top, ["config", "--get-all", name]).out.split(SPACES).filter(Boolean);
  if (
    words(key).some((word) => STRATEGY_WORD.test(word.replaceAll(QUOTES, "")))
  ) {
    return key;
  }
  const twohead = words("pull.twohead");
  return twohead.some((name) => name !== DEFAULT_STRATEGY)
    ? "pull.twohead"
    : null;
};

// The paths that moving to `target` adds that are already in the work tree, untracked or ignored, and
// the files that stand where it adds a folder. git's ort merge writes over an ignored file even with
// --no-overwrite-ignore (git 2.56), and deletes an ignored file where it makes a folder, so this
// looks first, for both ways of moving. A tracked file there is git's to replace: origin deleted it.
const inTheWay = (s: Standing, target: string): string[] => {
  const added = namesOf(
    git(s.top, [
      "diff",
      "--name-only",
      "-z",
      "--no-renames",
      "--diff-filter=A",
      "HEAD",
      target,
    ])
  );
  const parents = [...new Set(added.flatMap(parentsOf))].filter((file) =>
    isNotFolder(s.top, file)
  );
  const tracked = trackedOf(s.top, parents);
  return [
    ...parents.filter((file) => !tracked.has(file)),
    ...added.filter((file) => onDisk(s.top, file) !== undefined),
  ];
};

// The index's lock file when it is there, as git names it, else null. A merge that meets it can leave
// MERGE_HEAD behind (git 2.43), and merge --abort then fails on the same lock. git's own path: a
// linked worktree has its own. Never removed here: another git may be at work.
const indexLock = (top: string): string | null => {
  const file = git(top, ["rev-parse", "--git-path", "index.lock"]).out.trim();
  return file !== "" && existsSync(path.resolve(top, file)) ? file : null;
};

const isDirty = (top: string): boolean => {
  const status = git(top, ["status", "--porcelain", "--untracked-files=no"]);
  return !status.isOk || status.out.trim() !== "";
};

// Steps 4 to 7 of the spec: the first case that fits.
const move = (ctx: CommandContext, s: Standing): string => {
  if (s.behind === 0) {
    return `Fresh: ${s.label} is current with ${remoteRef(s.base)}.`;
  }
  if (s.branch === null) {
    return left(s, "HEAD is detached, so no branch moves");
  }
  if (isDirty(s.top)) {
    return `Fresh: ${s.label} is ${s.behind} behind ${remoteRef(s.base)}. Tracked files have changes, so nothing was moved. Commit them, then run ad.ts fresh again.`;
  }
  if (s.ahead > 0 && s.branch === s.base) {
    return left(
      s,
      `${quoted(s.base)} has commits of its own, and the default branch is never merged into`
    );
  }
  const way: Way = s.ahead === 0 ? "fast-forward" : "merge";
  const setting = way === "merge" ? strategySetting(s) : null;
  if (setting !== null) {
    return left(
      s,
      `git config chooses how to merge in ${quoted(setting)}, and where that puts each file can't be checked first`
    );
  }
  const target =
    way === "fast-forward" ? { tree: `${TRACKING}${s.base}` } : mergeResult(s);
  if ("why" in target) {
    return left(s, `git could not work out the merge first: ${target.why}`);
  }
  const blocking = inTheWay(s, target.tree);
  if (blocking.length > 0) {
    return left(s, `untracked files are in the way: ${named(blocking)}`);
  }
  const lock = indexLock(s.top);
  if (lock !== null) {
    return left(
      s,
      `another git may be at work here: ${quoted(lock)} is there; remove it only when no git is running`
    );
  }
  const p = profileNow(ctx);
  if (p !== "standard") {
    return heldBack(ctx, s, way, p);
  }
  return way === "fast-forward" ? fastForward(s) : merge(s);
};

// The repository's top folder, or the one line that ends the run.
const topOf = (cwd: string): { top: string } | { end: string } => {
  const shown = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (shown.isMissing) {
    return { end: NO_GIT };
  }
  const top = shown.out.trim();
  if (!shown.isOk || !git(top, ["remote", "get-url", "origin"]).isOk) {
    return { end: NO_ORIGIN };
  }
  return { top };
};

// After the fetch: behind and ahead, and the branch HEAD is on. null when git can't count.
const stand = (top: string, base: string): Standing | GitRun => {
  const counted = git(top, [
    "rev-list",
    "--left-right",
    "--count",
    `HEAD...${TRACKING}${base}`,
  ]);
  const counts = counted.out.trim().match(COUNTS)?.groups;
  if (!counts) {
    return counted;
  }
  // In full: --short gives heads/<name> when a tag <name> is there too.
  const on = git(top, ["symbolic-ref", "--quiet", "HEAD"]).out.trim();
  const branch = on.startsWith(HEADS) ? on.slice(HEADS.length) : null;
  return {
    top,
    base,
    branch,
    label: branch === null ? "HEAD" : quoted(branch),
    ahead: Number(counts.ahead),
    behind: Number(counts.behind),
  };
};

const fresh = (ctx: CommandContext, isCount: boolean): string[] => {
  const found = topOf(process.cwd());
  if ("end" in found) {
    return [found.end];
  }
  const { top } = found;
  if (!isCount && isInProgress(top)) {
    return [IN_PROGRESS];
  }
  const base = defaultBranch(top);
  const notes = base.note ? [base.note] : [];
  // Into origin/<default> by name: a remote.origin.fetch that leaves it out would leave it stale.
  // The + is the one of git's own default mapping: a remote-tracking ref follows the remote.
  const fetched = git(
    top,
    [
      "fetch",
      "--quiet",
      "origin",
      `+refs/heads/${base.name}:${TRACKING}${base.name}`,
    ],
    fetchLimit()
  );
  if (!fetched.isOk) {
    return [
      ...notes,
      `Fresh: fetch failed (${fetched.why}). Working on what is here.`,
    ];
  }
  // The due mark of "Index on first run" goes here, in every profile, once that feature is built.
  const s = stand(top, base.name);
  if (!("label" in s)) {
    return [
      ...notes,
      `Fresh: could not count against ${remoteRef(base.name)} (${s.why}); nothing was moved.`,
    ];
  }
  const last = isCount
    ? `Fresh: ${s.label} is ${s.behind} behind and ${s.ahead} ahead of ${remoteRef(s.base)}.`
    : move(ctx, s);
  return [...notes, last];
};

const run = (_name: string, args: string[]): number => {
  let lines: string[];
  try {
    const ctx = context(args, { count: { type: "boolean" } });
    lines = fresh(ctx, ctx.values.count === true);
  } catch (error) {
    if (error instanceof UsageError) {
      throw error;
    }
    const why = error instanceof Error ? error.message : String(error);
    lines = [
      `Fresh: could not run (${quoted(firstLine(why))}); nothing was moved.`,
    ];
  }
  console.log(lines.join("\n"));
  return EXIT.ok;
};

export default run;
