// The stack defaults for what people build with agenticDaddy, and whether bun is on this
// computer. This is the one home of the rule: load prints it at session start, and every
// verb reads it from there. The plugin itself stays on Node's standard library.
// Nothing here starts a process: bun is looked for on disk, never run.
import { statSync } from "node:fs";
import path from "node:path";

import type { Env } from "./flags.ts";
import { root } from "./state.ts";

const WINDOWS = process.platform === "win32";
const BUN = WINDOWS ? "bun.exe" : "bun";
// bun's own install command (bun.com/docs/installation).
const INSTALL = WINDOWS
  ? 'powershell -c "irm bun.sh/install.ps1|iex"'
  : "curl -fsSL https://bun.com/install | bash";

export const STACK_RULES: readonly string[] = [
  "- New web page, site or app: build it with React or Next.js, never plain HTML, unless the person asks for HTML. New Node project: use bun to install, run and test, unless the person says npm. Write both in TypeScript, not JavaScript, unless the person asks for JavaScript.",
  "- An existing project keeps its framework, lockfile and packageManager field. Never convert it.",
];

// The person said no to installing bun. `ad.mjs bun no` writes it, `ad.mjs bun ask` removes it.
export const declinedPath = (env: Env = process.env): string =>
  path.join(root(env), "no-bun");

// A folder this user may not search throws (EACCES): that is "not here", not a failed session start.
const isFile = (file: string): boolean => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

// Where bun's installer and Homebrew put it. A hook's PATH can miss these: the installer adds
// ~/.bun/bin to the shell profile, which a running session has not read.
// AGENTICDADDY_BUN_DIRS replaces the list (folders separated like PATH; empty means none).
const otherDirs = (env: Env): (string | undefined)[] => {
  const set = env.AGENTICDADDY_BUN_DIRS;
  const dirs =
    set === undefined
      ? [
          path.join(env.HOME ?? "", ".bun", "bin"),
          "/opt/homebrew/bin",
          "/usr/local/bin",
        ]
      : set.split(path.delimiter);
  return [env.BUN_INSTALL && path.join(env.BUN_INSTALL, "bin"), ...dirs];
};

export interface FoundBun {
  readonly path: string;
  readonly onPath: boolean;
}

const find = (dirs: readonly (string | undefined)[]): string | undefined =>
  dirs
    .filter((dir): dir is string => Boolean(dir))
    .map((dir) => path.join(dir, BUN))
    .find(isFile);

// { path, onPath } for the first bun found, or null.
export const findBun = (env: Env = process.env): FoundBun | null => {
  const onPath = find((env.PATH ?? "").split(path.delimiter));
  if (onPath) {
    return { path: onPath, onPath: true };
  }
  const other = find(otherDirs(env));
  return other ? { path: other, onPath: false } : null;
};

// What load says about bun: nothing when it is on PATH.
export const bunLine = (env: Env, isAttended: boolean): string => {
  const bun = findBun(env);
  if (bun?.onPath) {
    return "";
  }
  if (bun) {
    return `- bun is installed at ${bun.path} but is not on PATH here: call it by that path.`;
  }
  if (isFile(declinedPath(env))) {
    return "- bun is not installed, and the person said no to installing it: use npm. Do not ask again.";
  }
  if (!isAttended) {
    return "- bun is not installed, and nobody is here to ask. Do not install it. Use npm in this run, and say so.";
  }
  return `- bun is not installed on this computer. In your first reply, ask the person once whether to install it. Yes: run \`${INSTALL}\`, then call it by its full path in this session. No: run \`ad.mjs bun no\`, which ends this question for good, and use npm. Never install it without a yes.`;
};
