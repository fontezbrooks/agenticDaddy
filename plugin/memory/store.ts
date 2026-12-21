// A folder of Markdown files addressed by key ("ad/notes/x" -> <dir>/ad/notes/x.md).
// Both backends are built from this. Options:
//   writable(key)  which keys may be saved or removed (default: all)
//   hidden(key)    keys this store never shows or reads (default: none)
//   prefix         a key prefix the folder already stands for: with prefix "ad/",
//                  key "ad/notes/x" is the file <dir>/notes/x.md
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";

import { at } from "../hooks/lib/read.ts";
import { writeAtomic } from "../hooks/lib/state.ts";

// Every key agenticDaddy writes starts with this.
export const OURS = "ad/";
const KEY =
  /^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/u;

export const isKey = (key: unknown): key is string =>
  typeof key === "string" && KEY.test(key);

export interface Health {
  readonly ok: boolean;
  readonly detail: string;
}

export interface Listed {
  readonly key: string;
  readonly updated: string;
}

export interface Hit {
  readonly key: string;
  readonly line: string;
  readonly updated: string;
}

export interface ScopedHit extends Hit {
  readonly scope: string;
}

export interface FileStore {
  readonly dir: string;
  readonly ownDir: string;
  save: (key: string, text: string) => { key: string };
  load: (key: string) => string | null;
  remove: (key: string) => void;
  list: () => Listed[];
  search: (words: readonly string[]) => Hit[];
  health: () => Health;
}

export interface StoreOptions {
  readonly writable?: (key: string) => boolean;
  readonly hidden?: (key: string) => boolean;
  readonly prefix?: string;
}

// The six adapter functions (plugin spec 8.1). scope is "project" (the current repo) or
// "global"; any other value throws.
export interface MemoryBackend {
  readonly name: string;
  readonly ownDirs: Readonly<Record<string, string>>;
  save: (entry: {
    scope: string;
    key: string;
    text: string;
  }) => Promise<{ key: string }>;
  load: (entry: { scope: string; key: string }) => Promise<string | null>;
  remove: (entry: { scope: string; key: string }) => Promise<void>;
  list: (entry: { scope: string }) => Promise<Listed[]>;
  search: (query: {
    words: readonly string[];
    scope?: string | undefined;
    limit?: number | undefined;
  }) => Promise<ScopedHit[]>;
  health: () => Promise<Health>;
}

// Where a backend keeps its files: built by memory() in index.ts and given to each backend's create().
export interface BackendPlace {
  readonly home: string;
  readonly cwd: string;
  readonly repoRoot: string | null;
  readonly mainRoot: string | null;
  readonly project: string;
}

interface Found {
  readonly key: string;
  readonly path: string;
}

const updated = (file: string): string => statSync(file).mtime.toISOString();

// Throws for a key that is not a memory key, or one that leaves the folder.
const invalid = (key: string): never => {
  throw new Error(`invalid memory key: ${JSON.stringify(key)}`);
};

