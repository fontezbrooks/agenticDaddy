// The temporary folders a test makes with `tmp` and `gitRepo` are removed when its process ends,
// and a folder that can't be removed fails the run with its path, never quietly.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { must, tmp } from "./helpers.ts";

const HELPERS = pathToFileURL(
  path.join(import.meta.dirname, "helpers.ts")
).href;

// Runs `body` in a new node process that imports the helpers, with its temporary folder in `dir`.
const child = (dir: string, body: string) =>
  spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { gitRepo, keepTemporaryFolders, tmp, write } from ${JSON.stringify(HELPERS)};\nimport { chmodSync, rmSync } from "node:fs";\n${body}`,
    ],
    {
      env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir },
      encoding: "utf-8",
    }
  );

test("the folders of tmp and gitRepo are gone when the process ends, also with files in them", () => {
  const dir = tmp("ad-clean-");
  const r = child(
    dir,
    'write(tmp() + "/a/b.txt", "x");\ntmp("ad-other-");\ngitRepo();\nconsole.log("made");'
  );
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /made/u);
  assert.deepEqual(readdirSync(dir), []);
});

test("a folder the test removed itself is no error", () => {
  const dir = tmp("ad-clean-");
  const r = child(dir, "rmSync(tmp(), { recursive: true });");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.deepEqual(readdirSync(dir), []);
});

test("the exit code of the run stays as it was when every folder is removed", () => {
  const dir = tmp("ad-clean-");
  const r = child(dir, "tmp();\nprocess.exitCode = 3;");
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(readdirSync(dir), []);
});

test("a folder that can't be removed fails the run and is named, and the others are still removed", (t) => {
  const dir = tmp("ad-clean-");
  // Writable again, so that this file's own clean-up can remove what the child could not.
  t.after(() => {
    for (const name of readdirSync(dir)) {
      chmodSync(path.join(dir, name, "locked"), 0o755);
    }
  });
  const r = child(
    dir,
    'const kept = tmp("ad-kept-");\nwrite(kept + "/locked/file", "x");\nchmodSync(kept + "/locked", 0o555);\ntmp("ad-gone-");'
  );
  assert.equal(r.status, 1, r.stderr);
  const left = readdirSync(dir);
  assert.equal(left.length, 1, String(left));
  const kept = must(left[0], "the folder that could not be removed");
  assert.match(kept, /^ad-kept-/u);
  assert.match(r.stderr, /could not remove the temporary folder/u);
  assert.ok(r.stderr.includes(path.join(dir, kept)), r.stderr);
});

test("a program that keeps its folders finds them there after it ended", () => {
  const dir = tmp("ad-clean-");
  const r = child(dir, 'keepTemporaryFolders();\ntmp("ad-kept-");');
  assert.equal(r.status, 0, r.stderr);
  assert.match(must(readdirSync(dir)[0], "the kept folder"), /^ad-kept-/u);
});
