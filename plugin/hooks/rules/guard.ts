// guard (PreToolUse Bash): deny the commands in hooks spec 5.2, and nothing else.
// It denies, never asks: a headless session has nobody to ask. A denied command that is
// retried unchanged is denied again. The threat is a careless model, not an attacker,
// so this matches tokens and does not try to catch deliberate evasion.
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { disabled, isObserve, mergeMode } from "../lib/flags.ts";
import type { Env } from "../lib/flags.ts";
import { maskCommand } from "../lib/mask.ts";
import { mergesIn, readMerges } from "../lib/merge.ts";
import { at, textAt } from "../lib/read.ts";
import {
  commandOf,
  parts,
  programName,
  withoutRedirects,
  words,
} from "../lib/shell.ts";
import {
  gitInfo,
  commonGitDir,
  isSessionId,
  observe,
  read,
  update,
} from "../lib/state.ts";
import type { HookInput, PreToolUseDeny, RuleRun } from "../lib/types.ts";

type IsDirty = (dir: string) => boolean;

const ATTRIBUTION = [
  /co-authored-by:\s*claude/iu,
  /generated with \[?claude code/iu,
  /🤖/u,
];
const PROTECTED = ["main", "master"];

const hasShortFlag = (args: readonly string[], letter: string): boolean =>
  args.some((a) => new RegExp(`^-[A-Za-z]*${letter}[A-Za-z]*$`, "u").test(a));

interface GitCommand {
  config: string[];
  dir: string;
  sub: string | undefined;
  args: string[];
}

// git [-c k=v] [-C path] <sub> ...   `dir` is where git will run: cwd, moved by each -C.
const gitCommand = (tokens: readonly string[], cwd = "."): GitCommand => {
  const config: string[] = [];
  let dir = cwd;
  let i = 1;
  while (i < tokens.length && (tokens[i] ?? "").startsWith("-")) {
    if (tokens[i] === "-c") {
      config.push(tokens[i + 1] ?? "");
    }
    if (tokens[i] === "-C") {
      dir = path.resolve(dir, tokens[i + 1] ?? ".");
    }
    i += tokens[i] === "-c" || tokens[i] === "-C" ? 2 : 1;
  }
  return { config, dir, sub: tokens[i], args: tokens.slice(i + 1) };
};

const isGitCommit = (segment: string): boolean => {
  const tokens = commandOf(segment).words;
  return (
    programName(tokens[0] ?? "") === "git" &&
    gitCommand(tokens).sub === "commit"
  );
};

// The one child process guard ever starts, and only for reset --hard, clean -f and checkout -- .
const hasChanges = (cwd: string): boolean => {
  const r = spawnSync("git", ["status", "--porcelain"], {
    cwd,
    encoding: "utf-8",
  });
  return r.status === 0 && r.stdout.trim() !== "";
};

const defaultBranch = (cwd: string, remote: string): string | null => {
  const gitDir = commonGitDir(cwd);
  if (!gitDir) {
    return null;
  }
  try {
    // ponytail: reads the loose ref only. If origin/HEAD is packed, main and master still protect.
    const head = readFileSync(
      path.join(gitDir, "refs", "remotes", remote, "HEAD"),
      "utf-8"
    ).trim();
    const prefix = `ref: refs/remotes/${remote}/`;
    return head.startsWith(prefix) ? head.slice(prefix.length) : null;
  } catch {
    return null;
  }
};

// The remote branch `git push` with no refspec would update ("origin/main" -> "main"), or null.
const pushTarget = (cwd: string, remote: string): string | null => {
  const r = spawnSync(
    "git",
    ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{push}"],
    { cwd, encoding: "utf-8" }
  );
  const name = r.status === 0 ? r.stdout.trim() : "";
  return name.startsWith(`${remote}/`) ? name.slice(remote.length + 1) : null;
};

const refTarget = (refspec: string, current: string): string => {
  const target = (refspec.replace(/^\+/u, "").split(":").pop() ?? "").replace(
    /^refs\/heads\//u,
    ""
  );
  return target === "HEAD" || target === "@" ? current : target;
};

const checkPush = (args: readonly string[], cwd: string): string | null => {
  if (args.includes("--no-verify")) {
    return "git push --no-verify skips the pre-push hook. Push without it and fix what the hook reports.";
  }
  const [remote = "origin", ...refspecs] = args.filter(
    (a) => !a.startsWith("-")
  );
  // --mirror forces by itself.
  const forced =
    args.some(
      (a) =>
        a === "--force" ||
        a === "--mirror" ||
        a.startsWith("--force-with-lease")
    ) ||
    hasShortFlag(args, "f") ||
    refspecs.some((r) => r.startsWith("+"));
  if (!forced) {
    return null;
  }
  if (
    args.includes("--all") ||
    args.includes("--branches") ||
    args.includes("--mirror")
  ) {
    return "A forced push of every branch rewrites main. Push one feature branch by name instead.";
  }
  const protectedNames = new Set(
    [...PROTECTED, defaultBranch(cwd, remote)].filter((name): name is string =>
      Boolean(name)
    )
  );
  // what a bare push, HEAD or @ pushes
  const current = gitInfo(cwd)?.branch ?? "";
  // Where a push with no refspec lands depends on git config (push.default, the tracked
  // branch), so ask git. One process, and only for a forced push with no refspec.
  const bareTarget = (): string => pushTarget(cwd, remote) ?? current;
  const targets = refspecs.length
    ? refspecs.map((r) => refTarget(r, current))
    : [bareTarget()];
  // A wildcard, or the matching refspec ":" (an empty destination), pushes many branches at once.
  if (refspecs.length && targets.some((t) => t.includes("*") || t === "")) {
    return "A forced push of many branches at once can rewrite main. Push to a feature branch by name instead.";
  }
  const hit = targets.find((t) => protectedNames.has(t));
  return hit
    ? `A forced push to ${hit} rewrites shared history. Push to a feature branch and open a PR, or push to ${hit} without force.`
    : null;
};

const checkCommit = (args: readonly string[]): string | null => {
  const takesValue = new Set([
    "-m",
    "-F",
    "-C",
    "-c",
    "--message",
    "--file",
    "--author",
    "--date",
  ]);
  const flags = args.filter((_, i) => !takesValue.has(args[i - 1] ?? ""));
  if (flags.includes("--no-verify") || hasShortFlag(flags, "n")) {
    return "git commit --no-verify skips the commit hooks. Commit without it and fix what the hook reports.";
  }
  return null;
};

// oxlint-disable-next-line require-unicode-regexp -- i flag: with u, ſ (U+017F) and K (U+212A) would match s and k
const HOOKS_PATH = /^core\.hookspath$/i;
// A word the shell may turn into other words, or a redirect: guard can't tell what git gets.
const UNCLEAR_WORD = /[$`\\*?[{(<>]/u;

interface ReadForm {
  // the options that take no value
  flags: ReadonlySet<string>;
  // the options that take the next word, or a value after "="
  values: ReadonlySet<string>;
}

const READ_FLAGS = [
  "--global",
  "--local",
  "--system",
  "--worktree",
  "--show-origin",
  "--show-scope",
  "-z",
  "--null",
  "--name-only",
];
const READ_VALUES = ["--file", "-f", "--type", "--default"];

// The `git config` options that only read: with no subcommand, after `get`, after `list`.
const READ_FORMS: Readonly<Record<"" | "get" | "list", ReadForm>> = {
  "": {
    flags: new Set([
      ...READ_FLAGS,
      "--get",
      "--get-all",
      "--get-regexp",
      "--get-urlmatch",
      "--list",
      "-l",
    ]),
    values: new Set(READ_VALUES),
  },
  get: {
    flags: new Set([...READ_FLAGS, "--all", "--regexp"]),
    values: new Set([...READ_VALUES, "--url"]),
  },
  list: { flags: new Set(READ_FLAGS), values: new Set(READ_VALUES) },
};

// Whether `git config <args>` only reads core.hooksPath, the way git 2.56.1 reads the words: a
// subcommand comes first, a value option takes the next word whatever it is, options stop at the
// name, and a word after the name is a value, also one that looks like an option. Only
// --get-urlmatch takes one more word, its URL. Anything else is not a read guard can be sure of.
const isHooksPathRead = (args: readonly string[]): boolean => {
  if (args.some((a) => UNCLEAR_WORD.test(a))) {
    return false;
  }
  const [first] = args;
  const subcommand = first === "get" || first === "list" ? first : "";
  const form = READ_FORMS[subcommand];
  let isUrlMatch = false;
  let i = subcommand ? 1 : 0;
  while ((args[i] ?? "").startsWith("-")) {
    const option = args[i] ?? "";
    // --name=value
    const equals = option.indexOf("=");
    if (equals !== -1 && form.values.has(option.slice(0, equals))) {
      i += 1;
    } else if (form.values.has(option)) {
      i += 2;
    } else if (form.flags.has(option)) {
      isUrlMatch ||= option === "--get-urlmatch";
      i += 1;
    } else {
      return false;
    }
  }
  const after = args.length - i - 1;
  return HOOKS_PATH.test(args[i] ?? "") && after <= (isUrlMatch ? 1 : 0);
};

// A long option of git that `word` names, also cut short as git allows ("--rem"). A cut that fits
// more than one option is an error in git, so counting it costs nothing.
const isLongOption = (word: string, name: string): boolean =>
  word.length > 2 && name.startsWith(word);

// The options of git config that take a value, from `git config -h` (2.56.1). A short one in a
// group takes the rest of the group, or the next word when it is the last letter.
const CONFIG_VALUES = [
  "--blob",
  "--comment",
  "--default",
  "--file",
  "--type",
  "--url",
  "--value",
];
const CONFIG_VALUE_LETTER = /[ft]/u;
const CONFIG_SUBCOMMANDS = new Set([
  "edit",
  "get",
  "list",
  "remove-section",
  "rename-section",
  "set",
  "unset",
]);
// A group of short options: one dash and a letter. What follows a letter that takes a value is
// that value, whatever it holds ("-ef.git/config").
const SHORT_GROUP = /^-[A-Za-z]/u;

// Where the first short option that takes a value stands in a group ("-zf" -> 1), or -1.
const valueLetterAt = (word: string): number =>
  word.slice(1).search(CONFIG_VALUE_LETTER);

const takesNextWord = (word: string): boolean => {
  if (word.startsWith("--")) {
    return (
      !word.includes("=") &&
      CONFIG_VALUES.some((name) => isLongOption(word, name))
    );
  }
  const valueAt = valueLetterAt(word);
  return valueAt !== -1 && valueAt === word.length - 2;
};

// -e alone or in a group of short options ("-ze"), before a letter that takes the rest ("-fe" is
// the file e, "-ef.git/config" edits .git/config).
const hasEditLetter = (word: string): boolean => {
  if (!SHORT_GROUP.test(word)) {
    return false;
  }
  const valueAt = valueLetterAt(word);
  return word.slice(1, valueAt === -1 ? undefined : valueAt + 1).includes("e");
};

interface ConfigWords {
  sub: string;
  options: string[];
  operands: string[];
}

// The words of `git config <args>` as git 2.56.1 reads them: a subcommand first, then options up
// to the first word that is not one; that word and all after it are operands, also one that looks
// like an option. A value option takes the next word unless its value is attached. -- ends
// nothing here: `git config -- --edit` still opens the editor.
const configWords = (args: readonly string[]): ConfigWords => {
  const [first = ""] = args;
  const sub = CONFIG_SUBCOMMANDS.has(first) ? first : "";
  const options: string[] = [];
  let i = sub ? 1 : 0;
  while ((args[i] ?? "").startsWith("-")) {
    const word = args[i] ?? "";
    options.push(word);
    i += takesNextWord(word) ? 2 : 1;
  }
  return { operands: args.slice(i), options, sub };
};

// Whether `git config <args>` can change core.hooksPath without naming it: an editor on the whole
// file, or the core section removed, or renamed from or into (git merges a section renamed into
// core). Section names are matched in any case.
const changesCore = (args: readonly string[]): boolean => {
  const { sub, options, operands } = configWords(args);
  const isEdit =
    sub === "edit" ||
    options.some((o) => isLongOption(o, "--edit") || hasEditLetter(o));
  if (isEdit) {
    return true;
  }
  const isSectionChange =
    sub === "remove-section" ||
    sub === "rename-section" ||
    options.some(
      (o) =>
        isLongOption(o, "--remove-section") ||
        isLongOption(o, "--rename-section")
    );
  return isSectionChange && operands.some((o) => o.toLowerCase() === "core");
};

const checkGit = (
  tokens: readonly string[],
  cwd: string,
  isDirty: IsDirty
): string | null => {
  const { config, dir, sub, args } = gitCommand(tokens, cwd);
  // oxlint-disable-next-line require-unicode-regexp -- i flag: with u, ſ (U+017F) and K (U+212A) would match s and k
  if (config.some((c) => /^core\.hookspath=/i.test(c))) {
    return "Setting core.hooksPath turns the git hooks off. Run the command without it and fix what the hook reports.";
  }
  if (
    sub === "config" &&
    args.some((a) => HOOKS_PATH.test(a)) &&
    !isHooksPathRead(args)
  ) {
    return "Changing core.hooksPath turns the git hooks off. Leave it alone and fix what the hook reports.";
  }
  if (sub === "config" && changesCore(args)) {
    return "git config --edit, and removing or renaming the core section, can change core.hooksPath, which turns the git hooks off. Set the one setting you need by name instead (git config <name> <value>).";
  }
  if (sub === "commit") {
    return checkCommit(args);
  }
  if (sub === "push") {
    return checkPush(args, dir);
  }
  const destructive =
    (sub === "reset" && args.includes("--hard")) ||
    (sub === "clean" &&
      (hasShortFlag(args, "f") || args.includes("--force"))) ||
    (sub === "checkout" &&
      args.includes("--") &&
      args[args.indexOf("--") + 1] === ".");
  if (destructive && isDirty(dir)) {
    return `git ${sub} would delete uncommitted changes in this work tree. Commit or stash them first (git stash -u), then run it again.`;
  }
  return null;
};

const isInside = (target: string, folder: string): boolean =>
  target === folder ||
  target.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

// `cwd` is where the delete runs. `project` is the session's project, which a cd does not change.
const checkRm = (
  tokens: readonly string[],
  cwd: string,
  env: Env,
  project: string
): string | null => {
  const args = tokens.slice(1);
  const flags = args.filter((a) => a.startsWith("-"));
  const recursive =
    hasShortFlag(flags, "r") ||
    hasShortFlag(flags, "R") ||
    flags.includes("--recursive");
  const force = hasShortFlag(flags, "f") || flags.includes("--force");
  if (!recursive || !force) {
    return null;
  }
  const home = env.HOME ?? "";
  const temp = [
    tmpdir(),
    env.TMPDIR,
    "/tmp",
    "/private/tmp",
    "/var/folders",
    "/private/var/folders",
  ]
    .filter((t): t is string => Boolean(t))
    .map((t) => path.resolve(t));
  for (const raw of args.filter((a) => !a.startsWith("-"))) {
    const expanded = raw
      .replace(/^~(?=$|\/)/u, home)
      .replaceAll(/\$\{?HOME\}?/gu, home);
    // ponytail: a path built from another variable or a glob can't be resolved here, so it passes.
    if (/[$*?`]/u.test(expanded)) {
      continue;
    }
    const target = path.resolve(cwd, expanded);
    if (target === "/" || target === path.resolve(home)) {
      return `rm -rf on ${raw} would delete far more than this project. Name the exact folder inside the project instead.`;
    }
    const allowed =
      isInside(target, project) ||
      temp.some((t) => isInside(target, t) && target !== t);
    if (/(?:^|\/)\.\.\/?$/u.test(raw) || !allowed) {
      return `rm -rf on ${raw} is outside the project (${project}) and the temp folders. Delete only paths inside the project, or leave it for the person to remove.`;
    }
  }
  return null;
};

