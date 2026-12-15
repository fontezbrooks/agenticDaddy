// A folder of Markdown files addressed by key ("ad/notes/x" -> <dir>/ad/notes/x.md).
// Both backends are built from this. Options:
//   writable(key)  which keys may be saved or removed (default: all)
//   hidden(key)    keys this store never shows or reads (default: none)
//   prefix         a key prefix the folder already stands for: with prefix "ad/",
//                  key "ad/notes/x" is the file <dir>/notes/x.md
import { readFileSync, readdirSync, rmSync, statSync, accessSync, existsSync, constants } from 'node:fs';
import { join, resolve, dirname, sep } from 'node:path';
import { writeAtomic } from '../hooks/lib/state.mjs';

// Every key agenticDaddy writes starts with this.
export const OURS = 'ad/';
const KEY = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

export const isKey = (key) => typeof key === 'string' && KEY.test(key);

export function fileStore(dir, { writable = () => true, hidden = () => false, prefix = '' } = {}) {
  const root = resolve(dir);

  function pathFor(key) {
    if (!isKey(key)) throw new Error(`invalid memory key: ${JSON.stringify(key)}`);
    if (hidden(key) || !key.startsWith(prefix)) return null;
    const path = resolve(root, `${key.slice(prefix.length)}.md`);
    if (!path.startsWith(root + sep)) throw new Error(`invalid memory key: ${JSON.stringify(key)}`);
    return path;
  }

  function writePath(key) {
    const path = pathFor(key);
    if (!path) throw new Error(`invalid memory key for this scope: ${JSON.stringify(key)}`);
    if (!writable(key)) throw new Error(`memory key ${JSON.stringify(key)} can't be written: agenticDaddy writes only under ad/`);
    return path;
  }

  function keys(folder = root) {
    if (!existsSync(folder)) return [];
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) return keys(path);
      if (!entry.name.endsWith('.md')) return [];
      const key = prefix + path.slice(root.length + 1, -3).split(sep).join('/');
      return isKey(key) && !hidden(key) ? [{ key, path }] : [];
    });
  }

  const updated = (path) => statSync(path).mtime.toISOString();

  return {
    dir: root,
    // The folder the keys under ad/ are in: the only folder agenticDaddy writes to.
    ownDir: resolve(root, OURS.slice(prefix.length)),
    save(key, text) {
      writeAtomic(writePath(key), String(text));
      return { key };
    },
    load(key) {
      const path = pathFor(key);
      try {
        return path ? readFileSync(path, 'utf8') : null;
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    remove(key) {
      rmSync(writePath(key), { force: true });
    },
    list() {
      return keys().map(({ key, path }) => ({ key, updated: updated(path) }));
    },
    // One hit per memory: the first line that holds any of the words, when the memory holds all of them.
    search(words) {
      const wanted = words.map((w) => String(w).toLowerCase()).filter(Boolean);
      if (wanted.length === 0) return [];
      return keys().flatMap(({ key, path }) => {
        const text = readFileSync(path, 'utf8');
        const lower = text.toLowerCase();
        if (!wanted.every((w) => lower.includes(w))) return [];
        const line = text.split('\n').find((l) => wanted.some((w) => l.toLowerCase().includes(w))) ?? '';
        return [{ key, line: line.trim(), updated: updated(path) }];
      });
    },
    // Can the folder, or the nearest folder that exists above it, be written?
    health() {
      let at = root;
      while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
      try {
        accessSync(at, constants.W_OK | constants.R_OK);
        return { ok: true, detail: `${root} is writable` };
      } catch {
        return { ok: false, detail: `${at} can't be read and written` };
      }
    },
  };
}

// The six adapter functions (plugin spec 8.1) over one store per scope.
export function backend(name, stores) {
  const store = (scope) => {
    if (!Object.hasOwn(stores, scope)) throw new Error(`invalid memory scope: ${JSON.stringify(scope)}`);
    return stores[scope];
  };
  return {
    name,
    // Not one of the six functions: where each scope keeps the keys under ad/. `ad.mjs changed`
    // reads it, so a memory file inside a repo is never offered for a commit.
    ownDirs: Object.fromEntries(Object.entries(stores).map(([scope, s]) => [scope, s.ownDir])),
    async save({ scope, key, text }) { return store(scope).save(key, text); },
    async load({ scope, key }) { return store(scope).load(key); },
    async remove({ scope, key }) { store(scope).remove(key); },
    async list({ scope }) { return store(scope).list(); },
    async search({ words, scope, limit = 5 }) {
      const scopes = scope ? [scope] : Object.keys(stores);
      return scopes.flatMap((s) => store(s).search(words).map((hit) => ({ scope: s, ...hit }))).slice(0, limit);
    },
    async health() {
      const results = Object.values(stores).map((s) => s.health());
      return { ok: results.every((r) => r.ok), detail: results.map((r) => r.detail).join('; ') };
    },
  };
}
