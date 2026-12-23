import assert from "node:assert/strict";
import test from "node:test";

import { rulesFor, isObserve } from "../hooks/lib/flags.ts";
import type { Env } from "../hooks/lib/flags.ts";

const ALL = [
  "SessionStart",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "Stop",
  "SessionEnd",
  "UserPromptExpansion",
  "UserPromptSubmit",
  "PreCompact",
];
const on = (env: Env): string[] =>
  [...new Set(ALL.flatMap((e) => rulesFor(e, env)))].toSorted();

// Catches: the master switch leaving a rule running.
test("AGENTICDADDY=off turns every rule off", () => {
  assert.deepEqual(on({ AGENTICDADDY: "off" }), []);
});

// Catches: the list read as one name, so neither rule is turned off.
test("DISABLED=guard,verify turns off exactly those two", () => {
  assert.deepEqual(on({ AGENTICDADDY_DISABLED: "guard,verify" }), [
    "edits",
    "enhance",
    "fresh",
    "learn",
    "load",
    "onboard",
    "save",
    "tell",
    "triggers",
    "verb",
    "who",
  ]);
  assert.deepEqual(on({ AGENTICDADDY_DISABLED: " guard , verify " }), [
    "edits",
    "enhance",
    "fresh",
    "learn",
    "load",
    "onboard",
    "save",
    "tell",
    "triggers",
    "verb",
    "who",
  ]);
});

// Catches: minimal dropping a safety rule, or the ledger part of edits and verify (Fontez, answer B).
// That verify never blocks in minimal is in ledger-minimal.test.ts.
test("minimal turns off enhance, fresh and onboard, and keeps the rest, edits and verify for the ledger only", () => {
  assert.deepEqual(on({ AGENTICDADDY_PROFILE: "minimal" }), [
    "edits",
    "guard",
    "learn",
    "load",
    "save",
    "tell",
    "triggers",
    "verb",
    "verify",
    "who",
  ]);
});

test("the default profile runs all thirteen rules", () => {
  assert.deepEqual(on({}), [
    "edits",
    "enhance",
    "fresh",
    "guard",
    "learn",
    "load",
    "onboard",
    "save",
    "tell",
    "triggers",
    "verb",
    "verify",
    "who",
  ]);
});

// Catches: a typo in the profile silently disabling the safety rules.
test("an unknown profile falls back to standard", () => {
  assert.deepEqual(on({ AGENTICDADDY_PROFILE: "strictest" }), [
    "edits",
    "enhance",
    "fresh",
    "guard",
    "learn",
    "load",
    "onboard",
    "save",
    "tell",
    "triggers",
    "verb",
    "verify",
    "who",
  ]);
});

// Catches: a plugin option being ignored, or beating the environment variable.
test("plugin options are used when the environment variable is absent", () => {
  assert.deepEqual(on({ CLAUDE_PLUGIN_OPTION_PROFILE: "minimal" }), [
    "edits",
    "guard",
    "learn",
    "load",
    "save",
    "tell",
    "triggers",
    "verb",
    "verify",
    "who",
  ]);
  assert.deepEqual(
    on({
      CLAUDE_PLUGIN_OPTION_PROFILE: "minimal",
      AGENTICDADDY_PROFILE: "standard",
    }).length,
    13
  );
  assert.deepEqual(on({ CLAUDE_PLUGIN_OPTION_ENABLED: "false" }), []);
  assert.deepEqual(on({ CLAUDE_PLUGIN_OPTION_DISABLED: "load" }), [
    "edits",
    "enhance",
    "fresh",
    "guard",
    "learn",
    "onboard",
    "save",
    "tell",
    "triggers",
    "verb",
    "verify",
    "who",
  ]);
});

// Catches: observe dropping a rule, so the pilot week logs less than standard would do.
test("observe runs the standard rules and reports observe mode", () => {
  assert.deepEqual(on({ AGENTICDADDY_PROFILE: "observe" }), [
    "edits",
    "enhance",
    "fresh",
    "guard",
    "learn",
    "load",
    "onboard",
    "save",
    "tell",
    "triggers",
    "verb",
    "verify",
    "who",
  ]);
  assert.equal(isObserve({ AGENTICDADDY_PROFILE: "observe" }), true);
  assert.equal(isObserve({}), false);
});

// Catches: the async Stop registration also running verify, which would block twice.
test("a Stop registration limited to some rules runs only those, in order", () => {
  assert.deepEqual(rulesFor("Stop", {}, ["save", "learn"]), ["save", "learn"]);
  assert.deepEqual(rulesFor("Stop", {}, ["save", "learn", "triggers"]), [
    "save",
    "learn",
    "triggers",
  ]);
  assert.deepEqual(rulesFor("Stop", {}, ["verify", "tell"]), [
    "verify",
    "tell",
  ]);
  assert.deepEqual(rulesFor("Stop", {}, ["enhance", "verify", "tell"]), [
    "enhance",
    "verify",
    "tell",
  ]);
  assert.deepEqual(rulesFor("Stop", {}, ["verify"]), ["verify"]);
  // the ledger part of verify runs in minimal: it writes a line and never blocks
  assert.deepEqual(
    rulesFor("Stop", { AGENTICDADDY_PROFILE: "minimal" }, ["verify"]),
    ["verify"]
  );
});

// Catches: learning started before the record is written, or a compaction that runs a rule that can print.
test("PreCompact runs only learn, and SessionEnd runs save and then learn", () => {
  assert.deepEqual(rulesFor("PreCompact", {}), ["learn"]);
  assert.deepEqual(rulesFor("SessionEnd", {}), ["save", "learn"]);
  assert.deepEqual(rulesFor("SessionEnd", { AGENTICDADDY_DISABLED: "learn" }), [
    "save",
  ]);
  assert.deepEqual(
    rulesFor("PreCompact", { AGENTICDADDY_DISABLED: "learn" }),
    []
  );
  assert.deepEqual(
    rulesFor("PreCompact", { AGENTICDADDY_PROFILE: "observe" }),
    ["learn"]
  );
  assert.deepEqual(rulesFor("SessionEnd", {}, ["save"]), ["save"]);
});

// Catches: fresh before enhance, so its line comes first, onboard missing from the prompt or after
// fresh, or either one missing.
test("a prompt runs who, verb, tell, enhance, onboard and fresh, in that order", () => {
  assert.deepEqual(rulesFor("UserPromptSubmit", {}), [
    "who",
    "verb",
    "tell",
    "enhance",
    "onboard",
    "fresh",
  ]);
  assert.deepEqual(
    rulesFor("UserPromptSubmit", { AGENTICDADDY_DISABLED: "fresh,onboard" }),
    ["who", "verb", "tell", "enhance"]
  );
});
