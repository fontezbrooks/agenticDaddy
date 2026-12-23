// Per-session state, shared by every rule and by bin/ad.ts. Also the small facts
// rules need about where they are: the git repo, the project name, the session kind.
// Nothing here starts a process.
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import type { Env, Profile } from "./flags.ts";
import { isRecord } from "./read.ts";
import type { UnknownRecord } from "./read.ts";

export type Kind = "attended" | "bot" | "headless";

export interface Check {
  readonly command: string;
  readonly exit: number | null;
}

// The plugin writes all three. args and at may be missing in a file written by hand; whoever
// reads them reads them as text.
export interface TypedVerb {
  readonly verb: string;
  readonly args?: string;
  readonly at?: string;
}

export interface Setup {
  readonly profile: Profile;
  readonly off: readonly string[];
}

// origin's default-branch commit when a Bash call that merges a pull request started (rules/edits.ts)
export interface MergeBase {
  readonly id: string;
  readonly commit: string;
}

// A typed /ad:task --merge or /ad:implement --merge: when, and the prompt_id of its turn (rules/verb.ts)
export interface MergeGrant {
  readonly at: string;
  readonly turn: string | null;
}

export interface SessionState {
  // files edited this session, outside Markdown and text. The verify rule reads it.
  readonly changed: readonly string[];
  // every file an edit tool wrote this session, in a git repo. `ad.ts changed` reads it.
  readonly edited: readonly string[];
  // an edit happened and no check has passed since
  readonly unverified: boolean;
  readonly lastCheck: Check | null;
  // every check run this session, newest last
  readonly checks: readonly Check[];
  // typed /ad: commands
  readonly verbs: readonly TypedVerb[];
  readonly notes: readonly string[];
  readonly rulings: readonly string[];
  readonly summary: string;
  readonly kind: Kind | null;
  // the switches this session's hooks run with. Only a hook sees the plugin options, and `ad.ts doctor` reads them here.
  readonly setup: Setup | null;
  readonly activePlan: string | null;
  // when a person typed /ad:task this turn. It approves one standard plan (plugin spec 6.9).
  readonly taskGrant: string | null;
  // the prompt_id of the turn the last /ad: command was typed in. The grant ends with that turn (rules/verb.ts).
  readonly taskTurn: string | null;
  // one merge of a pull request that guard lets through in this turn (design 7.1, decision 9)
  readonly mergeGrant: MergeGrant | null;
  // the session ended, and was not resumed
  readonly ended: boolean;
  // the prompt_id of the last prompt. An Orca event with the same one came during that turn (rules/who.ts).
  readonly turn: string | null;
  // Orca or an automation started the last turn, and no person wrote in it, so nobody reads this session (rules/who.ts)
  readonly isAutomation: boolean;
  // a person typed /ad:brainstorm, and it goes on (rules/verb.ts)
  readonly isBrainstorming: boolean;
  // the conversation holds the prompt enhancer's instructions (rules/enhance.ts)
  readonly isEnhancerSent: boolean;
  // the last prompt went to the enhancer, and its enhanced prompt was not shown yet
  readonly isEnhancing: boolean;
  // the enhancer carried this turn on past a stop, and verify has not blocked since
  readonly isCarriedOn: boolean;
  // the fresh rule's line was given, or a verb that runs ad.ts fresh was typed (rules/fresh.ts)
  readonly isFreshOffered: boolean;
  // the onboard rule's text was given: make the map of this repository (rules/onboard.ts)
  readonly isIndexOffered: boolean;
  // the ledger holds an edit line for the edits since the last recorded check (rules/edits.ts, lib/checks.ts)
  readonly isEditLogged: boolean;
  // origin's commit at the start of the last Bash call that merges, by its tool_use_id (rules/edits.ts)
  readonly mergeBase: MergeBase | null;
}

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/u;
const KINDS: readonly Kind[] = ["attended", "bot", "headless"];
const PROFILES: readonly Profile[] = ["minimal", "standard", "observe"];

export const isSessionId = (id: unknown): id is string =>
  typeof id === "string" && SESSION_ID.test(id);

const DEFAULTS: SessionState = Object.freeze({
  changed: [],
  edited: [],
  unverified: false,
  lastCheck: null,
  checks: [],
  verbs: [],
  notes: [],
  rulings: [],
  summary: "",
  kind: null,
  setup: null,
  activePlan: null,
  taskGrant: null,
  taskTurn: null,
  mergeGrant: null,
  ended: false,
  turn: null,
  isAutomation: false,
  isBrainstorming: false,
  isEnhancerSent: false,
  isEnhancing: false,
  isCarriedOn: false,
  isFreshOffered: false,
  isIndexOffered: false,
  isEditLogged: false,
  mergeBase: null,
});

