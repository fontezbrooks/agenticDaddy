// The session records on this machine, for the commands that look across projects: search,
// and memory load or list with --project. Read with Node: no index and no process.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";

import { parseRecord } from "../../hooks/lib/record.ts";
import type { ParsedRecord } from "../../hooks/lib/record.ts";
import { root } from "../../hooks/lib/state.ts";

// A record as it is read here: the parsed record, its file, and when it ended (else started).
export interface RecordFile extends ParsedRecord {
  readonly file: string;
  readonly at: string;
}

const newestFirst = (a: RecordFile, b: RecordFile): number => {
  if (a.at < b.at) {
    return 1;
  }
  return a.at > b.at ? -1 : 0;
};

const readFolder = (folder: string): RecordFile[] =>
  readdirSync(folder)
    .filter((name) => name.endsWith(".md"))
    .flatMap((name) => {
      try {
        const record = parseRecord(
          readFileSync(path.join(folder, name), "utf-8")
        );
        return record
          ? [
              {
                file: path.join(folder, name),
                ...record,
                at:
                  record.header.end ||
                  record.header.start ||
                  record.header.date ||
                  "",
              },
            ]
          : [];
      } catch {
        return [];
      }
    });

// Every record, newest first: { file, header, body, sections, at }. A file that is not a record is skipped.
export const readRecords = (): RecordFile[] => {
  const dir = path.join(root(), "sessions");
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => readFolder(path.join(dir, entry.name)))
    .toSorted(newestFirst);
};

// For each project a record names: the worktree of its newest record that still exists on
// disk, or null when every one is gone. The memory adapter is built for one folder, so this
// is how a command finds another project's store. Two repos with the same folder name are
// one project to the plugin (phase 1, question 5): the one used last is the one found.
export const projectWorktrees = (
  records: readonly Pick<ParsedRecord, "header">[]
): Map<string, string | null> => {
  const found = new Map<string, string | null>();
  for (const { header } of records) {
    if (!header.project || found.get(header.project)) {
      continue;
    }
    found.set(
      header.project,
      header.worktree && existsSync(header.worktree) ? header.worktree : null
    );
  }
  return found;
};
