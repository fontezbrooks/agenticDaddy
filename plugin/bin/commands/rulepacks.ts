// Rule packs: the folders the plugin ships under rules/, and the copies a person asked for
// under <scope>/rules/agenticdaddy/, where Claude Code loads them. A plugin cannot ship rules
// that load by themselves, so they are copied (plugin/rules/README.md).
// Everything here plans first and reads only. apply() and applyUninstall() are the only writers.
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  lstatSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import type { Env } from "../../hooks/lib/flags.ts";
import { at, isRecord } from "../../hooks/lib/read.ts";
import type { UnknownRecord } from "../../hooks/lib/read.ts";
import { writeAtomic } from "../../hooks/lib/state.ts";

export const NAMESPACE = "agenticdaddy";
export const BASE_PACK = "common";
const RECORD = "installed.json";
// A pack is named by its folder. Nothing that could be read as a path gets past this.
const PACK_NAME = /^[a-z0-9][a-z0-9-]*$/u;
// A rule file is named by one path segment. The record is read from disk, so its names are checked too.
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/u;
const HASH = /^[a-f0-9]{64}$/u;
const PATHS_LINE = /^paths:/mu;

// A refusal. The message is the reason, for the person.
// oxlint-disable-next-line unicorn/custom-error-definition -- its name stays "Error", as before
export class RulesError extends Error {}

// file name -> sha256 of the file as it was installed
export type Hashes = Readonly<Record<string, string>>;

export interface PackFile {
  readonly bytes: Buffer;
  readonly hash: string;
  readonly scoped: boolean;
}

export interface Pack {
  readonly name: string;
  readonly summary: string;
  // pack.json's detect, as it is: read with `at` in shows()
  readonly detect: unknown;
  // packs its files build on; install brings them along
  readonly extends: readonly string[];
  // 'project' for a pack whose paths also match other frameworks' files
  readonly scope: unknown;
  readonly files: Readonly<Record<string, PackFile>>;
  readonly tokens: { readonly always: number; readonly scoped: number };
}

// { version, made: { rules, parent }, packs: { <pack>: { <file>: <sha256 as installed> } } }
interface InstallRecord extends UnknownRecord {
  readonly made?: unknown;
  readonly packs: Readonly<Record<string, Hashes>>;
}

interface Writing {
  readonly pack: string;
  readonly file: string;
  readonly dest: string;
  readonly action: "add" | "update";
  readonly bytes: Buffer;
}

interface NotWriting {
  readonly pack: string;
  readonly file: string;
  readonly dest: string;
  readonly action: "current" | "keep" | "remove" | "gone";
  readonly bytes?: Buffer;
}

export type RuleAction = Writing | NotWriting;

export interface InstallPlan {
  readonly dir: string;
  readonly base: string;
  readonly actions: readonly RuleAction[];
  readonly record: UnknownRecord;
  readonly recordChanged: boolean;
}

export interface UninstallPlan {
  readonly dir: string;
  readonly base: string;
  readonly actions: readonly RuleAction[];
  readonly going: readonly string[];
  readonly notInstalled: readonly string[];
  readonly record: UnknownRecord & { readonly packs: UnknownRecord };
  readonly made: unknown;
}

export interface ProjectFacts {
  readonly names: ReadonlySet<string>;
  readonly exts: ReadonlySet<string>;
  readonly deps: ReadonlySet<string>;
}

export const isPackName = (name: unknown): name is string =>
  typeof name === "string" && PACK_NAME.test(name);
const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");
const hashOf = (file: string): string => sha256(readFileSync(file));
const tokens = (bytes: number): number => Math.round(bytes / 4);

// What is at `file`, without following a link: 'file', 'dir', 'link' or null.
const kind = (file: string): "file" | "dir" | "link" | null => {
  try {
    const stat = lstatSync(file);
    if (stat.isSymbolicLink()) {
      return "link";
    }
    return stat.isDirectory() ? "dir" : "file";
  } catch (error) {
    const code = at(error, "code");
    if (code === "ENOENT" || code === "ENOTDIR") {
      return null;
    }
    throw error;
  }
};

const readJson = (file: string, fallback: unknown): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return fallback;
  }
};

