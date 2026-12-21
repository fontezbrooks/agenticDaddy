// Tests for `ad.ts plan new` approvals: a typed /ad:task, and a large plan that waits for a person
// (plugin spec 6.9). Part 2 of ad-plan.test.ts, split from it by moving whole tests.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  TRANSCRIPT,
  newPlan,
  only,
  project,
  repo,
  status,
} from "./ad-plan-run.ts";
import {
  ad,
  task,
  plansDir,
  dispatch,
  fixture,
  tmp,
  readState,
  writeState,
  SESSION,
  must,
} from "./helpers.ts";

// --- phase 3, T5: a typed /ad:task approves one standard plan ---
// Each test drives the real verb hook (a person typed the command), the real CLI and the real save hook.

const expansion = fixture("verb/user-prompt-expansion.json");

const typed = (home: string, verb: string, args = "") => {
  const r = dispatch(
    "UserPromptExpansion",
    {
      ...expansion,
      session_id: SESSION,
      cwd: repo,
      command_name: `ad:${verb}`,
      command_args: args,
      prompt: `/ad:${verb} ${args}`,
    },
    home
  );
  assert.deepEqual([r.status, r.stdout], [0, ""]);
};

const stopTurn = (home: string) => {
  const r = dispatch(
    ["Stop", "save"],
    {
      ...fixture("Stop/stop.json"),
      session_id: SESSION,
      cwd: repo,
      transcript_path: TRANSCRIPT,
    },
    home
  );
  assert.deepEqual([r.status, r.stdout], [0, ""]);
};

// The status and approved lines of the plan with this title.
const approvalOf = (home: string, title: string) => {
  const dir = plansDir(home, project);
  const name = must(
    readdirSync(dir).find((n) =>
      readFileSync(path.join(dir, n), "utf-8").includes(`# ${title}\n`)
    ),
    "the plan file"
  );
  return readFileSync(path.join(dir, name), "utf-8").split("\n").slice(1, 3);
};

const BY_TASK = /^approved: \d{4}-\d\d-\d\dT[\d:.]+Z, by: task$/u;

const DRAFT = ["status: draft", "approved:"];

test("after a typed /ad:task, a standard plan in an attended session is approved, by: task", () => {
  const home = tmp();
  typed(home, "task", 'execute "add a truncate helper"');
  const r = newPlan(home, [task(1), task(2), task(3), task(4)], {
    title: "Truncate",
  });
  assert.equal(r.status, 0, r.stderr);
  // oxlint-disable-next-line no-shadow -- the name main gave it; this test does not call the status helper
  const [status, approved] = approvalOf(home, "Truncate");
  assert.equal(status, "status: approved");
  assert.match(must(approved, "the approved line"), BY_TASK);
  assert.match(r.stdout, /Status: approved, by: task\./u);
  // The plan is one that ad.ts done accepts.
  assert.equal(ad(["done", "T1"], { home, cwd: repo }).status, 0);
});

// Catches: one typed /ad:task approving a second plan.
test("the second standard plan after the same typed /ad:task is a draft", () => {
  const home = tmp();
  typed(home, "task", "one job");
  newPlan(home, [task(1), task(2)], { title: "First" });
  newPlan(home, [task(1), task(2)], { title: "Second" });
  assert.match(
    must(approvalOf(home, "First")[1], "approvalOf(home, 'First')[1]"),
    BY_TASK
  );
  assert.deepEqual(approvalOf(home, "Second"), DRAFT);
});

test("a typed /ad:plan after /ad:task removes the grant, and the plan is a draft", () => {
  const home = tmp();
  typed(home, "task", "one job");
  typed(home, "plan", "something else");
  newPlan(home, [task(1), task(2)], { title: "Later" });
  assert.deepEqual(approvalOf(home, "Later"), DRAFT);
});

