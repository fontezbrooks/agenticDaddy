// The notice that a proposal waits (RSI design 3.2 step 6, 3.4): the tell rule says it once, to the
// person and not to the model, with the lines that show, keep and reject it.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { proposalsDir, writeProposal } from "../bin/commands/proposal-file.ts";
import type { Proposal, Status } from "../bin/commands/proposal-file.ts";
import { saveLearned } from "../hooks/lib/learned.ts";
import { dispatch, tmp, writeState, SESSION } from "./helpers.ts";
import type { Run, Vars } from "./helpers.ts";

const OTHER_SESSION = "test-session-2";

const staged = (
  home: string,
  id: string,
  status: Status,
  o: Partial<Proposal> = {}
): void => {
  writeProposal(
    {
      id,
      unit: "skill",
      target: "learned-cache-keys",
      status,
      tries: 1,
      created: new Date().toISOString(),
      worktree: home,
      gate: status === "passed" ? "pass 0123456789abcdef" : "none",
      approved: "",
      kept: "",
      reverted: "",
      version: 0,
      before: null,
      after: "AFTERWORD the text of the skill",
      evidence: ['{"at":"2026-12-20T10:00:00.000Z","session":"s1"}'],
      ...o,
    },
    { HOME: home }
  );
};

const lines = (id: string, unit = "skill", target = "learned-cache-keys") => [
  `Proposal ${id} waits: ${unit} ${target}.`,
  `  See it: /ad:proposal show ${id}   Keep it: /ad:proposal keep ${id}   Reject it: /ad:proposal reject ${id}`,
];

const HEAD = "agenticDaddy: a proposal waits for you.";

const prompt = (home: string, session = SESSION, extra: Vars = {}) =>
  dispatch(
    "UserPromptSubmit",
    {
      session_id: session,
      cwd: home,
      hook_event_name: "UserPromptSubmit",
      prompt: "Go on.",
    },
    home,
    { AGENTICDADDY_DISABLED: "onboard", ...extra }
  );

const stop = (home: string) =>
  dispatch(
    ["Stop", "verify", "tell"],
    {
      session_id: SESSION,
      cwd: home,
      hook_event_name: "Stop",
      stop_hook_active: false,
    },
    home
  );

const message = (r: Run): string | null => {
  assert.deepEqual([r.status, r.stderr], [0, ""]);
  if (r.stdout === "") {
    return null;
  }
  const out: Record<string, unknown> = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(out), ["systemMessage"]);
  return String(out.systemMessage);
};

const attended = (home: string, session = SESSION) =>
  writeState(home, { kind: "attended" }, session);

// Catches: tell not reading the proposals, or telling the same one every turn.
test("a proposal that passed the gate is told once, at the next prompt, with its three lines", () => {
  const home = tmp();
  attended(home);
  staged(home, "2026-12-23-skill-1", "passed");
  const told = message(prompt(home));
  assert.equal(told, [HEAD, ...lines("2026-12-23-skill-1")].join("\n"));
  // the text of the proposal is data: none of it is told
  assert.doesNotMatch(String(told), /AFTERWORD/u);
  assert.equal(message(prompt(home)), null);
  assert.equal(message(stop(home)), null);
});

// Catches: a notice told in each session, not once.
test("a proposal told in one session is not told again in another", () => {
  const home = tmp();
  attended(home);
  attended(home, OTHER_SESSION);
  staged(home, "2026-12-23-facts-1", "passed", {
    unit: "facts",
    target: "ad/facts/checks",
  });
  assert.equal(
    message(prompt(home)),
    [HEAD, ...lines("2026-12-23-facts-1", "facts", "ad/facts/checks")].join(
      "\n"
    )
  );
  assert.equal(message(prompt(home, OTHER_SESSION)), null);
});

