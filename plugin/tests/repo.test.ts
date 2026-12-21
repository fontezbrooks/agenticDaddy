// The repository's own rules from the TypeScript port (spec "TypeScript port", step 1): no
// JavaScript, since step 9 ported the last of it, no file of code over 800 lines, no runtime
// dependency (R10), and test runs that never reach the paid live tests (R13).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const TOP = path.join(import.meta.dirname, "..", "..");

const MAX_LINES = 800;
// A file over the limit, with the lines it may keep. Step 8 split the last two (learn-worker and
// learned) by moving whole tests, so none is left.
const LONG = new Map<string, number>();
const DEV_DEPENDENCIES = new Map([
  ["@types/node", "26.6.12"],
  ["husky", null],
  ["oxfmt", null],
  ["oxlint", null],
  ["typescript", "6.0.3"],
  ["ultracite", null],
]);
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readJson = (file: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(
    readFileSync(path.join(TOP, file), "utf-8")
  );
  if (!isRecord(value)) {
    throw new Error(`${file} holds no JSON object.`);
  }
  return value;
};

const recordAt = (
  value: Record<string, unknown>,
  key: string
): Record<string, unknown> => {
  const found = value[key];
  return isRecord(found) ? found : {};
};

const tracked = (): string[] => {
  const result = spawnSync("git", ["ls-files", "-z"], {
    cwd: TOP,
    encoding: "utf-8",
  });
  if (result.status !== 0) {
    throw new Error(`git ls-files exited ${result.status}: ${result.stderr}`);
  }
  return result.stdout.split("\0").filter((file) => file !== "");
};

const lineCount = (file: string): number => {
  const text = readFileSync(path.join(TOP, file), "utf-8");
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
};

const JAVASCRIPT_FILE = /\.(?:js|mjs|cjs|jsx)$/u;
const CODE_FILE = /\.(?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$/u;
const TEST_FILE = /\.test\.[a-z]+$/u;

// Catches: a new JavaScript file in a repository that was ported to TypeScript. The list of files the
// port had still to move is empty since step 9, and gone.
test("no tracked file is JavaScript: the port moved every one to TypeScript", () => {
  const extra = tracked().filter((file) => JAVASCRIPT_FILE.test(file));
  assert.deepEqual(extra, [], "write these in TypeScript");
});

// Catches: a file of code that grows past what one reader can hold, or a long file that grows longer.
test("no file of code is over 800 lines, but the two named ones, and those do not grow", () => {
  const over = tracked()
    .filter((file) => CODE_FILE.test(file))
    .map((file) => ({ file, lines: lineCount(file) }))
    .filter(({ file, lines }) => lines > (LONG.get(file) ?? MAX_LINES));
  assert.deepEqual(over, []);
});

// R10. Catches: a package the installed plugin would need, which Claude Code never installs.
test("the plugin has no dependency, and the top has only the six tools for development", () => {
  const plugin = readJson("plugin/package.json");
  assert.deepEqual(plugin, { private: true, type: "module" });
  const top = readJson("package.json");
  for (const field of DEPENDENCY_FIELDS.filter(
    (name) => name !== "devDependencies"
  )) {
    assert.deepEqual(recordAt(top, field), {}, field);
  }
  const dev = recordAt(top, "devDependencies");
  assert.deepEqual(Object.keys(dev).toSorted(), [...DEV_DEPENDENCIES.keys()]);
  for (const [name, version] of DEV_DEPENDENCIES) {
    if (version !== null) {
      assert.equal(dev[name], version, name);
    }
  }
  assert.deepEqual(
    tracked().filter((file) => file.split("/").includes("node_modules")),
    []
  );
});

// R13. Catches: a test run that starts the paid live tests, which call the real claude.
test("the test runs name only the test files at the top of plugin/tests, and no live file is named like one", () => {
  // `test` runs on your computer, `test:part` runs each half of the tests in CI.
  const scripts = recordAt(readJson("package.json"), "scripts");
  for (const name of ["test", "test:part"]) {
    assert.equal(typeof scripts[name], "string", name);
    const patterns = String(scripts[name]).match(/"tests\/[^"]*"/gu) ?? [];
    assert.deepEqual(
      patterns,
      ['"tests/*.test.mjs"', '"tests/*.test.ts"'],
      name
    );
  }
  // `node --test` with no pattern takes every *.test.* file under the folder, live/ too.
  assert.deepEqual(
    tracked().filter(
      (file) => file.startsWith("plugin/tests/live/") && TEST_FILE.test(file)
    ),
    []
  );
  const workflow = readFileSync(
    path.join(TOP, ".github", "workflows", "check.yml"),
    "utf-8"
  );
  assert.match(workflow, /run: bun run test:part\n/u);
  assert.doesNotMatch(workflow, /node --test/u);
});
