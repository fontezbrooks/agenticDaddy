// Tests for scripts/coverage-parts.ts: CI runs the tests in two halves, each keeps its raw V8
// coverage, and one run of Node's test runner checks the limits on both together. These tests hold
// the two ways that check could pass on less than the whole: a half that is missing or empty, and
// limits in CI that are not the limits of `bun run test`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { copyParts, trimFolder } from "./coverage-parts.ts";

const NODE_SCRIPT = { url: "node:internal/main", functions: [{ ranges: [] }] };
const PLUGIN_SCRIPT = {
  url: "file:///work/plugin/hooks/dispatch.ts",
  functions: [{ ranges: [{ count: 1, endOffset: 9, startOffset: 0 }] }],
};
const EVAL_SCRIPT = { url: "[eval]", functions: [] };
const NAME_A = "coverage-101-1766300000000-0.json";
const NAME_B = "coverage-202-1766300000001-0.json";

const scratch = (): string =>
  mkdtempSync(path.join(tmpdir(), "coverage-parts-test-"));

const folderWith = (files: Record<string, unknown>): string => {
  const folder = scratch();
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(folder, name), JSON.stringify(content));
  }
  return folder;
};

const readJson = (file: string): unknown =>
  JSON.parse(readFileSync(file, "utf-8"));

// Catches: a trim that keeps Node's own scripts (the artifact grows tenfold) or drops a file:
// script or another field (the merged numbers would change).
test("trim keeps only the file: scripts and every other field of a coverage file", () => {
  const raw = {
    "source-map-cache": { x: 1 },
    result: [NODE_SCRIPT, PLUGIN_SCRIPT, EVAL_SCRIPT],
    timestamp: 5,
  };
  const folder = folderWith({ [NAME_A]: raw, "notes.txt": "left alone" });

  assert.equal(trimFolder(folder), 1);

  assert.deepEqual(readJson(path.join(folder, NAME_A)), {
    "source-map-cache": { x: 1 },
    result: [PLUGIN_SCRIPT],
    timestamp: 5,
  });
  assert.equal(
    readFileSync(path.join(folder, "notes.txt"), "utf-8"),
    '"left alone"'
  );
});

// Catches: a half whose tests wrote no coverage, uploaded as if it had.
test("trim refuses a folder that is missing or holds no coverage file", () => {
  assert.throws(() => trimFolder(path.join(scratch(), "absent")), /absent/u);
  assert.throws(
    () => trimFolder(folderWith({ "other.json": {} })),
    /no coverage file/u
  );
});

// Catches: a coverage file that is not what V8 writes, trimmed into something Node misreads.
test("trim refuses a coverage file without a list of scripts", () => {
  const folder = folderWith({ [NAME_A]: { timestamp: 1 } });
  assert.throws(() => trimFolder(folder), new RegExp(NAME_A, "u"));
});

// Catches: a merge that leaves out one half's files, so its coverage is not counted.
test("copy puts every coverage file of every half into the folder the runner reads", () => {
  const first = folderWith({ [NAME_A]: { result: [] }, "notes.txt": "x" });
  const second = folderWith({ [NAME_B]: { result: [PLUGIN_SCRIPT] } });
  const into = scratch();

  assert.equal(copyParts([first, second], into), 2);

  assert.deepEqual(readdirSync(into).toSorted(), [NAME_A, NAME_B]);
  assert.deepEqual(readJson(path.join(into, NAME_B)), {
    result: [PLUGIN_SCRIPT],
  });
});

// Catches: the limits checked on one half or on nothing. With no file Node counts 0 of 0 lines as
// 100%, so an empty merge would pass every limit.
test("copy refuses no halves, a missing half, an empty half and no target", () => {
  const full = folderWith({ [NAME_A]: { result: [] } });
  const empty = scratch();
  assert.throws(() => copyParts([], scratch()), /no coverage folder/u);
  assert.throws(
    () => copyParts([full, path.join(empty, "gone")], scratch()),
    /gone/u
  );
  assert.throws(() => copyParts([full, empty], scratch()), /no coverage file/u);
  assert.throws(
    () => copyParts([full], undefined),
    /--experimental-test-coverage/u
  );
});

// Catches: two halves with a file of the same name, where the second would silently replace the
// first and its coverage would be lost.
test("copy refuses a file name that is already there", () => {
  const first = folderWith({ [NAME_A]: { result: [] } });
  const second = folderWith({ [NAME_A]: { result: [PLUGIN_SCRIPT] } });
  assert.throws(() => copyParts([first, second], scratch()), /EEXIST/u);
});

// Catches: the command line in CI that trims nothing and still exits 0.
test("the trim command exits 1 on a folder with no coverage, and 0 after a trim", () => {
  const script = path.join(import.meta.dirname, "coverage-parts.ts");
  const run = (args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { encoding: "utf-8" });

  const empty = run(["trim", scratch()]);
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /no coverage file/u);

  const folder = folderWith({ [NAME_A]: { result: [NODE_SCRIPT] } });
  const trimmed = run(["trim", folder]);
  assert.equal(trimmed.status, 0, trimmed.stderr);
  assert.deepEqual(readJson(path.join(folder, NAME_A)), { result: [] });

  assert.equal(run([]).status, 1);
});

const scriptsOf = (): Record<string, string> => {
  const file = path.join(import.meta.dirname, "..", "package.json");
  const json: unknown = readJson(file);
  assert.ok(typeof json === "object" && json !== null && "scripts" in json);
  const { scripts } = json;
  assert.ok(typeof scripts === "object" && scripts !== null);
  return Object.fromEntries(
    Object.entries(scripts).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string"
    )
  );
};

const WORDS = /"[^"]*"|'[^']*'|\S+/gu;
const wordsOf = (command: string | undefined): string[] =>
  command?.match(WORDS) ?? [];
const flagsOf = (words: string[]): string[] =>
  words.filter((word) => word.startsWith("--test-coverage-")).toSorted();
const patternsOf = (words: string[]): string[] =>
  words.filter((word) => word.startsWith('"tests/'));

// Catches: a limit or an included folder changed in `bun run test` and not in the check CI runs
// on the two halves, so CI checks other limits than the person sees.
test("the merged check in CI has the same coverage flags as bun run test, and the halves the same files", () => {
  const scripts = scriptsOf();
  const full = wordsOf(scripts.test);
  const coverage = wordsOf(scripts["test:coverage"]);
  const part = wordsOf(scripts["test:part"]);
  assert.ok(flagsOf(full).length >= 6, "bun run test has coverage flags");
  assert.deepEqual(flagsOf(coverage), flagsOf(full));
  assert.ok(coverage.includes("--experimental-test-coverage"));
  assert.ok(patternsOf(full).length > 0, "bun run test has file patterns");
  assert.deepEqual(patternsOf(part), patternsOf(full));
  assert.ok(part.some((word) => word.startsWith("--test-shard=")));
  assert.equal(flagsOf(part).length, 0);
});
