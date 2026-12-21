// edits (PostToolUse, PostToolUseFailure): record what changed and whether a check ran
// (hooks spec 5.3). No output, nothing blocked.
// A Bash command that exits 0 arrives as PostToolUse. One that exits non-zero arrives as
// PostToolUseFailure with error "Exit code N" (spike S4).
import { readFileSync } from "node:fs";
import path from "node:path";

import { recordCheck } from "../lib/checks.ts";
import { at, textAt } from "../lib/read.ts";
import { commandOf, parts, segments, withoutHeredocs } from "../lib/shell.ts";
import { update, gitInfo } from "../lib/state.ts";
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
const successProvesCheck = (command: string, cwd: unknown): boolean => {
  const all = parts(command);
  const own = projectChecks(cwd);
  const mustRun = (i: number): boolean =>
    i === 0 || all[i - 1]?.separator !== "||";
  const failsThrough = (i: number): boolean =>
    all
      .slice(i)
      .every((part) => part.separator === "&&" || part.separator === "");
  return all.some(
    (part, i) => isCheckPart(part.text, own) && mustRun(i) && failsThrough(i)
  );
};

const recordEdit = (input: HookInput): void => {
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
  update(at(input, "session_id"), (s) => ({
    ...s,
    edited: add(s.edited),
    changed: needsCheck ? add(s.changed) : s.changed,
    unverified: needsCheck ? true : s.unverified,
    // the change is being made, so the thinking is over (rules/verb.ts)
    isBrainstorming: false,
  }));
};

const recordBash = (input: HookInput, failed: boolean): void => {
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
};

const edits: RuleRun = (input, { event }) => {
  const tool = at(input, "tool_name");
  if (EDIT_TOOLS.has(tool)) {
    recordEdit(input);
  } else if (tool === "Bash") {
    recordBash(input, event === "PostToolUseFailure");
  }
  return null;
};

export default edits;
