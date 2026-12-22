// ad.ts index (TypeScript port, step 7): the look of /ad:index, and the save of its map.
//   ad.ts index        prints where the map is and its state. With no due mark it changes nothing,
//                      line for line what skills/index/look.sh printed, with the same git commands in
//                      the same order.
//   ad.ts index save   reads a map on standard input, masks what has the shape of a key, checks its
//                      form and size, writes it, and looks again.
//   ad.ts index no | ask        stop or bring back the first-run text of the onboard rule here.
//   ad.ts index due "<why>"     mark the map due: the next first prompt asks for it again.
// A due mark (spec "Index on first run") whose commit this branch holds: a fresh map removes it, and
// so does a save from a commit that holds it. On a branch that does not hold it yet, a map that is
// there is "due, not on this branch" and the mark stays, so a session on a newer branch makes it.
// The map is kept outside the repository, in ~/.claude/agenticdaddy/index/, and the worktrees of one
// clone share it: its name comes from the clone's common git folder.
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { dueLine, oneLineWhy, readDue } from "../../hooks/lib/index-map.ts";
import type { DueMark } from "../../hooks/lib/index-map.ts";
import { mask } from "../../hooks/lib/mask.ts";
import { writeAtomic } from "../../hooks/lib/state.ts";
import { context, refuse, stdin, UsageError, EXIT } from "./context.ts";

const USAGE =
  'Usage: ad.ts index [save | no | ask | due "<why>"]. save reads the map on standard input.';
const MARKS = new Set(["no", "ask"]);
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const NOT_ON_BRANCH = "due, not on this branch";
const PENDING = "pending:";
const ORIGIN = "refs/remotes/origin/";
const LIMIT = 6144;
const MOST_MOVED = 30;
const NO_REPO = "this is no git repository, or it has no commit yet";
// The sections of the form in skills/index/SKILL.md, in its order. The look reads every "- " line
// from "## Read from" to the end, so no section may follow it.
const SECTIONS = [
  "## Layout",
  "## Where things are",
  "## Commands",
  "## Leave alone",
  "## Read from",
] as const;
const TITLE = /^# .+: index$/u;
const COMMIT = "Commit: ";
const READ_FROM = /^## Read from/u;
const SOURCE = "- ";
// The shapes look.sh refused, read line by line as grep read them.
const KEY_SHAPE =
  /(?:^|[^A-Za-z0-9\n])(?:(?:sk-|glpat-|github_pat_)[A-Za-z0-9_-]{16}|xox[abprs]-[A-Za-z0-9-]{10}|(?:gh[pousr]_|npm_)[A-Za-z0-9]{20}|A[KS]IA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]{8,}[.])|PRIVATE KEY-----|:\/\/[^/ :@\n]+:[^/ @\n]+@/mu;
const TRAILING_NEWLINES = /\n+$/u;

// Where the map of a repository is: its top folder, and the file.
interface Place {
  readonly top: string;
  readonly file: string;
}

// What a shell's $(...) keeps of a command's output: all but the newlines at its end.
const trimmed = (text: string): string => text.replace(TRAILING_NEWLINES, "");

// The lines of a command's output, without the empty one after its last newline.
const linesOf = (text: string): string[] =>
  text === "" ? [] : trimmed(text).split("\n");

// The output of git, or null when it fails. Its errors stay out of what the look prints.
// No limit on the output, as in a shell pipe: the list of files of a large repository passes
// spawnSync's default of 1 MiB, and a cut list would name files that are there as missing.
const git = (
  cwd: string,
  args: readonly string[],
  input = ""
): string | null => {
  const run = spawnSync("git", args, {
    cwd,
    input,
    encoding: "utf-8",
    maxBuffer: Number.POSITIVE_INFINITY,
    stdio: ["pipe", "pipe", "ignore"],
  });
  return run.status === 0 && !run.error ? run.stdout : null;
};

const UNQUOTED = ["-c", "core.quotePath=false"] as const;

// The map's place, or null outside a repository and in one with no commit yet.
const placeOf = (cwd: string): Place | null => {
  const shown = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (shown === null) {
    return null;
  }
  const top = trimmed(shown);
  if (git(top, ["rev-parse", "-q", "--verify", "HEAD"]) === null) {
    return null;
  }
  const common = realpathSync(
    path.resolve(
      top,
      trimmed(git(top, ["rev-parse", "--git-common-dir"]) ?? "")
    )
  );
  const hash = (git(top, ["hash-object", "--stdin"], common) ?? "").slice(0, 8);
  const name = `${path.basename(path.dirname(common))}-${hash}.md`;
  return {
    top,
    file: path.join(homedir(), ".claude", "agenticdaddy", "index", name),
  };
};

const say = (state: string): string[] => [`State: ${state}`];

// The values after `prefix` on the lines that start with it, as sed -n 's/^prefix//p' printed them.
const valuesAfter = (lines: readonly string[], prefix: string): string =>
  trimmed(
    lines
      .filter((line) => line.startsWith(prefix))
      .map((line) => `${line.slice(prefix.length)}\n`)
      .join("")
  );

