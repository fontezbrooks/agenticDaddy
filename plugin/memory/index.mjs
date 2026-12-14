// The memory adapter (plugin spec 8.1). One setting picks the backend; nothing outside
// this folder knows which one is in use. Every backend offers the same six functions:
//   save({ scope, key, text }) -> { key }      load({ scope, key }) -> text or null
//   search({ words, scope, limit }) -> [{ scope, key, line, updated }]
//   list({ scope }) -> [{ key, updated }]      remove({ scope, key })      health() -> { ok, detail }
// scope is "project" (the current repo) or "global". Adding a backend is one file in
// backends/ and one name in BACKENDS.
import { resolve, basename, dirname } from 'node:path';
import { gitInfo, commonGitDir } from '../hooks/lib/state.mjs';

export const BACKENDS = ['serena', 'files'];
const DEFAULT = 'serena';

// `backend` names one backend whatever the setting says. Only `memory migrate` passes it, for
// the store it copies to, and it checks the name first: here an unknown name means Serena.
export async function memory({ cwd, env = process.env, backend }) {
  const setting = backend ?? env.AGENTICDADDY_MEMORY ?? env.CLAUDE_PLUGIN_OPTION_MEMORY_BACKEND;
  const name = BACKENDS.includes(setting) ? setting : DEFAULT; // an unknown value means Serena
  const git = gitInfo(cwd);
  const { create } = await import(`./backends/${name}.mjs`);
  const common = commonGitDir(cwd);
  // mainRoot is the main checkout. It differs from repoRoot only in a linked worktree.
  return create({ home: env.HOME, cwd: resolve(cwd), repoRoot: git?.root ?? null, mainRoot: common ? dirname(common) : null, project: git?.project ?? basename(resolve(cwd)) });
}
