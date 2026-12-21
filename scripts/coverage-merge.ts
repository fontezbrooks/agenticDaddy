// The check that merges the two halves of CI's test run. `bun run test:coverage` runs this one test
// under Node's test runner with the coverage limits of `bun run test`. The runner gives it the
// folder it reads coverage from (NODE_V8_COVERAGE); the test copies each half's raw coverage there.
// When the test is done, the runner merges every file in that folder the same way it merges the
// test processes of one full run, and fails under the limits. COVERAGE_PARTS lists the halves'
// folders, separated as PATH is. A missing or empty half fails the test, so the limits are never
// checked on less than both.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { copyParts } from "./coverage-parts.ts";

test("the coverage of every half goes to the folder the test runner merges", () => {
  const parts = (process.env.COVERAGE_PARTS ?? "")
    .split(path.delimiter)
    .filter((part) => part !== "");
  assert.ok(parts.length >= 2, "COVERAGE_PARTS names at least two folders");
  const copied = copyParts(parts, process.env.NODE_V8_COVERAGE);
  console.log(`Merged ${copied} coverage files from ${parts.length} folders.`);
});