// The files the map says it was read from: every "- " line from "## Read from" to the end.
const sourcesOf = (lines: readonly string[]): string => {
  const start = lines.findIndex((line) => READ_FROM.test(line));
  return start === -1 ? "" : valuesAfter(lines.slice(start), SOURCE);
};

// The lines of `output` that are one of `wanted`, in the order of the output.
const onlyThese = (output: string, wanted: string): string => {
  const names = new Set(wanted.split("\n"));
  return linesOf(output)
    .filter((line) => names.has(line))
    .join("\n");
};

// The sources that are no file of the map's commit. When none is, an empty source line counts
// as known, as `grep -Fxv -e ""` read it.
const unknownOf = (sources: string, known: string): string => {
  const names = new Set(known.split("\n"));
  return trimmed(
    sources
      .split("\n")
      .filter((line) => !names.has(line))
      .map((line) => `${line}\n`)
      .join("")
  );
};

// What changed in the repository since the map's commit.
const sinceState = (top: string, made: string, sources: string): string[] => {
  const changed = onlyThese(
    git(top, [...UNQUOTED, "diff", "--name-only", "--no-renames", made]) ?? "",
    sources
  );
  if (changed) {
    return say(`stale: it was read from files that changed since:\n${changed}`);
  }
  const moved = trimmed(
    git(top, [
      ...UNQUOTED,
      "diff",
      "--name-status",
      "--no-renames",
      "--diff-filter=AD",
      made,
    ]) ?? ""
  );
  const count = linesOf(moved).length;
  if (count > MOST_MOVED) {
    return say(`stale: ${count} files were added or removed since`);
  }
  return moved
    ? [...say("fresh"), "Added (A) or removed (D) since:", moved]
    : say("fresh");
};

// The state of a map that is there, small enough and holds no key.
const textState = (top: string, text: string): string[] => {
  const lines = text.split("\n");
  const made = valuesAfter(lines, COMMIT);
  const found = git(top, ["rev-parse", "-q", "--verify", `${made}^{commit}`]);
  if ((found === null ? "none" : trimmed(found)) !== made) {
    return say("stale: it names no commit of this repository in full");
  }
  const sources = sourcesOf(lines);
  if (!sources) {
    return say("not usable: it does not say which files it was read from");
  }
  const known = onlyThese(
    git(top, [...UNQUOTED, "ls-tree", "-r", "--name-only", made]) ?? "",
    sources
  );
  const unknown = unknownOf(sources, known);
  if (unknown) {
    return say(
      `not usable: read from files that are not in its commit:\n${unknown}`
    );
  }
  return sinceState(top, made, sources);
};

const stateOf = ({ top, file }: Place): string[] => {
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) {
    return say("none");
  }
  if (stat.size > LIMIT) {
    return say(`not usable: ${stat.size} bytes, and the limit is ${LIMIT}`);
  }
  const text = readFileSync(file, "utf-8");
  if (KEY_SHAPE.test(text)) {
    return say(
      "not usable: it holds something with the shape of a key or a password"
    );
  }
  return textState(top, text);
};

// The file beside the map with another ending: .due, .no.
const beside = (place: Place, ext: string): string =>
  place.file.replace(/\.md$/u, `.${ext}`);

// Does `commit` (HEAD, or the commit a map names) hold the mark's commit? A mark with no commit in it
// holds anywhere. A map's commit is what the model wrote: only an object id goes to git.
const holds = (top: string, mark: string, commit: string): boolean =>
  !OBJECT_ID.test(mark) ||
  ((commit === "HEAD" || OBJECT_ID.test(commit)) &&
    git(top, ["merge-base", "--is-ancestor", mark, commit]) !== null);

// The commit of origin's default branch as this clone saw it, or null with no origin.
const originTip = (top: string): string | null => {
  const tip =
    git(top, ["rev-parse", "-q", "--verify", `${ORIGIN}HEAD^{commit}`]) ??
    git(top, ["rev-parse", "-q", "--verify", `${ORIGIN}main^{commit}`]);
  return tip === null ? null : trimmed(tip);
};

const isPending = (mark: DueMark): boolean => mark.commit.startsWith(PENDING);

// The mark, with a pending one settled. A merge in a session marks origin's commit before the merge,
// as pending: no look or save removes it, as the merged code may not be here yet. Once a fetch moved
// origin past that commit, the mark names the new tip, and the usual rules apply.
const settledMark = (place: Place, due: string): DueMark | null => {
  const mark = readDue(due);
  if (mark === null || !isPending(mark)) {
    return mark;
  }
  const before = mark.commit.slice(PENDING.length);
  const tip = originTip(place.top);
  if (
    tip === null ||
    tip === before ||
    !OBJECT_ID.test(before) ||
    !holds(place.top, before, tip)
  ) {
    return mark;
  }
  writeAtomic(due, dueLine(mark.why, tip));
  return { ...mark, commit: tip };
};