// writeAtomic of hooks/lib/state.ts, for bytes: a rule file is copied byte for byte.
const writeBytes = (file: string, bytes: Uint8Array): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, bytes);
  renameSync(temp, file);
};

// A rule file with `paths:` in its front matter loads only when a matching file is touched.
const isScoped = (bytes: Buffer): boolean => {
  const text = bytes.toString("utf-8");
  if (!text.startsWith("---\n")) {
    return false;
  }
  const end = text.indexOf("\n---", 3);
  return end > 0 && PATHS_LINE.test(text.slice(4, end));
};

// --- the packs the plugin ships ---

// AGENTICDADDY_RULES_DIR replaces the folder, for tests.
export const sourceDir = (env: Env = process.env): string =>
  env.AGENTICDADDY_RULES_DIR ||
  path.join(import.meta.dirname, "..", "..", "rules");

const readPack = (dir: string, name: string): Pack => {
  const meta = readJson(path.join(dir, name, "pack.json"), {});
  const files: Record<string, PackFile> = Object.fromEntries(
    readdirSync(path.join(dir, name))
      .filter((file) => FILE_NAME.test(file))
      .toSorted()
      .map((file) => {
        const bytes = readFileSync(path.join(dir, name, file));
        return [file, { bytes, hash: sha256(bytes), scoped: isScoped(bytes) }];
      })
  );
  const size = (scoped: boolean): number =>
    tokens(
      Object.values(files)
        .filter((file) => file.scoped === scoped)
        .reduce((sum, file) => sum + file.bytes.length, 0)
    );
  const extendsList = at(meta, "extends");
  return {
    name,
    summary: String(at(meta, "summary") ?? ""),
    detect: at(meta, "detect") ?? {},
    extends: (Array.isArray(extendsList) ? extendsList : []).filter(isPackName),
    scope: at(meta, "scope") ?? null,
    files,
    tokens: { always: size(false), scoped: size(true) },
  };
};

// name -> pack, in name order. A folder is a pack; adding one is all it takes.
export const shipped = (env: Env = process.env): Map<string, Pack> => {
  const dir = sourceDir(env);
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isPackName(entry.name))
    .map((entry) => entry.name)
    .toSorted();
  return new Map(names.map((name) => [name, readPack(dir, name)]));
};

// --- where rules are installed ---

const homeClaude = (env: Env): string => {
  const home = env.HOME;
  if (home === undefined) {
    throw new TypeError("HOME is not set: there is no user rules folder");
  }
  return path.join(home, ".claude");
};

// Claude Code reads user rules from its config folder and project rules from <project>/.claude.
export const rulesDir = (
  scope: string,
  { env = process.env, worktree }: { env?: Env; worktree: string }
): string =>
  path.join(
    scope === "project"
      ? path.join(worktree, ".claude")
      : env.CLAUDE_CONFIG_DIR || homeClaude(env),
    "rules"
  );

export const baseDir = (dir: string): string => path.join(dir, NAMESPACE);

// The real path of `file`, through the nearest folder above it that exists.
const realNearest = (file: string): string => {
  try {
    return realpathSync(file);
  } catch {
    const up = path.dirname(file);
    return up === file ? file : path.join(realNearest(up), path.basename(file));
  }
};

// A project's rules folder, for writing. The repo may be someone else's: a .claude or rules folder
// in it that links out of the repo is not followed. (Your own ~/.claude/rules may link where you like.)
export const projectRulesDir = (worktree: string): string => {
  const dir = rulesDir("project", { worktree });
  const real = realNearest(dir);
  const top = realpathSync(worktree);
  if (real !== top && !real.startsWith(top + path.sep)) {
    throw new RulesError(
      `${dir} leads to ${real}, outside this project. Nothing was changed.`
    );
  }
  return dir;
};

// Nothing at or under rules/agenticdaddy may be a link: a write or a delete through one could
// land outside the rules folder. The rules folder itself may be one, when the person made it so.
const refuseLinks = (base: string, files: readonly string[]): void => {
  for (const file of [base, path.join(base, RECORD), ...files]) {
    if (kind(file) === "link") {
      throw new RulesError(
        `${file} is a link. Nothing was changed. Remove the link, or put the folder it points to in its place.`
      );
    }
  }
  if (kind(base) === "file") {
    throw new RulesError(
      `${base} is a file, not a folder. Nothing was changed.`
    );
  }
};

