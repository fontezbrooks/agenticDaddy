// fresh (UserPromptSubmit): once a session, one line that asks Claude to run `ad.ts fresh` before it
// changes a file, so feature work starts on a branch that holds all of origin's default branch (spec
// "Fresh branch at start"). A hook can't run the command, and must not wait for the network, so this
// rule only adds the line. It starts no process: it reads the session state and the git config.
// Silent where the command has nothing to do or runs anyway: outside a repository, with no remote
// origin, at a verb that runs it when it loads (task, plan, implement) or that only reads (index),
// at a prompt nobody wrote (an Orca worker's brief counts as written), and after it spoke once. The
// three verbs count as the line given.
import { readFileSync } from "node:fs";
import path from "node:path";

import { isWorkerBrief, typedByPerson, writerOf } from "../lib/prompt.ts";
import { at } from "../lib/read.ts";
import { commonGitDir, read, update } from "../lib/state.ts";
import type { RuleRun } from "../lib/types.ts";

const LINE =
  "agenticDaddy: before you change a file in this session, run `ad.ts fresh` once and read its last line.";
const SLASH_COMMAND = /^\/(?<name>[\w:.-]+)(?:\s|$)/u;
const RUNS_IT: ReadonlySet<string> = new Set([
  "ad:task",
  "ad:plan",
  "ad:implement",
]);
const ONLY_READS = "ad:index";
// The command falls back to main without origin/HEAD, so only the remote itself counts.
const ORIGIN = /^\s*\[remote "origin"\]/mu;

// Has the repository that holds `cwd` a remote origin? Its shared config says so, in every worktree.
const hasOrigin = (cwd: unknown): boolean => {
  const dir = commonGitDir(cwd);
  if (dir === null) {
    return false;
  }
  try {
    return ORIGIN.test(readFileSync(path.join(dir, "config"), "utf-8"));
  } catch {
    return false;
  }
};

const fresh: RuleRun = (input, { event }) => {
  const session = at(input, "session_id");
  // throws on a bad session id, and the dispatcher prints nothing
  const state = read(session);
  if (
    state.isFreshOffered ||
    (writerOf(input) === null && !isWorkerBrief(input))
  ) {
    return null;
  }
  const command = typedByPerson(at(input, "prompt")).match(SLASH_COMMAND)
    ?.groups?.name;
  const isRunByVerb = command !== undefined && RUNS_IT.has(command);
  if (
    !isRunByVerb &&
    (command === ONLY_READS || !hasOrigin(at(input, "cwd")))
  ) {
    return null;
  }
  update(session, (s) => ({ ...s, isFreshOffered: true }));
  return isRunByVerb
    ? null
    : { hookSpecificOutput: { hookEventName: event, additionalContext: LINE } };
};

export default fresh;
