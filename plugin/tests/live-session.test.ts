// Tests for the PATH the live harness gives claude (live/session.ts): no ad.ts but the branch's own,
// which --plugin-dir adds. An installed agenticDaddy earlier on the PATH would run in its place.
// No test here starts the real claude: the PATH they give holds only temporary folders.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import { tmp } from "./helpers.ts";
import { pathWithoutAd, runSession } from "./live/session.ts";

// A folder for the PATH, with these files in it.
const folder = (...names: readonly string[]) => {
  const dir = tmp("ad-live-path-");
  for (const name of names) {
    writeFileSync(nodePath.join(dir, name), "#!/bin/sh\n", { mode: 0o755 });
  }
  return dir;
};

// Catches: an installed plugin's bin kept on the PATH, so its ad.ts runs instead of the branch's.
test("pathWithoutAd drops each folder that holds an ad.ts and keeps the rest in order", () => {
  const [installed, older, plain, other] = [
    folder("ad.ts"),
    folder("ad.ts", "gh"),
    folder("node"),
    folder(),
  ];
  const linked = tmp("ad-live-path-");
  symlinkSync(
    nodePath.join(installed, "ad.ts"),
    nodePath.join(linked, "ad.ts")
  );
  const named = tmp("ad-live-path-");
  mkdirSync(nodePath.join(named, "ad.ts.d"));
  assert.equal(
    pathWithoutAd(
      [plain, installed, other, older, linked, named, plain].join(":")
    ),
    [plain, other, named, plain].join(":")
  );
});

test("pathWithoutAd keeps a PATH with no ad.ts as it is, a missing folder and an empty entry too", () => {
  const plain = folder("node");
  const missing = nodePath.join(tmp("ad-live-path-"), "gone");
  assert.equal(pathWithoutAd(""), "");
  assert.equal(pathWithoutAd(`${plain}::${missing}`), `${plain}::${missing}`);
});

// Catches: runSession building its PATH from the inherited one as it is.
test("runSession gives claude a PATH with no folder that holds an ad.ts", async (t) => {
  const out = nodePath.join(tmp("ad-live-path-"), "path.txt");
  const stub = folder();
  writeFileSync(
    nodePath.join(stub, "claude"),
    '#!/bin/sh\nprintf %s "$PATH" > "$AD_TEST_PATH_OUT"\n',
    { mode: 0o755 }
  );
  const installed = folder("ad.ts");
  const plain = folder("node");
  const before = { out: process.env.AD_TEST_PATH_OUT, path: process.env.PATH };
  t.after(() => {
    process.env.PATH = before.path;
    if (before.out === undefined) {
      delete process.env.AD_TEST_PATH_OUT;
    } else {
      process.env.AD_TEST_PATH_OUT = before.out;
    }
  });
  process.env.PATH = [stub, installed, plain].join(":");
  process.env.AD_TEST_PATH_OUT = out;
  const run = await runSession({
    cwd: tmp("ad-live-path-"),
    plugin: null,
    messages: ["hello"],
    session: "00000000-0000-4000-8000-000000000000",
    model: "none",
    usd: 0,
  });
  assert.equal(run.error, undefined);
  const given = readFileSync(out, "utf-8").split(":");
  assert.deepEqual(given.slice(1), [stub, plain]);
  assert.ok(given[0]?.includes("ad-live-bin-"), given[0]);
});
