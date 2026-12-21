// The memory adapter (plugin spec 8.1). One setting picks the backend; nothing outside
// this folder knows which one is in use. Every backend offers the same six functions:
//   save({ scope, key, text }) -> { key }      load({ scope, key }) -> text or null
//   search({ words, scope, limit }) -> [{ scope, key, line, updated }]
//   list({ scope }) -> [{ key, updated }]      remove({ scope, key })      health() -> { ok, detail }
// scope is "project" (the current repo) or "global". Adding a backend is one file in
// backends/ and one name in BACKENDS. The types are MemoryBackend and BackendPlace in store.ts.
import path from "node:path";

import type { Env } from "../hooks/lib/flags.ts";
import { commonGitDir, gitInfo, root } from "../hooks/lib/state.ts";
import type { BackendPlace, MemoryBackend } from "./store.ts";

export const BACKENDS: readonly string[] = ["serena", "files"];
const DEFAULT = "serena";

// What each file in backends/ exports.
interface BackendModule {
  readonly create: (place: BackendPlace) => MemoryBackend;
}

export interface MemoryOptions {
  readonly cwd: string;
  readonly env?: Env;
  readonly backend?: string | undefined;
}

// HOME, two folders above root(). HOME is set in every session; without it root() throws, and the
// call fails, as it did when the path was joined from nothing.
const homeOf = (env: Env): string => path.dirname(path.dirname(root(env)));

// `backend` names one backend whatever the setting says. Only `memory migrate` passes it, for
// the store it copies to, and it checks the name first: here an unknown name means Serena.
export const memory = async ({
  cwd,
  env = process.env,
  backend,
}: MemoryOptions): Promise<MemoryBackend> => {
  const setting =
    backend ??
    env.AGENTICDADDY_MEMORY ??
    env.CLAUDE_PLUGIN_OPTION_MEMORY_BACKEND;
  // an unknown value means Serena
  const name =
    setting !== undefined && BACKENDS.includes(setting) ? setting : DEFAULT;
  const git = gitInfo(cwd);
  const { create }: BackendModule = await import(`./backends/${name}.ts`);
  const common = commonGitDir(cwd);
  // mainRoot is the main checkout. It differs from repoRoot only in a linked worktree.
  return create({
    home: homeOf(env),
    cwd: path.resolve(cwd),
    repoRoot: git?.root ?? null,
    mainRoot: common ? path.dirname(common) : null,
    project: git?.project ?? path.basename(path.resolve(cwd)),
  });
};