// Catches: a plan the model wrote on a later turn approved by an /ad:task typed turns ago.
test("a Stop event removes the grant, and the next standard plan is a draft", () => {
  const home = tmp();
  typed(home, "task", "one job");
  stopTurn(home);
  newPlan(home, [task(1), task(2)], { title: "Next turn" });
  assert.deepEqual(approvalOf(home, "Next turn"), DRAFT);
});

// Catches: a large plan run without the stop the spec asks for (plugin spec 6.9).
test("a large plan after a typed /ad:task is a draft, and the grant is not used up", () => {
  const home = tmp();
  typed(home, "task", "a big job");
  newPlan(home, [task(1), task(2)], { size: "large", title: "Big" });
  assert.deepEqual(approvalOf(home, "Big"), DRAFT);
  newPlan(home, [task(1), task(2)], { title: "Standard after" });
  assert.match(
    must(
      approvalOf(home, "Standard after")[1],
      "approvalOf(home, 'Standard after')[1]"
    ),
    BY_TASK
  );
});

// This is the model starting the task skill itself: no UserPromptExpansion event, so no grant.
test("with no typed verb at all, a standard plan is a draft", () => {
  const home = tmp();
  dispatch(
    "SessionStart",
    { ...fixture("SessionStart/startup.json"), session_id: SESSION, cwd: repo },
    home
  );
  newPlan(home, [task(1), task(2)], { title: "Untyped" });
  assert.deepEqual(approvalOf(home, "Untyped"), DRAFT);
});

test("a small plan after a typed /ad:task is approved by: size and leaves the grant set", () => {
  const home = tmp();
  typed(home, "task", "one job");
  newPlan(home, [task(1)], { size: "small", title: "Small one" });
  assert.match(
    must(approvalOf(home, "Small one")[1], "approvalOf(home, 'Small one')[1]"),
    /, by: size$/u
  );
  assert.equal(typeof readState(home).taskGrant, "string");
});

// The order is size, then session kind, then the grant.
test("in a bot session a typed /ad:task changes nothing: the plan is approved by: unattended", () => {
  const home = tmp();
  typed(home, "task", "one job");
  newPlan(home, [task(1), task(2)], {
    title: "Bot job",
    extra: { AGENTICDADDY_KIND: "bot" },
  });
  assert.match(
    must(approvalOf(home, "Bot job")[1], "approvalOf(home, 'Bot job')[1]"),
    /, by: unattended$/u
  );
});

// Catches: a rejected plan body using the grant up, so the corrected body comes back a draft.
test("a plan new that is refused leaves the grant for the corrected body", () => {
  const home = tmp();
  typed(home, "task", "one job");
  assert.equal(
    newPlan(home, [task(1, { check: "" }), task(2)], { title: "Fixed" }).status,
    1
  );
  newPlan(home, [task(1), task(2)], { title: "Fixed" });
  assert.match(
    must(approvalOf(home, "Fixed")[1], "approvalOf(home, 'Fixed')[1]"),
    BY_TASK
  );
});

// --- phase 7: a large plan waits for a person, also when nobody is there (plugin spec 6.9) ---

const asBot = { extra: { AGENTICDADDY_KIND: "bot" } };

const BOT_LARGE = { ...asBot, size: "large", title: "Big job" };

