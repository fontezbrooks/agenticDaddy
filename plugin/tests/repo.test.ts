// The repository's own rules during the TypeScript port (spec "TypeScript port", step 1):
// JavaScript only on a list that gets shorter with each step, no file of code over 800 lines,
// no runtime dependency (R10), and test runs that never reach the paid live tests (R13).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const TOP = path.join(import.meta.dirname, "..", "..");

// The JavaScript of main before the port, and golden.test, which records main's outputs. Each step
// takes away the files it ports; step 9 takes away the last, and this list with them.
const JAVASCRIPT = [
  "plugin/bin/ad.mjs",
  "plugin/bin/commands/bun.mjs",
  "plugin/bin/commands/changed.mjs",
  "plugin/bin/commands/context.mjs",
  "plugin/bin/commands/doctor.mjs",
  "plugin/bin/commands/failure.mjs",
  "plugin/bin/commands/learn.mjs",
  "plugin/bin/commands/load.mjs",
  "plugin/bin/commands/memory.mjs",
  "plugin/bin/commands/note.mjs",
  "plugin/bin/commands/plan.mjs",
  "plugin/bin/commands/records.mjs",
  "plugin/bin/commands/remember.mjs",
  "plugin/bin/commands/rulepacks.mjs",
  "plugin/bin/commands/rules.mjs",
  "plugin/bin/commands/run.mjs",
  "plugin/bin/commands/search.mjs",
  "plugin/hooks/dispatch.mjs",
  "plugin/hooks/learn-worker.mjs",
  "plugin/hooks/lib/checks.mjs",
  "plugin/hooks/lib/flags.mjs",
  "plugin/hooks/lib/learn-brief.mjs",
  "plugin/hooks/lib/learned.mjs",
  "plugin/hooks/lib/mask.mjs",
  "plugin/hooks/lib/overlap.mjs",
  "plugin/hooks/lib/plans.mjs",
  "plugin/hooks/lib/prompt.mjs",
  "plugin/hooks/lib/record.mjs",
  "plugin/hooks/lib/shell.mjs",
  "plugin/hooks/lib/signals.mjs",
  "plugin/hooks/lib/stack.mjs",
  "plugin/hooks/lib/state.mjs",
  "plugin/hooks/lib/transcript.mjs",
  "plugin/hooks/rules/edits.mjs",
  "plugin/hooks/rules/enhance.mjs",
  "plugin/hooks/rules/guard.mjs",
  "plugin/hooks/rules/learn.mjs",
  "plugin/hooks/rules/load.mjs",
  "plugin/hooks/rules/save.mjs",
  "plugin/hooks/rules/tell.mjs",
  "plugin/hooks/rules/verb.mjs",
  "plugin/hooks/rules/verify.mjs",
  "plugin/hooks/rules/who.mjs",
  "plugin/memory/backends/files.mjs",
  "plugin/memory/backends/serena.mjs",
  "plugin/memory/handoff.mjs",
  "plugin/memory/index.mjs",
  "plugin/memory/migrate.mjs",
  "plugin/memory/store.mjs",
  "plugin/tests/ad-changed.test.mjs",
  "plugin/tests/ad-cli.test.mjs",
  "plugin/tests/ad-learn.test.mjs",
  "plugin/tests/ad-load.test.mjs",
  "plugin/tests/ad-memory.test.mjs",
  "plugin/tests/ad-note.test.mjs",
  "plugin/tests/ad-plan.test.mjs",
  "plugin/tests/ad-remember.test.mjs",
  "plugin/tests/ad-rules.test.mjs",
  "plugin/tests/ad-run.test.mjs",
  "plugin/tests/ad-search.test.mjs",
  "plugin/tests/brainstorm.test.mjs",
  "plugin/tests/cost.mjs",
  "plugin/tests/doctor.test.mjs",
  "plugin/tests/edits-verify.test.mjs",
  "plugin/tests/enhance.test.mjs",
  "plugin/tests/fixtures/claude-stubs/exit-97.mjs",
  "plugin/tests/fixtures/claude-stubs/reply.mjs",
  "plugin/tests/flags.test.mjs",
  "plugin/tests/golden.test.mjs",
  "plugin/tests/guard.test.mjs",
  "plugin/tests/handoff.test.mjs",
  "plugin/tests/helpers.mjs",
  "plugin/tests/hooks-config.test.mjs",
  "plugin/tests/learn-brief.test.mjs",
  "plugin/tests/learn-rule.test.mjs",
  "plugin/tests/learn-worker.test.mjs",
  "plugin/tests/learned.test.mjs",
  "plugin/tests/libs.test.mjs",
  "plugin/tests/live-judges.test.mjs",
  "plugin/tests/live/budget.mjs",
  "plugin/tests/live/cases.mjs",
  "plugin/tests/live/run.mjs",
  "plugin/tests/live/session.mjs",
  "plugin/tests/load.test.mjs",
  "plugin/tests/long-session.test.mjs",
  "plugin/tests/memory-contract.test.mjs",
  "plugin/tests/memory-serena.test.mjs",
  "plugin/tests/overlap.test.mjs",
  "plugin/tests/plans.test.mjs",
  "plugin/tests/rule-packs.test.mjs",
  "plugin/tests/signals.test.mjs",
  "plugin/tests/skills.test.mjs",
  "plugin/tests/stack.test.mjs",
  "plugin/tests/state.test.mjs",
  "plugin/tests/stretches.mjs",
  "plugin/tests/task-approval.test.mjs",
  "plugin/tests/tell.test.mjs",
  "plugin/tests/verb-save.test.mjs",
  "plugin/tests/who.test.mjs",
];

const MAX_LINES = 800;
// Over the limit today. Step 8 splits both by moving whole tests.
const LONG = new Map([
  ["plugin/tests/learn-worker.test.mjs", 845],
  ["plugin/tests/learned.test.mjs", 898],
]);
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

// Catches: a new JavaScript file in a repository that is being ported to TypeScript.
test("every tracked JavaScript file is on the list of files the port has still to move", () => {
  const extra = tracked().filter(
    (file) => JAVASCRIPT_FILE.test(file) && !JAVASCRIPT.includes(file)
  );
  assert.deepEqual(extra, [], "write these in TypeScript");
});

// Catches: a list that keeps a ported file, so it could come back as JavaScript unseen.
test("every file on the list is still tracked", () => {
  const files = new Set(tracked());
  assert.deepEqual(
    JAVASCRIPT.filter((file) => !files.has(file)),
    [],
    "take these off the list"
  );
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
  const script = recordAt(readJson("package.json"), "scripts").test;
  assert.equal(typeof script, "string");
  const patterns = String(script).match(/"tests\/[^"]*"/gu) ?? [];
  assert.deepEqual(patterns, ['"tests/*.test.mjs"', '"tests/*.test.ts"']);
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
  assert.match(workflow, /run: bun run test\n/u);
  assert.doesNotMatch(workflow, /node --test/u);
});
