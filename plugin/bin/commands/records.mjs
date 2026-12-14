// The session records on this machine, for the commands that look across projects: search,
// and memory load or list with --project. Read with Node: no index and no process.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { root } from '../../hooks/lib/state.mjs';
import { parseRecord } from '../../hooks/lib/record.mjs';

// Every record, newest first: { file, header, body, sections, at }. A file that is not a record is skipped.
export function readRecords() {
  const dir = join(root(), 'sessions');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).flatMap((entry) => {
    const folder = join(dir, entry.name);
    return readdirSync(folder).filter((name) => name.endsWith('.md')).flatMap((name) => {
      try {
        const record = parseRecord(readFileSync(join(folder, name), 'utf8'));
        return record ? [{ file: join(folder, name), ...record, at: record.header.end || record.header.start || record.header.date || '' }] : [];
      } catch {
        return [];
      }
    });
  }).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

// For each project a record names: the worktree of its newest record that still exists on
// disk, or null when every one is gone. The memory adapter is built for one folder, so this
// is how a command finds another project's store. Two repos with the same folder name are
// one project to the plugin (phase 1, question 5): the one used last is the one found.
export function projectWorktrees(records) {
  const found = new Map();
  for (const { header } of records) {
    if (!header.project || found.get(header.project)) continue;
    found.set(header.project, header.worktree && existsSync(header.worktree) ? header.worktree : null);
  }
  return found;
}
