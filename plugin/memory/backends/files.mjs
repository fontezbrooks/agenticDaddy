// The second backend: the same Markdown under ~/.claude/agenticdaddy/memory/. It proves
// the adapter can be swapped, and it is what tests use so they never touch Serena.
import { join } from 'node:path';
import { fileStore, backend } from '../store.mjs';

export function create({ home, project }) {
  const root = join(home, '.claude', 'agenticdaddy', 'memory');
  return backend('files', {
    project: fileStore(join(root, 'projects', project)),
    global: fileStore(join(root, 'global')),
  });
}
