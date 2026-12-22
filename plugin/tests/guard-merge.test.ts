// Tests for the merge rule of guard (design 7.1, decision 9). By default it only writes down what it
// would have denied, in every profile, so the merges of an automation such as Honey Do go on. A person
// turns denying on with AGENTICDADDY_MERGE=deny or the plugin option merge. Then a merge is let through
// once, with the grant of a typed /ad:task --merge. No gh is started: guard only reads the command line.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { reasonToRefuseCheck } from "../hooks/rules/guard.ts";
import {
  DISPATCH,
  SESSION,
  dispatch,
  env,
  fixture,
  gitRepo,
  readState,
  statePath,
  tmp,
  write,
  writeState,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";

const repo = gitRepo();
const TURN = "turn-1";
// The merge Honey Do's run makes after Codex approved (the brief, R2).
const HONEY_DO =
  "gh pr merge 70 --repo fontezbrooks/agenticDaddy --merge --match-head-commit abc";
const DENY = { AGENTICDADDY_MERGE: "deny" };

interface Guarded {
  readonly allowed: boolean;
  readonly reason: string;
}

const guard = (
  home: string,
  command: string,
  extra: Vars = {},
  more: Record<string, unknown> = {}
): Guarded => {
  const r = dispatch(
    "PreToolUse",
    {
      ...fixture("PreToolUse/bash.json"),
      session_id: SESSION,
      cwd: repo,
      prompt_id: TURN,
      tool_input: { command, description: "test" },
      ...more,
    },
    home,
    extra
  );
  assert.deepEqual([r.status, r.stderr], [0, ""]);
  if (r.stdout === "") {
    return { allowed: true, reason: "" };
  }
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, "deny");
  return { allowed: false, reason: out.permissionDecisionReason };
};

