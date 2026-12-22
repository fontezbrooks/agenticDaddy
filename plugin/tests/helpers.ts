// Test utilities. Every test gets its own HOME so nothing real is touched.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import type { Dirent } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** Variables for a child process: each one a text, or left out. */
export type Vars = Readonly<Record<string, string | undefined>>;

/** What a finished child process gave back. */
export interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

export const PLUGIN = path.join(import.meta.dirname, "..");
export const DISPATCH = path.join(PLUGIN, "hooks", "dispatch.ts");
export const SESSION = "test-session-1";

// A value the test made sure is there, read without a cast: a test that finds it missing fails here,
// with what was expected, where the plain JavaScript failed on the next property read.
export const must = <T>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${what}, found ${String(value)}.`);
  }
  return value;
};

// The name or path of a result that has them only when it worked (a save, a switch), read without a
// cast: a test that gets the other kind of result fails here and shows it, where the plain
// JavaScript read undefined.
const fieldOf = (result: object, key: "name" | "path"): string => {
  const value: unknown = key in result ? Reflect.get(result, key) : undefined;
  if (typeof value !== "string") {
    throw new TypeError(`Expected a ${key} in ${JSON.stringify(result)}.`);
  }
  return value;
};
export const nameOf = (result: object): string => fieldOf(result, "name");
export const pathOf = (result: object): string => fieldOf(result, "path");

// Every folder `tmp` made, removed when the process ends: a test file runs in its own process, so
// its folders go when it is done. One that can't be removed is named, and the run fails.
const made = new Set<string>();
const removeMade = (): void => {
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      writeSync(
        2,
        `helpers: could not remove the temporary folder ${dir}: ${String(error)}\n`
      );
      process.exitCode = 1;
    }
  }
};
process.on("exit", removeMade);

// For a program whose folders are what it hands back, such as the live runs and their runs.json:
// they stay when it ends.
export const keepTemporaryFolders = (): void => {
  process.off("exit", removeMade);
};

export const tmp = (prefix = "ad-"): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  made.add(dir);
  return dir;
};

export const fixture = (name: string) =>
  JSON.parse(
    readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf-8")
  );

export const write = (file: string, text: string): string => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};

// No maintenance: a commit starts it in the background, and its lock file comes and goes inside .git
// while a test compares that folder.
export const git = (cwd: string, ...args: string[]): string => {
  const r = spawnSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "maintenance.auto=false",
      ...args,
    ],
    { cwd, encoding: "utf-8" }
  );
  if (r.status !== 0) {
    throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  }
  return r.stdout;
};

export const gitRepo = (dir = tmp("ad-repo-")): string => {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main", ".");
  write(path.join(dir, "src", "a.ts"), "export const a = 1;\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "init");
  return realpathSync(dir);
};

// Stands in for `claude` in every test: it exits 97 and calls nothing. A test that wants a
// reply names its own stub. No test can reach the real program by forgetting a setting.
export const NO_CLAUDE = path.join(
  import.meta.dirname,
  "fixtures",
  "claude-stubs",
  "exit-97.ts"
);

// A clean environment: only what a hook process needs, plus what the test sets. With coverage on,
// Node collects a child's coverage through NODE_V8_COVERAGE, so it goes on to the child too.
export const env = (home: string | undefined, extra: Vars = {}): Vars => {
  const coverage = process.env.NODE_V8_COVERAGE
    ? { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE }
    : {};
  return {
    HOME: home,
    PATH: process.env.PATH,
    CLAUDE_CODE_ENTRYPOINT: "cli",
    AGENTICDADDY_CLAUDE: NO_CLAUDE,
    ...coverage,
    ...extra,
  };
};

export const dispatch = (
  args: string | readonly string[],
  input: unknown,
  home: string,
  extra: Vars = {}
): Run => {
  const r = spawnSync(
    process.execPath,
    [DISPATCH, ...(typeof args === "string" ? [args] : args)],
    {
      input: typeof input === "string" ? input : JSON.stringify(input),
      env: env(home, extra),
      encoding: "utf-8",
    }
  );
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

export const statePath = (home: string, session = SESSION): string =>
  path.join(home, ".claude", "agenticdaddy", "state", `${session}.json`);

export const readState = (home: string, session = SESSION) => {
  const p = statePath(home, session);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf-8")) : null;
};

export const writeState = (
  home: string,
  state: unknown,
  session = SESSION
): void => {
  write(statePath(home, session), JSON.stringify(state));
};

// --- phase 2: the CLI and plan bodies ---

export const AD = path.join(PLUGIN, "bin", "ad.ts");

export interface AdOptions {
  home?: string;
  cwd?: string;
  input?: string;
  extra?: Vars;
}

// Runs ad.ts the way the model's Bash tool does: a working folder, a session id in the environment.
export const ad = (
  args: readonly string[],
  { home, cwd, input = "", extra = {} }: AdOptions = {}
): Run => {
  const r = spawnSync(process.execPath, [AD, ...args], {
    cwd,
    input,
    env: env(home, { CLAUDE_CODE_SESSION_ID: SESSION, ...extra }),
    encoding: "utf-8",
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

/** The fields of one task; a test sets only the ones it is about. */
export interface TaskFields {
  title?: string;
  files?: string;
  change?: string;
  test?: string;
  catches?: string;
  check?: string;
  expected?: string;
  focus?: string;
}

// One task in the plugin spec 6.4 format. Every field is filled, so a test changes only the one it is about.
export const task = (n: number | string, o: TaskFields = {}): string => {
  const t = {
    title: `task ${n}`,
    files: `src/f${n}.js`,
    change: "do the thing.",
    test: "none",
    catches: "n/a",
    check: "true",
    expected: "exit 0",
    focus: "nothing",
    ...o,
  };
  return `- [ ] T${n} ${t.title}\n  Files: ${t.files}\n  Change: ${t.change}\n  Test: ${t.test}   Catches: ${t.catches}\n  Check: ${t.check}   Expected: ${t.expected}\n  Review focus: ${t.focus}\n`;
};

// A plan body as a skill pipes it to `ad.ts plan new`: no front matter.
export const body = (tasks: readonly string[], title = "Add slugify"): string =>
  `# ${title}\nGoal: a goal.\nConstraints: none.\n\n${tasks.join("\n")}\nRulings:\n`;

export const plansDir = (home: string, project: string): string =>
  path.join(home, ".claude", "agenticdaddy", "plans", project);

// --- phase 4: what is on disk ---

// The folder of an entry that readdirSync lists. Node has parentPath from 20.12 on, and the
// plugin needs 22.18 or newer, so it is always there.
export const folderOf = (entry: Dirent): string => entry.parentPath;

// Every folder and file under `dir`: a folder as "dir", a file as a hash of its bytes. Two
// snapshots are equal only when nothing was added, removed or changed.
export const snapshot = (dir: string): Record<string, string> => {
  if (!existsSync(dir)) {
    return {};
  }
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .map((entry): [string, string] => [
        path.join(folderOf(entry), entry.name),
        entry.isDirectory()
          ? "dir"
          : createHash("sha256")
              .update(readFileSync(path.join(folderOf(entry), entry.name)))
              .digest("hex"),
      ])
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
  );
};