// The readers of the state file: a field is kept when it has the type the plugin writes, and
// takes its default when not.
const isText = (value: unknown): value is string => typeof value === "string";
const isFlag = (value: unknown): value is boolean => typeof value === "boolean";
const isTextOrNull = (value: unknown): value is string | null =>
  value === null || isText(value);
const listOf =
  <T>(isItem: (value: unknown) => value is T) =>
  (value: unknown): value is T[] =>
    Array.isArray(value) && value.every(isItem);
const isTextList = listOf(isText);
const isKind = (value: unknown): value is Kind =>
  KINDS.some((name) => name === value);
const isProfile = (value: unknown): value is Profile =>
  PROFILES.some((name) => name === value);
const isCheck = (value: unknown): value is Check =>
  isRecord(value) &&
  isText(value.command) &&
  (value.exit === null || typeof value.exit === "number");
const isTextOrMissing = (value: unknown): value is string | undefined =>
  value === undefined || isText(value);
const isVerb = (value: unknown): value is TypedVerb =>
  isRecord(value) &&
  isText(value.verb) &&
  isTextOrMissing(value.args) &&
  isTextOrMissing(value.at);
const isMergeBase = (value: unknown): value is MergeBase | null =>
  value === null ||
  (isRecord(value) && isText(value.id) && isText(value.commit));
const isMergeGrant = (value: unknown): value is MergeGrant | null =>
  value === null ||
  (isRecord(value) &&
    isText(value.at) &&
    Number.isFinite(Date.parse(value.at)) &&
    isTextOrNull(value.turn));
const isSetup = (value: unknown): value is Setup =>
  isRecord(value) && isProfile(value.profile) && isTextList(value.off);

const field = <T>(
  raw: UnknownRecord,
  key: keyof SessionState,
  isRight: (value: unknown) => value is T,
  fallback: T
): T => {
  const value = raw[key];
  return isRight(value) ? value : fallback;
};

// The state from the parsed file. A field of another type than the plugin writes, as in a file
// changed by hand, takes its default.
const fromFile = (raw: UnknownRecord): SessionState => ({
  changed: field(raw, "changed", isTextList, DEFAULTS.changed),
  edited: field(raw, "edited", isTextList, DEFAULTS.edited),
  unverified: field(raw, "unverified", isFlag, DEFAULTS.unverified),
  lastCheck: field(
    raw,
    "lastCheck",
    (value: unknown) => value === null || isCheck(value),
    DEFAULTS.lastCheck
  ),
  checks: field(raw, "checks", listOf(isCheck), DEFAULTS.checks),
  verbs: field(raw, "verbs", listOf(isVerb), DEFAULTS.verbs),
  notes: field(raw, "notes", isTextList, DEFAULTS.notes),
  rulings: field(raw, "rulings", isTextList, DEFAULTS.rulings),
  summary: field(raw, "summary", isText, DEFAULTS.summary),
  kind: field(
    raw,
    "kind",
    (value: unknown) => value === null || isKind(value),
    DEFAULTS.kind
  ),
  setup: field(
    raw,
    "setup",
    (value: unknown) => value === null || isSetup(value),
    DEFAULTS.setup
  ),
  activePlan: field(raw, "activePlan", isTextOrNull, DEFAULTS.activePlan),
  taskGrant: field(raw, "taskGrant", isTextOrNull, DEFAULTS.taskGrant),
  taskTurn: field(raw, "taskTurn", isTextOrNull, DEFAULTS.taskTurn),
  mergeGrant: field(raw, "mergeGrant", isMergeGrant, DEFAULTS.mergeGrant),
  ended: field(raw, "ended", isFlag, DEFAULTS.ended),
  turn: field(raw, "turn", isTextOrNull, DEFAULTS.turn),
  isAutomation: field(raw, "isAutomation", isFlag, DEFAULTS.isAutomation),
  isBrainstorming: field(
    raw,
    "isBrainstorming",
    isFlag,
    DEFAULTS.isBrainstorming
  ),
  isEnhancerSent: field(raw, "isEnhancerSent", isFlag, DEFAULTS.isEnhancerSent),
  isEnhancing: field(raw, "isEnhancing", isFlag, DEFAULTS.isEnhancing),
  isCarriedOn: field(raw, "isCarriedOn", isFlag, DEFAULTS.isCarriedOn),
  isFreshOffered: field(raw, "isFreshOffered", isFlag, DEFAULTS.isFreshOffered),
  isIndexOffered: field(raw, "isIndexOffered", isFlag, DEFAULTS.isIndexOffered),
  isEditLogged: field(raw, "isEditLogged", isFlag, DEFAULTS.isEditLogged),
  mergeBase: field(raw, "mergeBase", isMergeBase, DEFAULTS.mergeBase),
});