const observed = (home: string): Record<string, unknown>[] => {
  const file = path.join(home, ".claude", "agenticdaddy", "observe.jsonl");
  return existsSync(file)
    ? readFileSync(file, "utf-8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];
};

const granted = (turn: string | null = TURN): string => {
  const home = tmp();
  writeState(home, { mergeGrant: { at: new Date().toISOString(), turn } });
  return home;
};

// --- the default: it only writes down ---

test("R2: in profile standard with nothing set, Honey Do's merge is let through and one line is logged", () => {
  const home = tmp();
  assert.equal(guard(home, HONEY_DO).allowed, true);
  const lines = observed(home);
  assert.equal(lines.length, 1);
  const [line] = lines;
  assert.equal(line?.rule, "merge");
  assert.equal(line?.would, "deny");
  assert.equal(line?.session, SESSION);
  assert.match(String(line?.reason), /switch is off/u);
  assert.match(String(line?.detail), /gh pr merge 70 --repo fontezbrooks/u);
});

test("by default no profile denies a merge, and each logs what it would have denied", () => {
  for (const profile of ["standard", "minimal", "observe", "nonsense"]) {
    const home = tmp();
    assert.equal(
      guard(home, "timeout 60 gh pr merge 38 --squash", {
        AGENTICDADDY_PROFILE: profile,
      }).allowed,
      true,
      profile
    );
    assert.equal(observed(home).length, 1, profile);
  }
});

test("a value of the setting other than deny only logs", () => {
  for (const value of ["log", "on", "yes", "", "denied"]) {
    const home = tmp();
    assert.equal(
      guard(home, "gh pr merge 1", { AGENTICDADDY_MERGE: value }).allowed,
      true,
      value
    );
  }
});

test("a command that merges nothing is let through and logs nothing, with denying on too", () => {
  for (const extra of [{}, DENY]) {
    const home = tmp();
    for (const command of [
      "gh pr view 38",
      "git merge main",
      'echo "gh pr merge"',
    ]) {
      assert.equal(guard(home, command, extra).allowed, true, command);
    }
    assert.deepEqual(observed(home), []);
    assert.equal(existsSync(statePath(home)), false, "no state is written");
  }
});

// --- denying on ---

test("with denying on, a merge with no grant is denied with the reason of the design", () => {
  const home = tmp();
  const { allowed, reason } = guard(home, HONEY_DO, DENY);
  assert.equal(allowed, false);
  assert.match(reason, /switch is off for this job/u);
  assert.match(reason, /\/ad:task --merge/u);
  assert.match(reason, /no other way|Do not try another way/u);
});

test("the plugin option merge=deny turns denying on, and the variable wins over it", () => {
  const home = tmp();
  assert.equal(
    guard(home, "gh pr merge 1", { CLAUDE_PLUGIN_OPTION_MERGE: "deny" })
      .allowed,
    false
  );
  assert.equal(
    guard(home, "gh pr merge 1", {
      CLAUDE_PLUGIN_OPTION_MERGE: "deny",
      AGENTICDADDY_MERGE: "log",
    }).allowed,
    true
  );
});

test("with denying on, profile observe still only logs", () => {
  const home = tmp();
  assert.equal(
    guard(home, "gh pr merge 1", { ...DENY, AGENTICDADDY_PROFILE: "observe" })
      .allowed,
    true
  );
  assert.equal(observed(home).length, 1);
});

test("every merge spelling the design lists is denied with denying on", () => {
  for (const command of [
    "gh pr merge 38",
    "gh pr merge --auto --squash",
    "cd repo && gh pr merge",
    "gh pr checks 38 && gh pr merge 38",
    "timeout 60 gh pr merge 38",
    "gh pr -R owner/repo merge 38",
    "gh api -X PUT repos/o/r/pulls/5/merge",
  ]) {
    assert.equal(guard(tmp(), command, DENY).allowed, false, command);
  }
});

// --- the grant ---

test("one merge with the grant of this turn is let through, the grant is gone, and a second merge is denied", () => {
  const home = granted();
  assert.equal(guard(home, HONEY_DO, DENY).allowed, true);
  assert.equal(readState(home).mergeGrant, null);
  assert.equal(guard(home, "gh pr merge 71", DENY).allowed, false);
});

test("in the default mode the grant is used up the same way, and the second merge is logged", () => {
  const home = granted();
  assert.equal(guard(home, "gh pr merge 1").allowed, true);
  assert.deepEqual(
    observed(home),
    [],
    "the granted merge is no would-be denial"
  );
  assert.equal(readState(home).mergeGrant, null);
  assert.equal(guard(home, "gh pr merge 2").allowed, true);
  assert.equal(observed(home).length, 1);
});

test("two merges in one command line are denied on one grant, and the grant stays", () => {
  const home = granted();
  assert.equal(
    guard(home, "gh pr merge 1 && gh pr merge 2", DENY).allowed,
    false
  );
  assert.notEqual(readState(home).mergeGrant, null);
});

// Found on bc00f1f by Codex: one merge in a loop runs once for each round, on one grant.
const REPEATED: readonly string[] = [
  'for pr in 70 71; do gh pr merge "$pr" --squash; done',
  'printf "70\\n71\\n" | while read -r pr; do gh pr merge "$pr" --squash; done',
  "echo 70 71 | xargs -n1 gh pr merge --squash",
  "until gh pr merge 70; do sleep 5; done",
  "find . -name '*.pr' -exec gh pr merge {} \\;",
];

test("with denying on, a merge inside a loop or a repeating program is denied on a grant, and the grant stays", () => {
  for (const command of REPEATED) {
    const home = granted();
    const { allowed, reason } = guard(home, command, DENY);
    assert.equal(allowed, false, command);
    assert.match(reason, /loop or a program that repeats/u, command);
    assert.notEqual(readState(home).mergeGrant, null, command);
  }
});

test("with no grant a merge inside a loop or a repeating program is denied as any merge", () => {
  for (const command of REPEATED) {
    const { allowed, reason } = guard(tmp(), command, DENY);
    assert.equal(allowed, false, command);
    assert.match(reason, /switch is off/u, command);
  }
});

test("in the default mode a granted merge in a loop is only logged, and the grant stays", () => {
  const home = granted();
  assert.equal(guard(home, REPEATED[0] ?? "").allowed, true);
  const [line] = observed(home);
  assert.equal(line?.rule, "merge");
  assert.match(String(line?.reason), /loop or a program that repeats/u);
  assert.notEqual(readState(home).mergeGrant, null);
});

test("a plain merge after a closed loop still passes on the grant, and uses it", () => {
  for (const command of [
    "gh pr merge 70",
    "for f in a b; do echo $f; done && gh pr merge 70 --squash",
  ]) {
    const home = granted();
    assert.equal(guard(home, command, DENY).allowed, true, command);
    assert.equal(readState(home).mergeGrant, null, command);
  }
});

test("a plan's check that merges through xargs is refused", () => {
  assert.match(
    String(
      reasonToRefuseCheck("echo 70 | xargs gh pr merge", repo, { HOME: tmp() })
    ),
    /merges a pull request/u
  );
});

test("a grant of another turn lets nothing through", () => {
  const home = granted("turn-0");
  assert.equal(guard(home, "gh pr merge 1", DENY).allowed, false);
});

test("a grant from an older Claude Code with no prompt_id is used once", () => {
  const home = granted(null);
  assert.equal(
    guard(home, "gh pr merge 1", DENY, { prompt_id: undefined }).allowed,
    true
  );
  assert.equal(readState(home).mergeGrant, null);
});

test("a grant in another session lets nothing through: a worker the run started does not inherit it", () => {
  const home = granted();
  const worker = {
    ...DENY,
    ORCA_TERMINAL_HANDLE: "structworker_9",
    CLAUDE_CODE_SESSION_ID: "worker-session",
  };
  assert.equal(
    guard(home, "gh pr merge 1", worker, { session_id: "worker-session" })
      .allowed,
    false
  );
  assert.notEqual(readState(home).mergeGrant, null);
});

test("a state that cannot be read means no grant: denied with denying on, logged without", () => {
  for (const [extra, allowed] of [
    [DENY, false],
    [{}, true],
  ] as const) {
    const home = tmp();
    write(statePath(home), "{ not json");
    assert.equal(guard(home, "gh pr merge 1", extra).allowed, allowed);
  }
});

test("a session id that is no id means no grant, and never a crash", () => {
  for (const [extra, allowed] of [
    [DENY, false],
    [{}, true],
  ] as const) {
    const home = granted();
    assert.equal(
      guard(home, "gh pr merge 1", extra, { session_id: "../../etc" }).allowed,
      allowed
    );
  }
});

test("a typed /ad:task --merge lets one merge through, and the second merge of the job is denied", () => {
  const home = tmp();
  const send = (event: string, input: Record<string, unknown>) => {
    const r = dispatch(
      event,
      { session_id: SESSION, cwd: repo, prompt_id: TURN, ...input },
      home,
      DENY
    );
    assert.deepEqual([r.status, r.stderr], [0, ""]);
  };
  send("UserPromptSubmit", {
    hook_event_name: "UserPromptSubmit",
    prompt: "/ad:task --merge ship the fix",
  });
  send("UserPromptExpansion", {
    ...fixture("verb/user-prompt-expansion.json"),
    session_id: SESSION,
    cwd: repo,
    prompt_id: TURN,
    command_name: "ad:task",
    command_args: "--merge ship the fix",
    prompt: "/ad:task --merge ship the fix",
  });
  assert.equal(guard(home, "gh pr merge 70 --squash", DENY).allowed, true);
  assert.equal(guard(home, "gh pr merge 70 --squash", DENY).allowed, false);
});

// --- what the model cannot change ---

test("a switch in the command's own environment changes nothing: guard reads the hook's", () => {
  for (const command of [
    "AGENTICDADDY_MERGE=log gh pr merge 1",
    "AGENTICDADDY_DISABLED=merge gh pr merge 1",
    "env AGENTICDADDY_DISABLED=guard gh pr merge 1",
    "AGENTICDADDY_PROFILE=observe gh pr merge 1",
  ]) {
    assert.equal(guard(tmp(), command, DENY).allowed, false, command);
  }
});

test("AGENTICDADDY_DISABLED=merge where Claude Code starts switches the rule off: nothing denied, nothing logged", () => {
  for (const off of ["merge", "edits, MERGE", "guard"]) {
    const home = tmp();
    assert.equal(
      guard(home, HONEY_DO, { ...DENY, AGENTICDADDY_DISABLED: off }).allowed,
      true,
      off
    );
    assert.deepEqual(observed(home), [], off);
  }
});

test("switching the merge rule off leaves the rest of guard on", () => {
  const { allowed } = guard(tmp(), "git push --force origin main", {
    AGENTICDADDY_DISABLED: "merge",
  });
  assert.equal(allowed, false);
});

test("a command guard denies for another reason keeps that reason and leaves the grant alone", () => {
  const home = granted();
  const { allowed, reason } = guard(
    home,
    "git push --force origin main && gh pr merge 1",
    DENY
  );
  assert.equal(allowed, false);
  assert.match(reason, /forced push/u);
  assert.notEqual(readState(home).mergeGrant, null);
});

test("broken input through the dispatcher is denied, and the hook exits 0", () => {
  const r = spawnSync(process.execPath, [DISPATCH, "PreToolUse"], {
    input: "{ not json",
    env: env(tmp(), DENY),
    encoding: "utf-8",
  });
  assert.equal(r.status, 0);
  assert.equal(
    JSON.parse(r.stdout).hookSpecificOutput.permissionDecision,
    "deny"
  );
});

// Found on c8d3e83 by Codex: a backslash at the end of a line made the merge two parts, and neither
// counted.
test("a merge split over lines with a backslash is denied, and refused in a plan's check", () => {
  const command = "gh api \\\n  -X PUT repos/o/r/pulls/5/merge";
  assert.equal(guard(tmp(), command, DENY).allowed, false);
  assert.match(
    String(reasonToRefuseCheck(command, repo, { HOME: tmp() })),
    /merges a pull request/u
  );
});

// Found on 4ccf047 by Codex: an if, a subshell or a substitution hid the merge from guard and the check.
test("a merge inside an if, a subshell or a substitution is denied, and refused in a plan's check", () => {
  for (const command of [
    "if gh pr checks 70; then gh pr merge 70 --squash; fi",
    "(gh pr merge 70 --squash)",
    "x=$(gh pr merge 70)",
  ]) {
    assert.equal(guard(tmp(), command, DENY).allowed, false, command);
    assert.match(
      String(reasonToRefuseCheck(command, repo, { HOME: tmp() })),
      /merges a pull request/u,
      command
    );
  }
});

// Found on 86ed9ed by Codex: a comment with an apostrophe, and gh api -iX PUT.
test("a merge after a comment with an apostrophe, or with -X in an option group, is denied and refused in a check", () => {
  for (const command of [
    "# Merge the PR's commits\ngh pr merge 70 --squash",
    "gh api -iX PUT repos/o/r/pulls/5/merge",
  ]) {
    assert.equal(guard(tmp(), command, DENY).allowed, false, command);
    assert.match(
      String(reasonToRefuseCheck(command, repo, { HOME: tmp() })),
      /merges a pull request/u,
      command
    );
  }
});

test("a forced push after a comment with an apostrophe is denied", () => {
  const { allowed } = guard(
    tmp(),
    "# push it's work\ngit push --force origin main"
  );
  assert.equal(allowed, false);
});

test("a # the shell does not read as a comment hides nothing after it", () => {
  for (const command of [
    "echo \\ # ; git push --force origin main",
    "echo foo\\\n# ; git push --force origin main",
    "echo \\\\\ngit push --force origin main",
  ]) {
    assert.equal(guard(tmp(), command).allowed, false, JSON.stringify(command));
  }
});

test("a forced push split over lines with a backslash is denied as on one line", () => {
  const { allowed, reason } = guard(
    tmp(),
    "git push \\\n  --force origin main"
  );
  assert.equal(allowed, false);
  assert.match(reason, /forced push/u);
});

// --- a plan's check ---

test("a plan's check that merges is refused whatever the switches say", () => {
  for (const vars of [
    { HOME: tmp() },
    { HOME: tmp(), AGENTICDADDY_DISABLED: "merge,guard" },
    { HOME: tmp(), AGENTICDADDY_MERGE: "log" },
  ]) {
    const reason = reasonToRefuseCheck("npm test && gh pr merge 1", repo, vars);
    assert.match(String(reason), /merges a pull request/u);
  }
  assert.equal(
    reasonToRefuseCheck("gh pr checks 1", repo, { HOME: tmp() }),
    null
  );
});

// Found on 7c5e49c by Codex: a redirection in front of gh hid the merge from guard and the check.
const REDIRECTED: readonly string[] = [
  "2>/dev/null gh pr merge 70 --squash",
  ">log gh pr merge 70",
  "&>/dev/null gh pr merge 70",
  "<f gh pr merge 70",
];

test("with denying on, a merge behind a redirection is denied with no grant, and refused in a plan's check", () => {
  for (const command of REDIRECTED) {
    const { allowed, reason } = guard(tmp(), command, DENY);
    assert.equal(allowed, false, command);
    assert.match(reason, /switch is off/u, command);
    assert.match(
      String(reasonToRefuseCheck(command, repo, { HOME: tmp() })),
      /merges a pull request/u,
      command
    );
  }
});

test("with denying on, one merge behind a redirection passes on the grant and uses it", () => {
  for (const command of REDIRECTED) {
    const home = granted();
    assert.equal(guard(home, command, DENY).allowed, true, command);
    assert.equal(readState(home).mergeGrant, null, command);
  }
});

// Found on 7c5e49c by Codex: two aliased mergePullRequest fields in one request merge twice.
const field = (alias: string, id: string): string =>
  `${alias}: mergePullRequest(input: {pullRequestId: "${id}"}) { clientMutationId }`;

test("with denying on, a GraphQL request with two merges is denied on one grant, and the grant stays", () => {
  const home = granted();
  const command = `gh api graphql -f query='mutation { ${field("a", "X")} ${field("b", "Y")} }'`;
  const { allowed, reason } = guard(home, command, DENY);
  assert.equal(allowed, false);
  assert.match(reason, /holds more than one/u);
  assert.notEqual(readState(home).mergeGrant, null);
});

test("with denying on, a GraphQL request with one merge passes on one grant", () => {
  const home = granted();
  const command = `gh api graphql -f query='mutation { ${field("a", "X")} }'`;
  assert.equal(guard(home, command, DENY).allowed, true);
  assert.equal(readState(home).mergeGrant, null);
});

// Found on 7c5e49c in round 4: a merge in a function's body was not read, and the function can be
// called more than once.
test("with denying on, a merge in a function's body is denied with no grant, and on a grant", () => {
  const command = "f(){ gh pr merge 70; }; f";
  assert.match(guard(tmp(), command, DENY).reason, /switch is off/u);
  const home = granted();
  const { allowed, reason } = guard(home, command, DENY);
  assert.equal(allowed, false);
  assert.match(reason, /function/u);
  assert.notEqual(readState(home).mergeGrant, null);
  assert.match(
    String(reasonToRefuseCheck(command, repo, { HOME: tmp() })),
    /merges a pull request/u
  );
});