// The state, with the due mark read: kept, removed, or the state of a branch that lacks it.
const stateWithMark = (place: Place): string[] => {
  const due = beside(place, "due");
  const mark = settledMark(place, due);
  if (mark !== null && isPending(mark)) {
    return stateOf(place);
  }
  const isHeld = mark === null || holds(place.top, mark.commit, "HEAD");
  if (
    !(isHeld || statSync(place.file, { throwIfNoEntry: false }) === undefined)
  ) {
    return say(NOT_ON_BRANCH);
  }
  const state = stateOf(place);
  if (mark !== null && state[0] === "State: fresh") {
    rmSync(due, { force: true });
  }
  return state;
};

const lookAt = (place: Place | null): string =>
  (place
    ? [`Index: ${place.file}`, ...stateWithMark(place)]
    : say(`no index here: ${NO_REPO}`)
  ).join("\n");

// Why a map is not in the form of the skill, or null when it is.
const formProblem = (map: string): string | null => {
  if (!map.trim()) {
    return "there is no map on standard input";
  }
  const lines = map.split("\n");
  if (!TITLE.test(lines[0] ?? "")) {
    return 'its first line is not "# <name of the project>: index"';
  }
  if (lines.filter((line) => line.startsWith(COMMIT)).length !== 1) {
    return 'it needs exactly one line "Commit: <the whole output of git rev-parse HEAD>"';
  }
  const sections = lines.filter((line) => line.startsWith("## "));
  if (sections.join("\n") !== SECTIONS.join("\n")) {
    return `its sections are not ${SECTIONS.join(", ")}, in this order, with no other`;
  }
  return null;
};

const save = (place: Place | null): number => {
  if (!place) {
    return refuse(`Not saved: ${NO_REPO}.`);
  }
  const given = stdin();
  const map = mask(given);
  const problem = formProblem(map);
  if (problem) {
    return refuse(`Not saved: ${problem}.`);
  }
  const bytes = Buffer.byteLength(map);
  if (bytes > LIMIT) {
    return refuse(
      `Not saved: ${bytes} bytes, and the limit is ${LIMIT}. Name folders, not every file in them.`
    );
  }
  if (KEY_SHAPE.test(map)) {
    return refuse(
      "Not saved: it holds something with the shape of a key or a password that could not be masked. Write the name of a setting, never its value, and no address with a login in it."
    );
  }
  writeAtomic(place.file, map);
  const due = beside(place, "due");
  const mark = settledMark(place, due);
  if (
    mark &&
    !isPending(mark) &&
    holds(place.top, mark.commit, valuesAfter(map.split("\n"), COMMIT))
  ) {
    // A map that is not usable must not cancel the remap it was meant to answer.
    if (stateOf(place)[0]?.startsWith("State: not usable")) {
      console.log("Kept the due mark: the saved map is not usable.");
    } else {
      rmSync(due, { force: true });
    }
  }
  if (map !== given) {
    console.log("Masked: what had the shape of a key or a password.");
  }
  console.log(lookAt(place));
  return EXIT.ok;
};

// ad.ts index no | ask: the person's answer to the first-run text, for this repository.
const answer = (place: Place | null, verb: string): number => {
  if (!place) {
    return refuse(`Not recorded: ${NO_REPO}.`);
  }
  const no = beside(place, "no");
  if (verb === "no") {
    writeAtomic(no, `${new Date().toISOString()}\n`);
    console.log(
      "Recorded: no first-run text for the map of this repository. `ad.ts index ask` brings it back."
    );
  } else {
    rmSync(no, { force: true });
    console.log(
      "The first prompt of a session asks for the map of this repository again, while it has none."
    );
  }
  return EXIT.ok;
};

// The commit of origin's default branch as this clone saw it, else of HEAD.
const baseOf = (top: string): string =>
  originTip(top) ?? trimmed(git(top, ["rev-parse", "HEAD"]) ?? "");

// ad.ts index due "<why>": the next first prompt in this repository asks for the map again.
const markDue = (place: Place | null, why: string): number => {
  if (!place) {
    return refuse(`Not marked: ${NO_REPO}.`);
  }
  const due = beside(place, "due");
  writeAtomic(due, dueLine(why, baseOf(place.top)));
  console.log(
    `Due: ${due}. The next first prompt in this repository asks for the map again.`
  );
  return EXIT.ok;
};

const index = (_name: string, args: string[]): number => {
  const { positionals } = context(args);
  const [verb, ...rest] = positionals;
  const why = oneLineWhy(rest.join(" "));
  const isRight =
    verb === undefined ||
    (verb === "due"
      ? why !== ""
      : rest.length === 0 && (verb === "save" || MARKS.has(verb)));
  if (!isRight) {
    throw new UsageError(USAGE);
  }
  const place = placeOf(process.cwd());
  if (verb === "save") {
    return save(place);
  }
  if (verb === "due") {
    return markDue(place, why);
  }
  if (verb !== undefined) {
    return answer(place, verb);
  }
  console.log(lookAt(place));
  return EXIT.ok;
};

export default index;