const isHashes = (files: unknown): files is Hashes =>
  isRecord(files) &&
  Object.entries(files).every(
    ([file, hash]) =>
      FILE_NAME.test(file) && typeof hash === "string" && HASH.test(hash)
  );

const isInstallRecord = (record: unknown): record is InstallRecord => {
  const packs = at(record, "packs");
  return (
    isRecord(packs) &&
    Object.entries(packs).every(
      ([pack, files]) => isPackName(pack) && isHashes(files)
    )
  );
};

// The record, after checking that none of `files` is a link. Null when nothing was installed.
const readRecord = (
  base: string,
  files: readonly string[]
): InstallRecord | null => {
  refuseLinks(base, files);
  const file = path.join(base, RECORD);
  if (kind(file) === null) {
    return null;
  }
  const record = readJson(file, null);
  if (!isInstallRecord(record)) {
    throw new RulesError(
      `${file} cannot be read or holds something other than pack names, file names and hashes, so there is no telling which files were installed and which are yours. Nothing was changed. Fix or delete that file: without it, every file in that folder is treated as yours and kept.`
    );
  }
  return record;
};

const writeRecord = (base: string, record: unknown): void =>
  writeAtomic(path.join(base, RECORD), `${JSON.stringify(record, null, 1)}\n`);

// --- install ---

// One file a pack ships: add, current, update or keep, by what is there and what was recorded.
const fileAction = (
  dest: string,
  source: PackFile,
  recorded: string | undefined,
  force: boolean
): "add" | "current" | "update" | "keep" => {
  const there = kind(dest);
  if (there === null) {
    return "add";
  }
  const now = there === "file" ? hashOf(dest) : null;
  if (now === source.hash) {
    return "current";
  }
  // edited since install, or not ours: left alone
  return now !== null && (now === recorded || force) ? "update" : "keep";
};

// One pack of an install: what happens to each of its files, and its entry in the record
// afterwards (empty when no file is ours).
const planPack = (
  base: string,
  pack: Pack,
  recorded: Hashes,
  force: boolean
): { readonly actions: RuleAction[]; readonly next: Hashes } => {
  if (kind(path.join(base, pack.name)) === "file") {
    throw new RulesError(
      `${path.join(base, pack.name)} is a file, not a folder. Nothing was changed.`
    );
  }
  const next: Record<string, string> = {};
  const actions: RuleAction[] = [];
  for (const [file, source] of Object.entries(pack.files)) {
    const dest = path.join(base, pack.name, file);
    const action = fileAction(dest, source, recorded[file], force);
    const kept = recorded[file];
    if (action !== "keep") {
      next[file] = source.hash;
    } else if (kept) {
      // still "edited" the next time
      next[file] = kept;
    }
    actions.push({
      pack: pack.name,
      file,
      dest,
      action,
      bytes: source.bytes,
    });
  }
  // A file a newer plugin dropped from the pack: removed if untouched, else kept and still recorded.
  for (const [file, hash] of Object.entries(recorded)) {
    if (pack.files[file]) {
      continue;
    }
    const dest = path.join(base, pack.name, file);
    refuseLinks(base, [dest]);
    const there = kind(dest);
    if (there === null) {
      continue;
    }
    const action =
      there === "file" && (force || hashOf(dest) === hash) ? "remove" : "keep";
    if (action === "keep") {
      next[file] = hash;
    }
    actions.push({ pack: pack.name, file, dest, action });
  }
  return { actions, next };
};

