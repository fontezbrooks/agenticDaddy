// ad.ts index (TypeScript port, step 7): the look of /ad:index, and the save of its map.
//   ad.ts index        prints where the map is and its state. It changes nothing. Line for line what
//                      skills/index/look.sh printed, with the same git commands in the same order.
//   ad.ts index save   reads a map on standard input, masks what has the shape of a key, checks its
//                      form and size, writes it, and looks again.
// The map is kept outside the repository, in ~/.claude/agenticdaddy/index/, and the worktrees of one
// clone share it: its name comes from the clone's common git folder.
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { mask } from "../../hooks/lib/mask.ts";
import { writeAtomic } from "../../hooks/lib/state.ts";
import { context, refuse, stdin, UsageError, EXIT } from "./context.ts";

const USAGE =
  "Usage: ad.ts index [save]. save reads the map on standard input.";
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

const lookAt = (place: Place | null): string =>
  (place
    ? [`Index: ${place.file}`, ...stateOf(place)]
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
  if (map !== given) {
    console.log("Masked: what had the shape of a key or a password.");
  }
  console.log(lookAt(place));
  return EXIT.ok;
};

const index = (_name: string, args: string[]): number => {
  const { positionals } = context(args);
  const [verb, ...rest] = positionals;
  if (rest.length || (verb !== undefined && verb !== "save")) {
    throw new UsageError(USAGE);
  }
  const place = placeOf(process.cwd());
  if (verb === "save") {
    return save(place);
  }
  console.log(lookAt(place));
  return EXIT.ok;
};

export default index;
