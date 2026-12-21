// The repositories and the guard() runner that guard.test.ts and guard-2.test.ts share. Moved
// here, as they were, when the tests were split in two.
import assert from "node:assert/strict";
import path from "node:path";

import { dispatch, fixture, gitRepo, tmp, write } from "./helpers.ts";
import type { Vars } from "./helpers.ts";

export const base = fixture("PreToolUse/bash.json");

export const clean = gitRepo();

export const dirty = gitRepo();
write(path.join(dirty, "src", "a.ts"), "export const a = 2;\n");
write(path.join(dirty, "scratch.txt"), "untracked\n");

/** What guard did with one command: let it through, or denied it with a reason. */
export interface Guarded {
  allowed: boolean;
  reason?: string;
  home: string;
}

export const guard = (
  command: string,
  cwd = clean,
  extra: Vars = {},
  home = tmp()
): Guarded => {
  const r = dispatch(
    "PreToolUse",
    { ...base, cwd, tool_input: { command, description: "test" } },
    home,
    extra
  );
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout === "") {
    return { allowed: true, home };
  }
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, "PreToolUse");
  assert.equal(out.permissionDecision, "deny", "guard never uses ask");
  return { allowed: false, reason: out.permissionDecisionReason, home };
};