export const fileStore = (
  dir: string,
  {
    writable = () => true,
    hidden = () => false,
    prefix = "",
  }: StoreOptions = {}
): FileStore => {
  const root = path.resolve(dir);

  const pathFor = (key: string): string | null => {
    if (!isKey(key)) {
      return invalid(key);
    }
    if (hidden(key) || !key.startsWith(prefix)) {
      return null;
    }
    const file = path.resolve(root, `${key.slice(prefix.length)}.md`);
    return file.startsWith(root + path.sep) ? file : invalid(key);
  };

  const writePath = (key: string): string => {
    const file = pathFor(key);
    if (!file) {
      throw new Error(
        `invalid memory key for this scope: ${JSON.stringify(key)}`
      );
    }
    if (!writable(key)) {
      throw new Error(
        `memory key ${JSON.stringify(key)} can't be written: agenticDaddy writes only under ad/`
      );
    }
    return file;
  };

  const keys = (folder = root): Found[] => {
    if (!existsSync(folder)) {
      return [];
    }
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        return keys(file);
      }
      const key =
        prefix +
        file
          .slice(root.length + 1, -3)
          .split(path.sep)
          .join("/");
      const isMemory = entry.name.endsWith(".md") && isKey(key) && !hidden(key);
      return isMemory ? [{ key, path: file }] : [];
    });
  };

  return {
    dir: root,
    // The folder the keys under ad/ are in: the only folder agenticDaddy writes to.
    ownDir: path.resolve(root, OURS.slice(prefix.length)),
    save(key, text) {
      writeAtomic(writePath(key), String(text));
      return { key };
    },
    load(key) {
      const file = pathFor(key);
      try {
        return file ? readFileSync(file, "utf-8") : null;
      } catch (error) {
        if (at(error, "code") === "ENOENT") {
          return null;
        }
        throw error;
      }
    },
    remove(key) {
      rmSync(writePath(key), { force: true });
    },
    list() {
      return keys().map(({ key, path: file }) => ({
        key,
        updated: updated(file),
      }));
    },
    // One hit per memory: the first line that holds any of the words, when the memory holds all of them.
    search(words) {
      const wanted = words
        .map((word) => String(word).toLowerCase())
        .filter(Boolean);
      // No word would match every memory.
      return wanted.length === 0
        ? []
        : keys().flatMap(({ key, path: file }) => {
            const text = readFileSync(file, "utf-8");
            const lower = text.toLowerCase();
            if (!wanted.every((word) => lower.includes(word))) {
              return [];
            }
            const line =
              text
                .split("\n")
                .find((each) =>
                  wanted.some((word) => each.toLowerCase().includes(word))
                ) ?? "";
            return [{ key, line: line.trim(), updated: updated(file) }];
          });
    },
    // Can the folder, or the nearest folder that exists above it, be written?
    health() {
      let folder = root;
      while (!existsSync(folder) && path.dirname(folder) !== folder) {
        folder = path.dirname(folder);
      }
      try {
        // oxlint-disable-next-line no-bitwise -- fs takes the two access modes as one number of flags
        accessSync(folder, constants.W_OK | constants.R_OK);
        return { ok: true, detail: `${root} is writable` };
      } catch {
        return { ok: false, detail: `${folder} can't be read and written` };
      }
    },
  };
};

// The value of `run` as a promise, and what it throws as a rejected one, as an async function gives.
// oxlint-disable-next-line require-await -- the async is what turns a throw into a rejection
const settle = async <T>(run: () => T): Promise<T> => run();

// The six adapter functions (plugin spec 8.1) over one store per scope.
export const backend = (
  name: string,
  stores: Readonly<Record<string, FileStore>>
): MemoryBackend => {
  const store = (scope: unknown): FileStore => {
    const found =
      typeof scope === "string" && Object.hasOwn(stores, scope)
        ? stores[scope]
        : undefined;
    if (found === undefined) {
      throw new Error(`invalid memory scope: ${JSON.stringify(scope)}`);
    }
    return found;
  };
  return {
    name,
    // Not one of the six functions: where each scope keeps the keys under ad/. `ad.mjs changed`
    // reads it, so a memory file inside a repo is never offered for a commit.
    ownDirs: Object.fromEntries(
      Object.entries(stores).map(([scope, each]) => [scope, each.ownDir])
    ),
    // Each function returns a promise, so a throw from a store comes back as a rejected promise.
    // The arguments are read inside too: a call with none is rejected, and does not throw.
    save: (entry) =>
      settle(() => store(entry.scope).save(entry.key, entry.text)),
    load: (entry) => settle(() => store(entry.scope).load(entry.key)),
    remove: (entry) =>
      settle(() => {
        store(entry.scope).remove(entry.key);
      }),
    list: (entry) => settle(() => store(entry.scope).list()),
    search: (query) =>
      settle(() => {
        const { words, scope, limit = 5 } = query;
        const scopes = scope ? [scope] : Object.keys(stores);
        return scopes
          .flatMap((each) =>
            store(each)
              .search(words)
              .map((hit) => ({ scope: each, ...hit }))
          )
          .slice(0, limit);
      }),
    health: () =>
      settle(() => {
        const results = Object.values(stores).map((each) => each.health());
        return {
          ok: results.every((result) => result.ok),
          detail: results.map((result) => result.detail).join("; "),
        };
      }),
  };
};