// A folder the plugin keeps its files in. HOME is set in every session; without it there is no
// place, and the call throws, as it did when the path was joined from nothing.
export const root = (env: Env = process.env): string => {
  const home = env.HOME;
  if (home === undefined) {
    throw new TypeError("HOME is not set: agenticDaddy has no folder");
  }
  return path.join(home, ".claude", "agenticdaddy");
};

const statePath = (sessionId: unknown): string => {
  if (!isSessionId(sessionId)) {
    throw new Error("invalid session id");
  }
  return path.join(root(), "state", `${sessionId}.json`);
};

export const read = (sessionId: unknown): SessionState => {
  const file = statePath(sessionId);
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf-8"));
    return isRecord(parsed) ? fromFile(parsed) : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
};

export const writeAtomic = (file: string, text: string): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, file);
};

// ponytail: read-modify-write with no lock. Two tool calls finishing at the same instant
// can lose one update. Add a lock file if parallel edits ever drop a changed path.
export const update = (
  sessionId: unknown,
  change: (state: SessionState) => SessionState
): SessionState => {
  const file = statePath(sessionId);
  const next = change(read(sessionId));
  writeAtomic(file, JSON.stringify(next, null, 1));
  return next;
};

export const observePath = (env: Env = process.env): string =>
  path.join(root(env), "observe.jsonl");

// One JSON line per would-deny or would-block, for the observe profile (hooks spec 7), and per
// would-propose of a trigger (RSI design 3.8).
export const observe = (entry: UnknownRecord, env: Env = process.env): void => {
  const file = observePath(env);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(
    file,
    `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`
  );
};

interface FoundGit {
  readonly root: string;
  readonly gitDir: string;
  readonly commonDir: string;
}

export interface GitInfo {
  readonly root: string;
  readonly project: string;
  readonly branch: string;
}

const GIT_DIR_LINE = /^gitdir:\s*/u;
const LINKED = /^(?<common>.*[\\/]\.git)[\\/]worktrees[\\/][^\\/]+$/u;

// Walks up from `dir` to the repo. gitDir is this worktree's own git folder; commonDir is the main one.
const findGit = (dir: unknown): FoundGit | null => {
  if (typeof dir !== "string" || dir === "") {
    return null;
  }
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    const dotGit = path.join(at, ".git");
    const stat = statSync(dotGit, { throwIfNoEntry: false });
    if (stat?.isDirectory()) {
      return { root: at, gitDir: dotGit, commonDir: dotGit };
    }
    if (stat?.isFile()) {
      // "gitdir: /main/.git/worktrees/<name>"
      const gitDir = path.resolve(
        at,
        readFileSync(dotGit, "utf-8").replace(GIT_DIR_LINE, "").trim()
      );
      const common = gitDir.match(LINKED)?.groups?.common;
      return { root: at, gitDir, commonDir: common ?? gitDir };
    }
    if (path.dirname(at) === at) {
      return null;
    }
  }
};

const ON_BRANCH = "ref: refs/heads/";

const headOf = (gitDir: string): string => {
  try {
    return readFileSync(path.join(gitDir, "HEAD"), "utf-8").trim();
  } catch {
    return "";
  }
};

const branchOf = (gitDir: string): string => {
  const head = headOf(gitDir);
  return head.startsWith(ON_BRANCH)
    ? head.slice(ON_BRANCH.length)
    : head.slice(0, 12);
};

// { root, project, branch } for the repo that holds `dir`, or null outside a repo.
// A linked worktree reports its own root and branch, and the main repo's name as the
// project, so every worktree of one repo shares its records, plans and memory.
export const gitInfo = (dir: unknown): GitInfo | null => {
  const found = findGit(dir);
  return (
    found && {
      root: found.root,
      project: path.basename(path.dirname(found.commonDir)),
      branch: branchOf(found.gitDir),
    }
  );
};

// This worktree's own git folder (its HEAD lives there), or null outside a repo.
export const gitDirOf = (dir: unknown): string | null =>
  findGit(dir)?.gitDir ?? null;

