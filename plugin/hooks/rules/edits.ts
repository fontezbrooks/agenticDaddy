// edits (PostToolUse, PostToolUseFailure): record what changed and whether a check ran
// (hooks spec 5.3), and leave a due mark beside the /ad:index map after a `gh pr merge` that exited
// 0 (spec "Index on first run"). At PreToolUse it keeps origin's commit before such a merge runs.
// No output, nothing blocked.
// A Bash command that exits 0 arrives as PostToolUse. One that exits non-zero arrives as
// PostToolUseFailure with error "Exit code N" (spike S4).
import { readFileSync } from "node:fs";
import path from "node:path";

import { recordCheck } from "../lib/checks.ts";
import { isMinimal } from "../lib/flags.ts";
import type { Env } from "../lib/flags.ts";
import { baseCommit, dueLine, mapPlace } from "../lib/index-map.ts";
import type { MapPlace } from "../lib/index-map.ts";
import { writeSignal } from "../lib/ledger.ts";
import { at, textAt } from "../lib/read.ts";
import {
  commandOf,
  parts,
  segments,
  words,
  withoutHeredocs,
  withoutRedirects,
} from "../lib/shell.ts";
import {
  gitInfo,
  isSessionId,
  read,
  update,
  writeAtomic,
} from "../lib/state.ts";
import type { HookInput, RuleRun } from "../lib/types.ts";

const EDIT_TOOLS: ReadonlySet<unknown> = new Set([
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
]);
const NO_CHECK_NEEDED = /\.(?:md|txt)$/iu;
const CHECK = /\b(?:tests?|vitest|jest|pytest|tsc|lint|eslint)\b|--test\b/u;
// ponytail: a first word that never runs a check, so "cat test.txt" is not a check.
// Replace with a list of known runners if a false pass ever shows up.
const NOT_A_RUNNER: ReadonlySet<string | undefined> = new Set([
  "test",
  "[",
  "[[",
  "ls",
  "cat",
  "echo",
  "printf",
  "git",
  "gh",
  "mkdir",
  "cd",
  "rm",
  "cp",
  "mv",
  "touch",
  "grep",
  "rg",
  "find",
  "head",
  "tail",
  "sed",
  "awk",
  "wc",
  "open",
  "code",
  "which",
  "export",
]);

// .agenticdaddy.json at the repo root, or {} when there is none or it can't be read.
// Whatever JSON it holds: its fields are read with at().
const projectConfig = (cwd: unknown): unknown => {
  const root = gitInfo(cwd)?.root;
  if (!root) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(path.join(root, ".agenticdaddy.json"), "utf-8")
    );
    return parsed ?? {};
  } catch {
    return {};
  }
};

export const projectChecks = (cwd: unknown): string[] => {
  const checks = at(projectConfig(cwd), "checks");
  return Array.isArray(checks)
    ? checks.filter((c): c is string => typeof c === "string" && c !== "")
    : [];
};

const DESIGN_DIR = "docs/design";

// Where /ad:design writes (plugin spec 6.3), relative to the repo root: `designDir`, else
// docs/design. A value that is absolute or leaves the repo is ignored.
export const projectDesignDir = (cwd: unknown): string => {
  const designDir = at(projectConfig(cwd), "designDir");
  if (typeof designDir !== "string") {
    return DESIGN_DIR;
  }
  const dir = path.normalize(designDir).replace(/[\\/]+$/u, "");
  return dir === "" ||
    dir === "." ||
    path.isAbsolute(dir) ||
    dir.split(/[\\/]/u).includes("..")
    ? DESIGN_DIR
    : dir;
};

// "npm install eslint" names a check tool but runs none.
const PACKAGE_MANAGERS: ReadonlySet<string | undefined> = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "pip",
  "pip3",
  "uv",
  "brew",
  "cargo",
  "go",
  "gem",
  "apt",
  "apt-get",
]);
const INSTALL_WORDS: ReadonlySet<string | undefined> = new Set([
  "install",
  "i",
  "add",
  "remove",
  "rm",
  "uninstall",
  "update",
  "upgrade",
  "ci",
  "get",
]);

// ad.ts runs a task's check itself and records the result (lib/checks.ts). Its own exit
// code is not the check's: `ad.ts red` exits 0 when the check failed. ad.mjs is its name
// before the TypeScript port, and a call of it in an old record still counts.
const runsAd = (all: readonly string[]): boolean =>
  all.some((word) => /(?:^|\/)ad\.(?:ts|mjs)$/u.test(word));