// Catches: a new subsystem built overnight on a plan that approved itself.
test("a large plan in a bot or headless session is a draft, and the output says to stop and how a person goes on", () => {
  for (const kind of ["bot", "headless"]) {
    const home = tmp();
    const r = newPlan(home, [task(1), task(2)], {
      ...BOT_LARGE,
      extra: { AGENTICDADDY_KIND: kind },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(approvalOf(home, "Big job"), DRAFT, kind);
    assert.match(
      r.stdout,
      /Status: draft\. A large plan waits for a person, and nobody is here\. Stop now\./u
    );
    assert.match(r.stdout, /ad\.ts note "stopped: /u);
    assert.match(r.stdout, /the person types \/ad:implement/u);
    for (const command of ["red", "done"]) {
      assert.equal(
        ad([command, "T1"], { home, cwd: repo, ...asBot }).status,
        1,
        command
      );
    }
  }
});

test("a small or a standard plan with nobody there is approved as before", () => {
  for (const [size, by] of [
    ["small", "size"],
    ["standard", "unattended"],
  ] as const) {
    const home = tmp();
    newPlan(home, [task(1)], { ...asBot, size, title: "Job" });
    assert.match(
      must(approvalOf(home, "Job")[1], "approvalOf(home, 'Job')[1]"),
      new RegExp(`, by: ${by}$`, "u")
    );
  }
});

// Catches: a plan that waits for a person who never hears of it.
test("the person's next session in that worktree prints the draft, and a typed /ad:implement approves it", () => {
  const home = tmp();
  newPlan(home, [task(1), task(2)], {
    extra: { AGENTICDADDY_KIND: "bot", CLAUDE_CODE_SESSION_ID: "night-run" },
    size: "large",
    title: "Big job",
  });
  const file = only(home);
  const start = dispatch(
    "SessionStart",
    { ...fixture("SessionStart/startup.json"), session_id: SESSION, cwd: repo },
    home
  );
  assert.ok(
    start.stdout.includes(
      `Plan: ${file} (status: draft, 0/2 tasks done, next: T1 task 1)`
    ),
    start.stdout
  );
  typed(home, "implement");
  assert.match(
    must(approvalOf(home, "Big job")[1], "approvalOf(home, 'Big job')[1]"),
    /, by: typed$/u
  );
});

// Catches: the next night's small job throwing away the plan that waits for a person.
test("an approved plan written with nobody there leaves a waiting draft alone, and a new draft retires it", () => {
  const home = tmp();
  newPlan(home, [task(1)], BOT_LARGE);
  newPlan(home, [task(1)], { ...asBot, size: "small", title: "Small job" });
  newPlan(home, [task(1)], { ...asBot, title: "Standard job" });
  assert.deepEqual(approvalOf(home, "Big job"), DRAFT);
  newPlan(home, [task(1)], { ...BOT_LARGE, title: "Bigger job" });
  assert.equal(approvalOf(home, "Big job")[0], "status: abandoned");
  assert.deepEqual(approvalOf(home, "Bigger job"), DRAFT);
});

// The person is there and sees which plan goes: as before.
test("with a person there a small plan still retires the older draft", () => {
  const home = tmp();
  newPlan(home, [task(1)], { title: "Old idea" });
  newPlan(home, [task(1)], { size: "small", title: "Small one" });
  assert.equal(approvalOf(home, "Old idea")[0], "status: abandoned");
});

test("plan status on a draft with nobody there says who approves it", () => {
  const home = tmp();
  newPlan(home, [task(1)], BOT_LARGE);
  assert.match(
    status(home, asBot).stdout,
    /nobody is here to approve it\. ad\.ts done will refuse it\. A person approves it by typing \/ad:implement in this worktree\.\n$/u
  );
});

// Catches: another agent, or a cron job, approving the large plan by sending the command a person types.
test("/ad:implement in a bot or headless session does not approve a large draft, and does approve a standard one", () => {
  for (const kind of ["bot", "headless"]) {
    const home = tmp();
    newPlan(home, [task(1)], { size: "large", title: "Big job" });
    writeState(home, { ...readState(home), kind });
    typed(home, "implement");
    assert.deepEqual(approvalOf(home, "Big job"), DRAFT, kind);
  }
  const home = tmp();
  newPlan(home, [task(1)], { title: "Standard job" });
  writeState(home, { ...readState(home), kind: "headless" });
  typed(home, "implement");
  assert.match(
    must(
      approvalOf(home, "Standard job")[1],
      "approvalOf(home, 'Standard job')[1]"
    ),
    /, by: typed$/u
  );
});