// What installing `wanted` (packs) into `dir` would do. Reads only.
// An action is add, update, remove, current or keep. `record` is the record afterwards.
export const planInstall = (
  dir: string,
  wanted: readonly Pack[],
  { force = false }: { force?: boolean | undefined } = {}
): InstallPlan => {
  const base = baseDir(dir);
  const was = readRecord(
    base,
    wanted.flatMap((pack) => [
      path.join(base, pack.name),
      ...Object.keys(pack.files).map((file) =>
        path.join(base, pack.name, file)
      ),
    ])
  );
  // Which folders this install makes, so that uninstall can take them away again.
  const made = was?.made ?? {
    rules: kind(dir) === null,
    parent: kind(path.dirname(dir)) === null,
  };
  const packs = new Map(Object.entries(was?.packs ?? {}));
  const actions: RuleAction[] = [];

  for (const pack of wanted) {
    const planned = planPack(base, pack, packs.get(pack.name) ?? {}, force);
    actions.push(...planned.actions);
    // A pack with no file of ours (all were there already) is not installed.
    if (Object.keys(planned.next).length > 0) {
      packs.set(pack.name, planned.next);
    } else {
      packs.delete(pack.name);
    }
  }
  const record = { version: 1, made, packs: Object.fromEntries(packs) };
  return {
    dir,
    base,
    actions,
    record,
    recordChanged: JSON.stringify(record) !== JSON.stringify(was),
  };
};

export const apply = (plan: InstallPlan): void => {
  for (const action of plan.actions) {
    if (action.action === "add" || action.action === "update") {
      writeBytes(action.dest, action.bytes);
    }
    if (action.action === "remove") {
      rmSync(action.dest);
    }
  }
  if (plan.recordChanged) {
    writeRecord(plan.base, plan.record);
  }
};

// --- uninstall ---

// What removing `names` (null: every installed pack) from `dir` would do. Reads only.
// Only files the record names are touched, and only while they still hold what was installed.
// `extendsOf(name)` gives the packs a pack builds on; one of those cannot go while it stays.
export const planUninstall = (
  dir: string,
  names: readonly string[] | null,
  {
    force = false,
    extendsOf = () => [],
  }: {
    force?: boolean | undefined;
    extendsOf?: (name: string) => readonly string[];
  } = {}
): UninstallPlan => {
  const base = baseDir(dir);
  const was = readRecord(base, []);
  const installed = was?.packs ?? {};
  const going = (names ?? Object.keys(installed)).flatMap((name) => {
    const files = installed[name];
    return files ? [[name, files] as const] : [];
  });
  const goingNames = going.map(([name]) => name);
  const staying = Object.keys(installed).filter(
    (name) => !goingNames.includes(name)
  );
  for (const name of goingNames) {
    const needing = staying.filter(
      (other) => name === BASE_PACK || extendsOf(other).includes(name)
    );
    if (needing.length > 0) {
      throw new RulesError(
        `${name} stays while packs that extend it are installed: ${needing.join(", ")}. Name them too, or use --all.`
      );
    }
  }
  refuseLinks(
    base,
    going.flatMap(([name, files]) => [
      path.join(base, name),
      ...Object.keys(files).map((file) => path.join(base, name, file)),
    ])
  );

  const actions: RuleAction[] = going.flatMap(([name, files]) =>
    Object.entries(files).map(([file, hash]) => {
      const dest = path.join(base, name, file);
      const there = kind(dest);
      if (there === null) {
        return { pack: name, file, dest, action: "gone" } as const;
      }
      const action =
        there === "file" && (force || hashOf(dest) === hash)
          ? "remove"
          : "keep";
      return { pack: name, file, dest, action };
    })
  );
  // A kept file stays in the record: it is still one this command installed, and --force can remove it later.
  const keptOf = (name: string, files: Hashes): Hashes =>
    Object.fromEntries(
      Object.entries(files).filter(([file]) =>
        actions.some(
          (a) => a.pack === name && a.file === file && a.action === "keep"
        )
      )
    );
  const packs = Object.fromEntries([
    ...staying.map((name) => [name, installed[name]]),
    ...going
      .map(([name, files]) => [name, keptOf(name, files)] as const)
      .filter(([, files]) => Object.keys(files).length > 0),
  ]);
  return {
    dir,
    base,
    actions,
    going: goingNames,
    notInstalled: (names ?? []).filter((name) => !installed[name]),
    record: { ...was, packs },
    made: was?.made ?? {},
  };
};

// Removes a folder only when it is empty.
const removeIfEmpty = (dir: string): void => {
  try {
    rmdirSync(dir);
  } catch {
    // not empty, or not there: both mean "leave it"
  }
};