// The words of what a segment runs, read past timeout, env, sudo and the other wrappers in front
// (lib/shell.ts): "timeout 60 npm test" is judged as "npm test". Empty when the wrapper runs no
// command, as command -v does.
const runWords = (text: string): readonly string[] => commandOf(text).words;

const isCheckSegment = (text: string): boolean => {
  const all = runWords(text);
  const [first, second] = all;
  if (all.length === 0 || runsAd(all)) {
    return false;
  }
  // negated: exit 0 means the check failed
  if (first === "!") {
    return false;
  }
  if (
    NOT_A_RUNNER.has(first) ||
    (PACKAGE_MANAGERS.has(first) && INSTALL_WORDS.has(second))
  ) {
    return false;
  }
  return CHECK.test(text);
};

// A segment that is a check: by its words, or because it holds one of the project's own check commands.
const isCheckPart = (text: string, own: readonly string[]): boolean =>
  isCheckSegment(text) ||
  (!runsAd(runWords(text)) && own.some((pattern) => text.includes(pattern)));

const isCheck = (command: string, cwd: unknown): boolean =>
  projectChecks(cwd).some((pattern) => command.includes(pattern)) ||
  segments(command).some(isCheckSegment);

// Does exit 0 for the whole command prove the check passed? Only when the check must have
// run and its failure must have failed the command:
//   - it is not right after ||, where the shell may skip it ("true || npm test")
//   - it is joined to everything after it by &&. After ; || | or a newline a later command
//     sets the exit code, so "npm test; echo done" and "npm test | tail" prove nothing.
// The index of the first part that is wanted, must have run, and whose failure fails the command, or -1.
const provenPart = (
  command: string,
  isWanted: (text: string) => boolean
): number => {
  const all = parts(command);
  const mustRun = (i: number): boolean =>
    i === 0 || all[i - 1]?.separator !== "||";
  const failsThrough = (i: number): boolean =>
    all
      .slice(i)
      .every((part) => part.separator === "&&" || part.separator === "");
  return all.findIndex(
    (part, i) => isWanted(part.text) && mustRun(i) && failsThrough(i)
  );
};

const successProvesCheck = (command: string, cwd: unknown): boolean => {
  const own = projectChecks(cwd);
  return provenPart(command, (text) => isCheckPart(text, own)) !== -1;
};

// The merge a command made, as the reason of a due mark, or null. `gh pr merge` sets auto-merge with
// --auto and merges another repository with -R: neither changes this one now. After a cd the
// repository is not the one the event names.
const NOT_NOW = /^(?:--auto|--disable-auto|-R.*|--repo(?:=.*)?)$/u;
const PULL_NUMBER = /^(?:\d+|https?:\/\/\S+\/pull\/(?<n>\d+)\/?)$/u;
const MOVES = new Set(["cd", "pushd"]);

// The first word of a part, as a cd would be read: past redirections (2>/dev/null cd dir moves),
// but not past timeout or env, which run a cd in a child process that moves nothing.
const movedBy = (text: string): string =>
  words(withoutRedirects(text))[0] ?? "";

const mergeOf = (text: string): string[] | null => {
  const { words: all, dirs } = commandOf(text);
  const [program = "", sub, verb, ...rest] = all;
  return path.basename(program) === "gh" &&
    sub === "pr" &&
    verb === "merge" &&
    dirs.length === 0 &&
    !rest.some((word) => NOT_NOW.test(word))
    ? rest
    : null;
};

const mergedPullRequest = (command: string): string | null => {
  const all = parts(command);
  const merge = provenPart(command, (text) => mergeOf(text) !== null);
  const before = all.slice(0, Math.max(merge, 0));
  if (merge === -1 || before.some((part) => MOVES.has(movedBy(part.text)))) {
    return null;
  }
  const args = mergeOf(all[merge]?.text ?? "") ?? [];
  const found = args.map((word) => word.match(PULL_NUMBER)).find(Boolean);
  const n = found?.groups?.n ?? found?.[0];
  return n ? `pull request ${n} merged` : "a pull request merged";
};

// Why a foreground Bash call marks the map due once it exits 0, or null when it does not.
const mergeWhy = (input: HookInput): string | null => {
  const typed = textAt(input, "tool_input", "command");
  return typed === undefined || at(input, "tool_input", "run_in_background")
    ? null
    : mergedPullRequest(withoutHeredocs(typed));
};

