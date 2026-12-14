// Copying agenticDaddy's own memories from one backend to another (plugin spec 8.1), so the
// setting can be changed without losing them. It only adds: it never removes a memory, never
// changes one that exists, and never writes to the store it reads from. It works through the
// adapter's functions and calls only list, load, health and save. Never remove.
import { createHash } from 'node:crypto';
import { OURS } from './store.mjs';

export const SCOPES = ['project', 'global'];

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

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
export async function plan({ source, target, scopes = SCOPES, project }) {
  const rows = [];
  let passed = 0;
  for (const scope of scopes) {
    const keys = (await source.list({ scope })).map((entry) => entry.key).sort();
    for (const key of keys) {
      if (!key.startsWith(OURS)) {
        passed += 1;
        continue;
      }
      const text = await source.load({ scope, key });
      if (text === null) continue; // gone since the list was made
      const there = await target.load({ scope, key });
      rows.push({ scope, key, size: Buffer.byteLength(text), sha256: sha256(text), action: there === null ? 'copy' : there === text ? 'same' : 'differs' });
    }
  }
  return { rows, passed, id: sha256(JSON.stringify([source.name, target.name, project, rows])).slice(0, 12), health: await target.health() };
}

// Copies every row marked `copy`, reads each one back and compares it with the source. The
// rows come back with `copied` or `failed` in place of `copy`. One failed key does not stop
// the others.
// ponytail: no lock. A memory another process writes to the target between the check and the
// save is replaced. The adapter has no "write only if missing". One person runs one command.
export async function apply(planned, { source, target }) {
  const rows = [];
  for (const row of planned.rows) {
    if (row.action !== 'copy') {
      rows.push(row);
      continue;
    }
    let action = 'failed';
    try {
      const text = await source.load(row);
      // Still what the plan saw in the source, and still missing in the target.
      if (text !== null && sha256(text) === row.sha256 && (await target.load(row)) === null) {
        await target.save({ scope: row.scope, key: row.key, text });
        if ((await target.load(row)) === text) action = 'copied';
      }
    } catch {
      // this key failed: the row says so
    }
    rows.push({ ...row, action });
  }
  return rows;
}