// Catches: a kept, rejected or closed proposal told as if it waited.
test("only a proposal that waits for the person is told", () => {
  const home = tmp();
  attended(home);
  const closed: Status[] = [
    "proposed",
    "failed",
    "approved",
    "kept",
    "rejected",
    "reverting",
    "reverted",
    "lapsed",
  ];
  for (const [n, status] of closed.entries()) {
    staged(home, `2026-12-23-skill-${n + 1}`, status);
  }
  // a passed one older than 14 days has lapsed: it waits no more
  staged(home, "2026-11-01-skill-1", "passed", {
    created: "2026-11-01T10:00:00.000Z",
  });
  assert.equal(message(prompt(home)), null);
});

// Catches: a marker that tells a second proposal as told, or a new one that is never told.
test("a proposal that comes later is told on its own, and two at once in one message", () => {
  const home = tmp();
  attended(home);
  staged(home, "2026-12-23-skill-1", "passed");
  message(prompt(home));
  staged(home, "2026-12-23-skill-2", "passed", { target: "learned-two" });
  staged(home, "2026-12-23-facts-1", "passed", {
    unit: "facts",
    target: "ad/facts/checks",
  });
  assert.equal(
    message(stop(home)),
    [
      HEAD,
      ...lines("2026-12-23-facts-1", "facts", "ad/facts/checks"),
      ...lines("2026-12-23-skill-2", "skill", "learned-two"),
    ].join("\n")
  );
});

// Catches: a notice used up where nobody reads it.
test("a bot or headless session, or a prompt a model wrote, tells nothing and leaves it for a person", () => {
  const home = tmp();
  staged(home, "2026-12-23-skill-1", "passed");
  for (const kind of ["bot", "headless"]) {
    writeState(home, { kind });
    assert.equal(message(prompt(home)), null, kind);
  }
  attended(home);
  assert.equal(
    message(prompt(home, SESSION, { AGENTICDADDY_DISABLED: "onboard,tell" })),
    null
  );
  assert.equal(
    message(prompt(home)),
    [HEAD, ...lines("2026-12-23-skill-1")].join("\n")
  );
});

// Catches: a skill notice and a proposal notice that push each other out.
test("a new skill and a waiting proposal are told in one message", () => {
  const home = tmp();
  attended(home);
  saveLearned(
    {
      title: "Dates in UTC",
      context: "Date tests.",
      name: "date-in-utc",
      description: "Use when a date test fails only near midnight.",
      scope: "global",
      problem: "p",
      solution: "s",
      example: "",
      when_to_use: "w",
      updates: "",
    },
    { session: SESSION, project: "proj", env: { HOME: home } }
  );
  staged(home, "2026-12-23-skill-1", "passed");
  const told = String(message(prompt(home)));
  assert.match(
    told,
    /^agenticDaddy learned from this session\.\nNew skill learned-date-in-utc/u
  );
  assert.ok(
    told.endsWith([HEAD, ...lines("2026-12-23-skill-1")].join("\n")),
    told
  );
});

// Catches: a broken file or folder that stops the rule, or holds up the prompt.
test("a broken proposal file, a stray file and a missing folder tell nothing and break nothing", () => {
  const home = tmp();
  attended(home);
  assert.equal(message(prompt(home)), null);
  const dir = proposalsDir({ HOME: home });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "2026-12-23-skill-1.md"), "not a proposal");
  writeFileSync(path.join(dir, "notes.md"), "---\nid: x\n---\n");
  staged(home, "2026-12-23-skill-2", "passed");
  assert.equal(
    message(prompt(home)),
    [HEAD, ...lines("2026-12-23-skill-2")].join("\n")
  );
});

// Catches: a marker that can't be made, told anyway and so told every turn.
test("when the marker can't be made, the proposal is not told, and the prompt goes on", () => {
  const home = tmp();
  attended(home);
  staged(home, "2026-12-23-skill-1", "passed");
  writeFileSync(path.join(proposalsDir({ HOME: home }), ".told"), "in the way");
  assert.equal(message(prompt(home)), null);
});
