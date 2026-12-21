import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";

import { PLUGIN, env, tmp } from "./helpers.ts";
import type { Vars } from "./helpers.ts";

const ad = (args: readonly string[], extra: Vars = {}) =>
  spawnSync(process.execPath, [path.join(PLUGIN, "bin", "ad.ts"), ...args], {
    env: env(tmp(), extra),
    encoding: "utf-8",
  });

// Catches: a mistyped command that exits 0, which a skill would read as success.
test("unknown command exits 2 and prints usage", () => {
  const r = ad(["plann", "new"]);
  assert.equal(r.status, 2);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /unknown command: plann/u);
  assert.match(r.stderr, /Usage: ad\.ts <command>/u);
});

test("no command exits 2 and prints usage", () => {
  const r = ad([]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Usage: ad\.ts <command>/u);
});

test("help exits 0", () => {
  const r = ad(["help"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Usage: ad\.ts <command>/u);
});

// Catches: the CLI and the hooks disagreeing on which session's state they use.
test("help reports the session id it would use", () => {
  assert.match(
    ad(["help"], { CLAUDE_CODE_SESSION_ID: "sess-42" }).stdout,
    /session: sess-42/u
  );
  assert.match(ad(["help"]).stdout, /session: none/u);
});

// Catches: a command a skill names that the CLI does not have.
test("help lists plan, red, done, note, changed, rules, bun, remember, memory, load, search and learn", () => {
  const out = ad(["help"]).stdout;
  for (const name of [
    "plan",
    "red",
    "done",
    "note",
    "changed",
    "rules",
    "bun",
    "remember",
    "memory",
    "load",
    "search",
    "learn",
  ]) {
    assert.match(out, new RegExp(`^  ${name}\\s+\\S`, "mu"), name);
  }
});