export const applyUninstall = (plan: UninstallPlan): void => {
  if (plan.going.length === 0) {
    return;
  }
  for (const action of plan.actions) {
    if (action.action === "remove") {
      rmSync(action.dest);
    }
  }
  for (const name of plan.going) {
    removeIfEmpty(path.join(plan.base, name));
  }
  if (Object.keys(plan.record.packs).length > 0) {
    writeRecord(plan.base, plan.record);
    return;
  }
  // Nothing of ours is left: take away the record, and every folder install made if it is empty.
  rmSync(path.join(plan.base, RECORD), { force: true });
  removeIfEmpty(plan.base);
  if (at(plan.made, "rules")) {
    removeIfEmpty(plan.dir);
  }
  if (at(plan.made, "parent")) {
    removeIfEmpty(path.dirname(plan.dir));
  }
};

// --- what is installed, for list ---

// Null when the pack is not installed in `dir`, else { edited, update }.
// Throws RulesError when the record cannot be trusted.
export const installedState = (
  dir: string,
  name: string,
  pack: Pack | undefined
): { readonly edited: number; readonly update: boolean } | null => {
  const base = baseDir(dir);
  const recorded = readRecord(base, [])?.packs[name];
  if (!recorded) {
    return null;
  }
  let edited = 0;
  let update = false;
  for (const [file, hash] of Object.entries(recorded)) {
    const dest = path.join(base, name, file);
    if (kind(dest) !== "file" || hashOf(dest) !== hash) {
      edited += 1;
    } else if (pack && pack.files[file]?.hash !== hash) {
      update = true;
    }
  }
  if (
    pack &&
    Object.keys(pack.files).some(
      (file) => !recorded[file] && kind(path.join(base, name, file)) === null
    )
  ) {
    update = true;
  }
  return { edited, update };
};

// --- which packs a project shows ---

const SKIPPED = new Set([
  "node_modules",
  "vendor",
  "dist",
  "build",
  "target",
  "venv",
  "__pycache__",
]);
const SCAN_DEPTH = 2;
const SCAN_LIMIT = 5000;
const DEPENDENCY_KEYS = ["dependencies", "devDependencies", "peerDependencies"];

// The names and extensions of a project's files, and the dependency names in its package.json
// files. ponytail: looks two folders deep and at 5,000 entries at most, so a package deeper in
// a monorepo is not seen. Walk further, or read the workspaces field, if suggestions miss one.
export const scan = (top: string): ProjectFacts => {
  const names = new Set<string>();
  const exts = new Set<string>();
  const deps = new Set<string>();
  let seen = 0;
  const addDeps = (manifest: unknown): void => {
    for (const key of DEPENDENCY_KEYS) {
      const found = at(manifest, key);
      if (found !== null && found !== undefined) {
        for (const dep of Object.keys(found)) {
          deps.add(dep);
        }
      }
    }
  };
  const walk = (dir: string, depth: number): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      // a folder that cannot be listed has nothing to say
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || SKIPPED.has(entry.name)) {
        continue;
      }
      seen += 1;
      if (seen > SCAN_LIMIT) {
        return;
      }
      names.add(entry.name);
      if (entry.isDirectory()) {
        if (depth < SCAN_DEPTH) {
          walk(path.join(dir, entry.name), depth + 1);
        }
        continue;
      }
      exts.add(path.extname(entry.name));
      if (entry.name === "package.json") {
        addDeps(readJson(path.join(dir, entry.name), {}));
      }
    }
  };
  walk(top, 0);
  return { names, exts, deps };
};

const list = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? value : [];
const holds = (set: ReadonlySet<string>, value: unknown): boolean =>
  typeof value === "string" && set.has(value);

// Whether a project with these facts has a use for the pack, by the pack's own pack.json.
export const shows = (pack: Pack, facts: ProjectFacts): boolean =>
  list(at(pack.detect, "files")).some((name) => holds(facts.names, name)) ||
  list(at(pack.detect, "deps")).some((dep) => holds(facts.deps, dep)) ||
  list(at(pack.detect, "ext")).some((ext) => holds(facts.exts, ext));
