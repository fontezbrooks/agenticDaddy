// Where the /ad:index map of a repository is, and the marks beside it, found with no process: a
// hook runs at every prompt (spec "Index on first run"). `ad.ts index` finds the same path with git;
// tests/index-map.test.ts holds the two together.
//   <name>-<hash>.md       the map
//   <name>-<hash>.due      make the map again at the next first prompt (a merge, a major task)
//   <name>-<hash>.no       the person said no to the first-run text for this repository
//   <name>-<hash>.offered  the day the first-run text was last given for this repository
// <name> is the folder that holds the shared git folder, <hash> the start of `git hash-object` of
// that folder's real path. Every worktree of one clone shares one map.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";

import type { Env } from "./flags.ts";
import { commonGitDir, gitDirOf, root } from "./state.ts";

export interface MapPlace {
  readonly map: string;
  readonly due: string;
  readonly no: string;
  readonly offered: string;
  readonly gitDir: string;
  readonly commonDir: string;
}

export interface DueMark {
  readonly date: string;
  readonly commit: string;
  readonly why: string;
}

const HASH_LENGTH = 8;
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const SYMBOLIC = /^ref: (?<ref>refs\/\S+)$/u;
const ORIGIN_HEAD = "refs/remotes/origin/HEAD";
const TRACKING = "refs/remotes/origin/";
const FALLBACK_BRANCH = "main";
const MAX_WHY = 120;
// A reason the model may read: short plain words, a number, a few signs. Anything else stays out.
const PLAIN_WHY = /^[\w .,:#()/-]{1,120}$/u;
const LINE_BREAKS = /[\r\n\u2028\u2029]+/gu;

// What `git hash-object --stdin` prints for `text`: the hash of "blob <bytes>\0<text>", SHA-1 or,
// in a repository with SHA-256 objects, SHA-256.
export const blobHash = (text: string, format = "sha1"): string =>
  createHash(format)
    .update(`blob ${Buffer.byteLength(text)}\0${text}`)
    .digest("hex");

const readText = (file: string): string | null => {
  try {
    return readFileSync(file, "utf-8");
  } catch {
    return null;
  }
};

// The object format of the repository: "sha256" when its config says so in extensions, else "sha1".
const SHA256_FORMAT = /^\s*objectformat\s*=\s*sha256\s*$/imu;
const objectFormat = (commonDir: string): string =>
  SHA256_FORMAT.test(readText(path.join(commonDir, "config")) ?? "")
    ? "sha256"
    : "sha1";

// The object id a ref names: its loose file, else its line in packed-refs. Null when neither has it.
const refCommit = (commonDir: string, ref: string): string | null => {
  const loose = readText(path.join(commonDir, ref))?.trim();
  if (loose !== undefined && OBJECT_ID.test(loose)) {
    return loose;
  }
  const packed = readText(path.join(commonDir, "packed-refs")) ?? "";
  for (const line of packed.split("\n")) {
    const [id, name] = line.trim().split(" ");
    if (name === ref && id !== undefined && OBJECT_ID.test(id)) {
      return id;
    }
  }
  return null;
};

// The ref a symbolic file names, such as HEAD or origin/HEAD, or undefined.
const symbolicRef = (file: string): string | undefined =>
  readText(file)?.trim().match(SYMBOLIC)?.groups?.ref;

// The commit a HEAD file names, through one symbolic ref. Null when it names none that can be read:
// no commit yet, or a ref store other than files (reftable).
const headCommit = (gitDir: string, commonDir: string): string | null => {
  const head = readText(path.join(gitDir, "HEAD"))?.trim() ?? "";
  if (OBJECT_ID.test(head)) {
    return head;
  }
  const ref = symbolicRef(path.join(gitDir, "HEAD"));
  return ref === undefined ? null : refCommit(commonDir, ref);
};

// The map's place for the repository that holds `cwd`, or null outside one and in one with no commit.
export const mapPlace = (
  cwd: unknown,
  env: Env = process.env
): MapPlace | null => {
  const gitDir = gitDirOf(cwd);
  const shared = commonGitDir(cwd);
  if (gitDir === null || shared === null || !headCommit(gitDir, shared)) {
    return null;
  }
  const commonDir = realpathSync(shared);
  const hash = blobHash(commonDir, objectFormat(commonDir)).slice(
    0,
    HASH_LENGTH
  );
  const name = `${path.basename(path.dirname(commonDir))}-${hash}`;
  const file = (ext: string): string =>
    path.join(root(env), "index", `${name}.${ext}`);
  return {
    map: file("md"),
    due: file("due"),
    no: file("no"),
    offered: file("offered"),
    gitDir,
    commonDir,
  };
};

// The default branch's short name: what origin/HEAD names, else main.
export const defaultBranch = (place: MapPlace): string => {
  const ref = symbolicRef(path.join(place.commonDir, ORIGIN_HEAD));
  return ref?.startsWith(TRACKING)
    ? ref.slice(TRACKING.length)
    : FALLBACK_BRANCH;
};

// The commit of this worktree's HEAD.
export const headOf = (place: MapPlace): string | null =>
  headCommit(place.gitDir, place.commonDir);

// The commit of origin's default branch as this clone last saw it, else of HEAD.
export const baseCommit = (place: MapPlace): string | null =>
  refCommit(place.commonDir, `${TRACKING}${defaultBranch(place)}`) ??
  headCommit(place.gitDir, place.commonDir);

// One line, at most MAX_WHY characters.
export const oneLineWhy = (why: string): string =>
  why.replaceAll(LINE_BREAKS, " ").trim().slice(0, MAX_WHY);

// The text of a mark: the day, the commit, and why, on one line.
export const dueLine = (
  why: string,
  commit: string,
  date: Date = new Date()
): string =>
  `${date.toISOString().slice(0, 10)} ${commit} ${oneLineWhy(why)}\n`;

// The mark in the file `due`, or null when there is none.
export const readDue = (due: string): DueMark | null => {
  const text = readText(due);
  if (text === null) {
    return null;
  }
  const [date = "", commit = "", ...why] = text.trim().split(" ");
  return { date, commit, why: why.join(" ") };
};

// The reason as the hook may show it to the model: plain words only, else nothing.
export const shownWhy = (why: string): string | null =>
  PLAIN_WHY.test(why) ? why : null;