// Where a `cd` segment leaves the shell, or the same folder when the target can't be known.
const afterCd = (tokens: readonly string[], dir: string, env: Env): string => {
  const home = env.HOME ?? "";
  const target = (tokens[1] ?? "~")
    .replace(/^~(?=$|\/)/u, home)
    .replaceAll(/\$\{?HOME\}?/gu, home);
  const isKnown = !/[$*?`]/u.test(target) && target !== "-" && target !== "";
  const next = path.resolve(dir, target);
  // A cd that fails in the real shell leaves it where it was.
  return isKnown && statSync(next, { throwIfNoEntry: false })?.isDirectory()
    ? next
    : dir;
};

// Where a command behind env -C runs: each folder in turn, read the way a cd is.
const afterChdir = (
  chdirs: readonly string[],
  dir: string,
  env: Env
): string => {
  let where = dir;
  for (const to of chdirs) {
    where = afterCd(["cd", to], where, env);
  }
  return where;
};

// `isDirty` says whether a folder's work tree holds uncommitted changes.
export const reasonToDeny = (
  command: string,
  cwd: string,
  env: Env,
  isDirty: IsDirty = hasChanges
): string | null => {
  const all = parts(command);
  let reason: string | null = null;
  if (
    ATTRIBUTION.some((p) => p.test(command)) &&
    all.some((part) => isGitCommit(part.text))
  ) {
    return 'The commit message carries AI attribution (Co-Authored-By: Claude, "Generated with Claude Code" or a robot trailer). Remove those lines and commit again.';
  }
  const project = gitInfo(cwd)?.root ?? cwd;
  // Every folder the shell could be in at this point. A cd replaces them only when it is
  // certain to have run before what follows: joined to it by && and not skippable after ||.
  // Otherwise the old folders stay in play and each command is checked in all of them.
  let dirs = [cwd];
  // The reason a command denies, in a folder the shell could be in.
  const checkTokens = (
    tokens: readonly string[],
    dir: string
  ): string | null => {
    // a program named by its path counts: /usr/bin/git is git
    const program = programName(tokens[0] ?? "");
    if (program === "git") {
      return checkGit(tokens, dir, isDirty);
    }
    return program === "rm" ? checkRm(tokens, dir, env, project) : null;
  };
  for (const [i, part] of all.entries()) {
    if (reason) {
      break;
    }
    // 2>/dev/null cd dir moves the shell as cd dir does.
    const tokens = words(withoutRedirects(part.text));
    if (tokens[0] === "cd") {
      const moved = dirs.map((dir) => afterCd(tokens, dir, env));
      const certain = part.separator === "&&" && all[i - 1]?.separator !== "||";
      const next = new Set(certain ? [] : dirs);
      for (const dir of moved) {
        next.add(dir);
      }
      dirs = [...next];
      continue;
    }
    // A program in front (timeout 5, env X=1) starts the command; env -C moves where it runs.
    const run = commandOf(part.text);
    for (const dir of dirs) {
      reason ??= checkTokens(run.words, afterChdir(run.dirs, dir, env));
    }
  }
  return reason;
};

const MERGE_DENIED =
  "agenticDaddy guard: the merge switch is off for this job, so an agent may not merge a pull request. The person merges it, or starts a job with the switch on: /ad:task --merge <the job>. Do not try another way to merge.";
const MERGE_ONCE =
  "agenticDaddy guard: the merge switch lets one merge through, and this command line holds more than one. Merge the one pull request of this job alone. Do not try another way to merge.";
const MERGE_REPEATED =
  "agenticDaddy guard: the merge switch lets one merge through, and this command line merges inside a loop or a program that repeats its command (for, while, until, select, xargs, parallel, find -exec, watch), or in a shell function, which can merge more than once. Merge the one pull request of this job alone, with no loop or function around it. Do not try another way to merge.";
const MERGE_IN_CHECK =
  "A check that merges a pull request changes more than the work.";

// The same rules for a command a plan makes ad.ts run. The guard hook sees only "ad.ts done T1",
// so without this a plan's check gets past it. A check runs after its task's change and before
// any commit, so the work tree counts as changed whatever it is right now. The switches for the
// hook don't count here: they would come from the environment of a command the model writes.
// Like guard, it reads the command line and not a script that line starts.
export const reasonToRefuseCheck = (
  command: string,
  cwd: string,
  env: Env
): string | null => {
  // A merge is refused whatever the switches say: no grant reaches a check (design 7.1, decision 9).
  const reason =
    reasonToDeny(command, cwd, env, () => true) ??
    (mergesIn(command) > 0 ? MERGE_IN_CHECK : null);
  return (
    reason &&
    `agenticDaddy guard: ${reason} A check only looks at the work. Write one that changes nothing it did not make.`
  );
};

const deny = (text: string): PreToolUseDeny => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: text,
  },
});

// Why a merge is refused: no grant, more than one merge, or one that can run more than once.
const mergeText = (hasGrant: boolean, isRepeated: boolean): string => {
  if (!hasGrant) {
    return MERGE_DENIED;
  }
  return isRepeated ? MERGE_REPEATED : MERGE_ONCE;
};

// The merge rule (design 7.1, decision 9). One merge that runs once and an unused grant of this
// turn: the grant is removed before the command runs, and it passes. A merge in a loop or behind
// xargs is handled as if there were no grant. Otherwise it is denied, or with denying off (the
// default) and in profile observe only written down. The state is read only for a merge, and a
// state that can't be read holds no grant.
const checkMerge = (
  input: HookInput,
  command: string,
  env: Env
): PreToolUseDeny | null => {
  const { count, isRepeated } = readMerges(command);
  if (count === 0 || disabled(env).has("merge")) {
    return null;
  }
  const session = at(input, "session_id");
  const grant = isSessionId(session) ? read(session).mergeGrant : null;
  const turn = at(input, "prompt_id");
  const isOfThisTurn =
    grant !== null &&
    (grant.turn === null || typeof turn !== "string" || grant.turn === turn);
  if (count === 1 && !isRepeated && isOfThisTurn) {
    update(session, (s) => ({ ...s, mergeGrant: null }));
    return null;
  }
  const text = mergeText(isOfThisTurn, isRepeated);
  if (mergeMode(env) === "deny" && !isObserve(env)) {
    return deny(text);
  }
  observe({
    session: session ?? null,
    rule: "merge",
    would: "deny",
    reason: text,
    detail: maskCommand(command).slice(0, 200),
  });
  return null;
};

const guard: RuleRun = (input, { env }) => {
  const command = textAt(input, "tool_input", "command");
  // the dispatcher denies
  if (command === undefined) {
    throw new Error("no command");
  }
  const cwd = textAt(input, "cwd") || process.cwd();
  const reason = reasonToDeny(command, cwd, env);
  if (!reason) {
    return checkMerge(input, command, env);
  }
  const text = `agenticDaddy guard: ${reason} (A real exception: the person sets AGENTICDADDY_DISABLED=guard for that run.)`;
  if (!isObserve(env)) {
    return deny(text);
  }
  observe({
    session: at(input, "session_id") ?? null,
    rule: "guard",
    would: "deny",
    reason: text,
    detail: maskCommand(command).slice(0, 200),
  });
  return checkMerge(input, command, env);
};

export default guard;