// Before a merge runs: origin's commit now, kept for this call. A pull in the same command
// moves origin before PostToolUse can read it.
const keepMergeBase = (input: HookInput, env: Env): void => {
  const id = textAt(input, "tool_use_id");
  const place =
    mergeWhy(input) === null ? null : mapPlace(at(input, "cwd"), env);
  const commit = place === null ? null : baseCommit(place);
  if (id !== undefined && commit !== null) {
    update(at(input, "session_id"), (s) => ({
      ...s,
      mergeBase: { id, commit },
    }));
  }
};

// origin's commit from the start of this call, else as it is now.
const commitBefore = (input: HookInput, place: MapPlace): string | null => {
  const id = textAt(input, "tool_use_id");
  const session = at(input, "session_id");
  const kept =
    id !== undefined && isSessionId(session) ? read(session).mergeBase : null;
  return kept !== null && kept.id === id ? kept.commit : baseCommit(place);
};

// A merge in this session leaves a due mark beside the map: the next first prompt asks for it again.
const markMerge = (input: HookInput, env: Env): void => {
  const why = mergeWhy(input);
  const place = why === null ? null : mapPlace(at(input, "cwd"), env);
  if (why !== null && place !== null) {
    // gh fetches nothing: origin's branch is the one before the merge. The mark stays pending
    // until a fetch moves origin past it (bin/commands/index.ts).
    writeAtomic(
      place.due,
      dueLine(why, `pending:${commitBefore(input, place) ?? ""}`)
    );
  }
};

const recordEdit = (input: HookInput, env: Env): void => {
  const file =
    at(input, "tool_input", "file_path") ??
    at(input, "tool_input", "notebook_path");
  if (typeof file !== "string" || !gitInfo(path.dirname(file))) {
    return;
  }
  const add = (list: readonly string[]): readonly string[] =>
    list.includes(file) ? list : [...list, file];
  // Markdown and text go into `edited` only, so a docs-only session still stops freely.
  const needsCheck = !NO_CHECK_NEEDED.test(file);
  const session = at(input, "session_id");
  let wasLogged = true;
  update(session, (s) => {
    wasLogged = s.isEditLogged;
    return {
      ...s,
      edited: add(s.edited),
      changed: needsCheck ? add(s.changed) : s.changed,
      unverified: needsCheck ? true : s.unverified,
      // the change is being made, so the thinking is over (rules/verb.ts)
      isBrainstorming: false,
      isEditLogged: true,
    };
  });
  // The first edit after a recorded check starts a stretch: one ledger line for it (RSI increment 3).
  if (!wasLogged) {
    writeSignal(session, at(input, "cwd"), { event: "edit" }, env);
  }
};

const recordBash = (input: HookInput, failed: boolean, env: Env): void => {
  const typed = textAt(input, "tool_input", "command");
  if (typed === undefined || at(input, "is_interrupt")) {
    return;
  }
  const command = withoutHeredocs(typed);
  const cwd = at(input, "cwd");
  if (!isCheck(command, cwd)) {
    return;
  }
  // A background launch reports that the command started, not how it ended.
  if (
    at(input, "tool_input", "run_in_background") ||
    at(input, "tool_response", "backgroundTaskId")
  ) {
    return;
  }
  if (!failed && !successProvesCheck(command, cwd)) {
    return;
  }
  const exit = failed
    ? Number(
        String(at(input, "error")).match(/Exit code (?<code>\d+)/u)?.groups
          ?.code ?? 1
      )
    : 0;
  recordCheck(at(input, "session_id"), command, exit);
  writeSignal(
    at(input, "session_id"),
    cwd,
    { event: "check", exit, check: command },
    env
  );
};

// In minimal only the ledger part runs: edits and checks are recorded, and no merge base is kept
// and no map is marked due (lib/flags.ts runs this rule there only after a tool call).
const edits: RuleRun = (input, { event, env }) => {
  const tool = at(input, "tool_name");
  const isFull = !isMinimal(env);
  if (event === "PreToolUse") {
    if (tool === "Bash" && isFull) {
      keepMergeBase(input, env);
    }
  } else if (EDIT_TOOLS.has(tool)) {
    recordEdit(input, env);
  } else if (tool === "Bash") {
    recordBash(input, event === "PostToolUseFailure", env);
    if (event === "PostToolUse" && isFull) {
      markMerge(input, env);
    }
  }
  return null;
};

export default edits;
