// Copying agenticDaddy's own memories from one backend to another (plugin spec 8.1), so the
// setting can be changed without losing them. It only adds: it never removes a memory, never
// changes one that exists, and never writes to the store it reads from. It works through the
// adapter's functions and calls only list, load, health and save. Never remove.
import { createHash } from "node:crypto";

import { OURS } from "./store.ts";
import type { Health, MemoryBackend } from "./store.ts";

export const SCOPES: readonly string[] = ["project", "global"];

// copy, same and differs come from plan(); copied and failed from apply().
export type Action = "copy" | "same" | "differs" | "copied" | "failed";

export interface Row {
  readonly scope: string;
  readonly key: string;
  readonly size: number;
  readonly sha256: string;
  readonly action: Action;
}

export interface Planned {
  readonly rows: Row[];
  readonly passed: number;
  readonly id: string;
  readonly health: Health;
}

export interface Stores {
  readonly source: MemoryBackend;
  readonly target: MemoryBackend;
}

const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

const actionFor = (there: string | null, text: string): Action => {
  if (there === null) {
    return "copy";
  }
  return there === text ? "same" : "differs";
};

// What a migration would do, and nothing written. One row per key under ad/ in the source:
//   copy     the target has no such key
//   same     the target holds the same text
//   differs  the target holds another text. Neither store is changed (phase 4, question 2).
// `passed` counts the keys outside ad/: a person's memories, Serena's own and the ones sc:save
// wrote. They are never copied. The id names this exact plan, so --apply copies only what a
// dry run showed.
// ponytail: texts are compared as UTF-8 strings. A memory file that is not valid UTF-8 would
// be copied with its bad bytes replaced. agenticDaddy never writes one. Compare bytes if a
// backend ever stores anything but text.
export const plan = async ({
  source,
  target,
  scopes = SCOPES,
  project,
}: Stores & {
  readonly scopes?: readonly string[];
  readonly project?: string | undefined;
}): Promise<Planned> => {
  const rows: Row[] = [];
  let passed = 0;
  // One after the other: each step reads what the step before it may have seen.
  for (const scope of scopes) {
    // oxlint-disable-next-line no-await-in-loop -- the scopes are read in order, as before
    const listed = await source.list({ scope });
    const keys = listed.map((entry) => entry.key).toSorted();
    for (const key of keys) {
      if (!key.startsWith(OURS)) {
        passed += 1;
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- one key at a time, as before
      const text = await source.load({ scope, key });
      // null: gone since the list was made
      if (text !== null) {
        // oxlint-disable-next-line no-await-in-loop -- one key at a time, as before
        const there = await target.load({ scope, key });
        rows.push({
          scope,
          key,
          size: Buffer.byteLength(text),
          sha256: sha256(text),
          action: actionFor(there, text),
        });
      }
    }
  }
  return {
    rows,
    passed,
    id: sha256(JSON.stringify([source.name, target.name, project, rows])).slice(
      0,
      12
    ),
    health: await target.health(),
  };
};

// Saved, then read back the same.
const savedSame = async (
  row: Row,
  text: string,
  target: MemoryBackend
): Promise<boolean> => {
  await target.save({ scope: row.scope, key: row.key, text });
  return (await target.load(row)) === text;
};

// Still what the plan saw in the source, still missing in the target, then saved and read back
// the same. False when any step says no.
const copyOne = async (
  row: Row,
  { source, target }: Stores
): Promise<boolean> => {
  const text = await source.load(row);
  const isUnchanged =
    text !== null &&
    sha256(text) === row.sha256 &&
    (await target.load(row)) === null;
  return isUnchanged && (await savedSame(row, text, target));
};

// Copies every row marked `copy`, reads each one back and compares it with the source. The
// rows come back with `copied` or `failed` in place of `copy`. One failed key does not stop
// the others.
// ponytail: no lock. A memory another process writes to the target between the check and the
// save is replaced. The adapter has no "write only if missing". One person runs one command.
export const apply = async (
  planned: Pick<Planned, "rows">,
  stores: Stores
): Promise<Row[]> => {
  const rows: Row[] = [];
  for (const row of planned.rows) {
    if (row.action !== "copy") {
      rows.push(row);
      continue;
    }
    let action: Action = "failed";
    try {
      // oxlint-disable-next-line no-await-in-loop -- one key at a time, so each row reads what the one before it wrote
      if (await copyOne(row, stores)) {
        action = "copied";
      }
    } catch {
      // this key failed: the row says so
    }
    rows.push({ ...row, action });
  }
  return rows;
};