// The git folder all worktrees of this repo share (refs for remotes live there), or null.
export const commonGitDir = (dir: unknown): string | null =>
  findGit(dir)?.commonDir ?? null;

// The branch `dir` is on, or null on a detached HEAD and outside a repo.
export const branchName = (dir: unknown): string | null => {
  const found = findGit(dir);
  return found && headOf(found.gitDir).startsWith(ON_BRANCH)
    ? branchOf(found.gitDir)
    : null;
};

export const project = (cwd: string): string =>
  gitInfo(cwd)?.project ?? path.basename(path.resolve(cwd));

// The apps that are no terminal, by the entrypoint each gives its sessions: the VS Code extension,
// and the Code tab of the desktop app, with a Claude account and on a third-party provider (-3p).
// From the extension's and the app's own code, and Claude Code's list of `app.entrypoint` values
// (code.claude.com/docs/en/monitoring-usage). The JetBrains plugin types `claude` in the IDE's
// terminal, so its sessions are `cli`.
const APPS: ReadonlySet<string | undefined> = new Set([
  "claude-vscode",
  "claude-desktop",
  "claude-desktop-3p",
]);

// Is a person typing in this session of an app? Not when the desktop app started it on a schedule.
// And not in a `claude -p` or SDK run started from inside an app's session: it inherits the app's
// entrypoint, and only CLAUDE_CODE_SESSION_ATTENDED tells it apart.
// That variable is not in the docs. Measured in hooks on Claude Code 2.1.337 and 2.1.347: 1 in the
// app's own session, 0 in a run started from it. It is 1 in a scheduled run too, and 0 with Orca's
// entrypoint, so here it is only a veto: 0 means nobody, anything else changes nothing. If it goes
// away, the app's own sessions stay attended, and a run started from inside one counts as attended.
const isTypedInApp = (env: Env): boolean =>
  env.CLAUDE_CODE_HOST_SCHEDULED_RUN !== "1" &&
  env.CLAUDE_CODE_SESSION_ATTENDED !== "0";

// Who is on the other end of this session.
//   attended  a person is typing: the terminal CLI, an Orca chat or terminal, the desktop app, or
//             the VS Code extension.
//   bot       an Orca worker, started by another agent. Nobody answers questions.
//   headless  a run with no person: claude -p, the SDK, a cron job, the desktop app's schedule.
// Measured on this Mac (plan, Rulings): a worker has ORCA_TERMINAL_HANDLE=structworker_...,
// claude -p has CLAUDE_CODE_ENTRYPOINT=sdk-cli, the terminal CLI has entrypoint cli.
// AGENTICDADDY_KIND overrides the guess.
export const kind = (env: Env = process.env): Kind => {
  const chosen = env.AGENTICDADDY_KIND;
  if (isKind(chosen)) {
    return chosen;
  }
  const handle = env.ORCA_TERMINAL_HANDLE ?? "";
  if (handle.startsWith("structworker_")) {
    return "bot";
  }
  // claude -p, in an Orca terminal too
  if (env.CLAUDE_CODE_ENTRYPOINT === "sdk-cli") {
    return "headless";
  }
  // Before Orca: an app opened from an Orca terminal keeps that terminal's handle.
  if (APPS.has(env.CLAUDE_CODE_ENTRYPOINT)) {
    return isTypedInApp(env) ? "attended" : "headless";
  }
  if (handle !== "" || env.ORCA_AGENT_SESSION_ID) {
    return "attended";
  }
  return env.CLAUDE_CODE_ENTRYPOINT === "cli" ? "attended" : "headless";
};

// The same for a session that has a state, and the one every rule and command asks. The kind the
// load rule recorded comes first, so a variable put in front of a command changes nothing. An Orca
// automation has the environment of a chat: there the last prompt decides (rules/who.ts).
export const sessionKind = (
  state: Pick<SessionState, "kind" | "isAutomation"> | null | undefined,
  env: Env = process.env
): Kind => {
  const recorded = state?.kind ?? kind(env);
  return recorded === "attended" && state?.isAutomation ? "bot" : recorded;
};

// The session a CLI call belongs to. A hook gets session_id on standard input; a command
// the model runs through Bash gets it from the environment Claude Code sets.
export const currentSessionId = (
  env: Env = process.env,
  argv: readonly string[] = []
): string | null => {
  const flag = argv.indexOf("--session");
  const id =
    (flag === -1 ? null : argv[flag + 1]) ??
    env.CLAUDE_CODE_SESSION_ID ??
    env.CLAUDE_SESSION_ID ??
    null;
  return isSessionId(id) ? id : null;
};
