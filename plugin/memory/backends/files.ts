// The second backend: the same Markdown under ~/.claude/agenticdaddy/memory/. It proves
// the adapter can be swapped, and it is what tests use so they never touch Serena.
import path from "node:path";

import { backend, fileStore } from "../store.ts";
import type { BackendPlace, MemoryBackend } from "../store.ts";

export const create = ({ home, project }: BackendPlace): MemoryBackend => {
  const root = path.join(home, ".claude", "agenticdaddy", "memory");
  return backend("files", {
    project: fileStore(path.join(root, "projects", project)),
    global: fileStore(path.join(root, "global")),
  });
};
