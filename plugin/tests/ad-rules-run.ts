// The settings and helpers that ad-rules.test.ts and ad-rules-2.test.ts share. Moved here, as they were,
// when the tests were split in two.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, lstatSync, existsSync } from "node:fs";
import nodePath from "node:path";

import { ad, tmp, write } from "./helpers.ts";

export const COMMON = "# Common\n- Be clear.\n";

export const STYLE =
  '---\npaths:\n  - "**/*.ts"\n---\n# TypeScript\n- No any.\n';

export const TESTS =
  '---\npaths:\n  - "**/*.test.ts"\n---\n# TypeScript tests\n- Await.\n';

export const PY = '---\npaths:\n  - "**/*.py"\n---\n# Python\n- Type hints.\n';

export const sha = (text: string | NodeJS.ArrayBufferView) =>
  createHash("sha256").update(text).digest("hex");

// The packs a test installs from: common, typescript (two files) and python.
export const source = () => {
  const dir = tmp("ad-packs-");
  write(nodePath.join(dir, "README.md"), "not a pack\n");
  write(
    nodePath.join(dir, "common", "pack.json"),
    JSON.stringify({ summary: "Every language" })
  );
  write(nodePath.join(dir, "common", "coding-style.md"), COMMON);
  write(
    nodePath.join(dir, "typescript", "pack.json"),
    JSON.stringify({
      summary: "TypeScript",
      detect: { files: ["tsconfig.json"], deps: ["typescript"], ext: [".ts"] },
    })
  );
  write(nodePath.join(dir, "typescript", "coding-style.md"), STYLE);
  write(nodePath.join(dir, "typescript", "testing.md"), TESTS);
  write(
    nodePath.join(dir, "python", "pack.json"),
    JSON.stringify({
      summary: "Python",
      detect: { files: ["pyproject.toml"], ext: [".py"] },
    })
  );
  write(nodePath.join(dir, "python", "coding-style.md"), PY);
  return dir;
};

// Every file, folder and link under `dir`, with what each holds. Two equal trees are the same on disk.
export const tree = (dir: string) => {
  const walk = (at: string): string[] =>
    readdirSync(at)
      .toSorted()
      .flatMap((name) => {
        const path = nodePath.join(at, name);
        const stat = lstatSync(path);
        const rel = nodePath.relative(dir, path);
        if (stat.isSymbolicLink()) {
          return [`${rel} -> link`];
        }
        if (stat.isDirectory()) {
          return [`${rel}/`, ...walk(path)];
        }
        return [`${rel} ${sha(readFileSync(path))}`];
      });
  return existsSync(dir) ? walk(dir) : [];
};

export const setup = () => {
  const home = tmp();
  const packs = source();
  const cwd = tmp("ad-cwd-");
  const rules = (...args: string[]) =>
    ad(["rules", ...args], {
      home,
      cwd,
      extra: { AGENTICDADDY_RULES_DIR: packs },
    });
  const base = nodePath.join(home, ".claude", "rules", "agenticdaddy");
  return {
    home,
    packs,
    cwd,
    rules,
    base,
    record: () =>
      JSON.parse(readFileSync(nodePath.join(base, "installed.json"), "utf-8")),
  };
};
