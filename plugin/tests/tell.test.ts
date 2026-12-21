import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
// Tests for the tell rule (UserPromptSubmit, Stop), through the dispatcher: a person hears which
// skills learning made, once, with the line that switches each one off.
import test from "node:test";

import { noticesDir } from "../hooks/lib/learn-state.ts";
import { saveLearned, switchSkill } from "../hooks/lib/learned.ts";
import {
  tmp,
  write,
  dispatch,
  writeState,
  gitRepo,
  must,
  SESSION,
} from "./helpers.ts";
import type { Run, Vars } from "./helpers.ts";

const FIELDS = {
  title: "Dates in UTC",
  context: "Date tests.",
  name: "date-in-utc",
  description:
    "Use when a date test fails only near midnight. Build the date in UTC.",
  scope: "global",
  problem: "p",
  solution: "s",
  example: "",
  when_to_use: "w",
  updates: "",
};
const OTHER = {
  name: "slow-builds",
  description: "Use when a build is slow on cold caches. Warm them first.",
};
type Fields = Readonly<Record<string, unknown>>;

const learn = (
  home: string,
  fields: Fields = {},
  options: NonNullable<Parameters<typeof saveLearned>[1]> = {}
) =>
  saveLearned(
    { ...FIELDS, ...fields },
    { session: SESSION, project: "proj", env: { HOME: home }, ...options }
  );
// onboard is off: its text at a first prompt in a repository with no map is not what this file tests (tests/onboard.test.ts).
const onboardOff = (extra: Vars): Vars => ({
  ...extra,
  AGENTICDADDY_DISABLED: [extra.AGENTICDADDY_DISABLED, "onboard"]
    .filter(Boolean)
    .join(","),
});

const prompt = (home: string, more: Fields = {}, extra: Vars = {}) =>
  dispatch(
    "UserPromptSubmit",
    {
      session_id: SESSION,
      cwd: home,
      hook_event_name: "UserPromptSubmit",
      prompt: "Go on.",
      ...more,
    },
    home,
    onboardOff(extra)
  );
const stop = (home: string, more: Fields = {}) =>
  dispatch(
    ["Stop", "verify", "tell"],
    {
      session_id: SESSION,
      cwd: home,
      hook_event_name: "Stop",
      stop_hook_active: false,
      ...more,
    },
    home
  );
const message = (r: Run) => {
  assert.deepEqual([r.status, r.stderr], [0, ""]);
  return r.stdout === "" ? null : JSON.parse(r.stdout);
};
const waiting = (home: string) =>
  existsSync(noticesDir({ HOME: home }))
    ? readdirSync(noticesDir({ HOME: home }))
    : [];
const attended = (home: string, session = SESSION, more: Fields = {}) =>
  writeState(home, { kind: "attended", ...more }, session);

// Catches: a skill that steers later sessions and the person never heard of it.
test("the next prompt in the session tells the person the name, what it does and the line that switches it off, once", () => {
  const home = tmp();
  attended(home);
  learn(home);
  const told = message(prompt(home));
  // what a person sees. Nothing goes to the model.
  assert.deepEqual(Object.keys(told), ["systemMessage"]);
  assert.equal(
    told.systemMessage,
    [
      "agenticDaddy learned from this session.",
      "New skill learned-date-in-utc: Use when a date test fails only near midnight. Build the date in UTC.",
      "  To switch it off: /ad:learn disable learned-date-in-utc",
    ].join("\n")
  );
  assert.deepEqual(waiting(home), []);
  assert.equal(message(prompt(home)), null);
  assert.equal(message(stop(home)), null);
});

test("the end of a turn tells it too, when the run finished while the turn went on", () => {
  const home = tmp();
  attended(home);
  learn(home);
  assert.match(
    message(stop(home)).systemMessage,
    /^New skill learned-date-in-utc: /mu
  );
  assert.equal(message(prompt(home)), null);
});

// Catches: the notice printed in place of verify's block, or lost because of it.
test("when verify stops the turn, that is printed, and the notice waits", () => {
  const home = tmp();
  attended(home, SESSION, { changed: ["/x/a.ts"], unverified: true });
  learn(home);
  assert.equal(message(stop(home)).decision, "block");
  assert.equal(waiting(home).length, 1);
  assert.match(
    message(stop(home, { stop_hook_active: true })).systemMessage,
    /New skill/u
  );
});

test("two skills are told in one message, and a changed one is called changed", () => {
  const home = tmp();
  attended(home);
  learn(home);
  prompt(home);
  learn(home, { solution: "Better." });
  learn(home, OTHER);
  const { systemMessage } = message(prompt(home));
  assert.match(systemMessage, /^Changed skill learned-date-in-utc: /mu);
  assert.match(systemMessage, /^New skill learned-slow-builds: /mu);
  assert.equal(systemMessage.match(/To switch it off: /gu).length, 2);
});

// The open review comment on this pull request. Catches: a line that switches off the person's own skill of that name.
test("a skill in the repo gets the line for the repo", () => {
  const home = tmp();
  attended(home);
  const repo = gitRepo();
  learn(
    home,
    {},
    { projectDir: path.join(repo, ".claude", "skills"), toProject: true }
  );
  assert.match(
    message(prompt(home, { cwd: path.join(repo, "src") })).systemMessage,
    /To switch it off: \/ad:learn disable learned-date-in-utc --project$/mu
  );
});

// `--project` means the repo of the session it is typed in. Catches: a line that switches off another repo's skill of that name.
test("a skill in a repo is told only in a session in that repo", () => {
  const home = tmp();
  attended(home);
  const [repo, other] = [gitRepo(), gitRepo()];
  learn(
    home,
    {},
    {
      projectDir: path.join(repo, ".claude", "skills"),
      toProject: true,
      session: "ended-session",
    }
  );
  assert.equal(message(prompt(home, { cwd: other })), null);
  assert.equal(message(prompt(home)), null);
  assert.equal(waiting(home).length, 1);
  assert.match(
    message(prompt(home, { cwd: repo })).systemMessage,
    /--project$/mu
  );
});

// --- which session tells ---

test("a skill from another attended session that is still open is left for that session", () => {
  const home = tmp();
  attended(home);
  attended(home, "other-session");
  learn(home, {}, { session: "other-session" });
  assert.equal(message(prompt(home)), null);
  assert.equal(waiting(home).length, 1);
  assert.match(
    message(prompt(home, { session_id: "other-session" })).systemMessage,
    /learned from this session/u
  );
});

// Catches: a skill made as a session ended, or where nobody reads, that no person ever hears of.
test("one from a session that ended, from a bot or a headless one, or from one left open for a day is told at the next prompt anywhere", () => {
  const day = 25 * 3600 * 1000;
  const cases: readonly (readonly [string, Fields | null, number?])[] = [
    ["ended", { kind: "attended", ended: true }],
    ["bot", { kind: "bot" }],
    ["headless", { kind: "headless" }],
    ["no state", null],
    ["left open", { kind: "attended" }, day],
  ];
  for (const [what, state, age] of cases) {
    const home = tmp();
    attended(home);
    if (state) {
      writeState(home, state, "other-session");
    }
    learn(home, {}, { session: "other-session" });
    if (age) {
      const file = path.join(
        noticesDir({ HOME: home }),
        must(waiting(home)[0], "a notice")
      );
      writeFileSync(
        file,
        JSON.stringify({
          ...JSON.parse(readFileSync(file, "utf-8")),
          at: new Date(Date.now() - age).toISOString(),
        })
      );
    }
    assert.match(
      message(prompt(home)).systemMessage,
      /^agenticDaddy learned from an earlier session\.\nNew skill learned-date-in-utc: /u,
      what
    );
    assert.deepEqual(waiting(home), [], what);
  }
});

// The end of a turn in another session is no proof that a person is there.
test("a notice from another session is told at a prompt, not at the end of a turn", () => {
  const home = tmp();
  attended(home);
  learn(home, {}, { session: "ended-session" });
  assert.equal(message(stop(home)), null);
  assert.equal(waiting(home).length, 1);
});

// Catches: a notice used up in a session nobody reads. Orca starts hundreds of these a month, and they look attended.
test("a bot session, a headless one and an Orca automation tell nothing and leave the notice", () => {
  const home = tmp();
  learn(home, {}, { session: "ended-session" });
  for (const kind of ["bot", "headless"]) {
    writeState(home, { kind });
    assert.equal(message(prompt(home)), null, kind);
    assert.equal(message(stop(home)), null, kind);
  }
  attended(home);
  for (const text of [
    "[Orca: your other chats.]\n\nYou are running as an unattended Orca automation for somebody. Nobody is watching this run.",
    "Below is a conversation log between a person and an assistant. Summarize it.",
    "──── From: WORKER-1 (worker_done) ────\nDone.",
    "[Orca: Item 22 is In progress but nothing is running for it.]\n──── From: WORKER-1 (worker_done) ────\nDone.",
  ]) {
    assert.equal(
      message(prompt(home, { prompt: text }))?.systemMessage,
      undefined,
      text.slice(0, 40)
    );
  }
  assert.equal(waiting(home).length, 1);
  assert.match(message(prompt(home)).systemMessage, /New skill/u);
});

// Catches: what an automation learned, told to nobody at the end of its own turn.
test("a skill an Orca automation made is not told there, and is told at the next prompt a person types elsewhere", () => {
  const home = tmp();
  attended(home, "automation");
  attended(home);
  prompt(home, {
    session_id: "automation",
    prompt: "You are running as an unattended Orca automation.",
  });
  learn(home, {}, { session: "automation" });
  assert.equal(message(stop(home, { session_id: "automation" })), null);
  assert.match(message(prompt(home)).systemMessage, /from an earlier session/u);
});

// --- notices that can't be told ---

test("a skill that was switched off or removed since is not told, and its notice goes", () => {
  const home = tmp();
  attended(home);
  learn(home);
  switchSkill("learned-date-in-utc", { on: false, env: { HOME: home } });
  assert.equal(message(prompt(home)), null);
  assert.deepEqual(waiting(home), []);
});

test("a notice that can't be read is removed and the rest are told, and a missing folder is no error", () => {
  const home = tmp();
  attended(home);
  assert.equal(message(prompt(home)), null);
  learn(home);
  write(path.join(noticesDir({ HOME: home }), "broken.json"), "{");
  write(path.join(noticesDir({ HOME: home }), "odd.json"), "[]");
  assert.match(message(prompt(home)).systemMessage, /learned-date-in-utc/u);
  assert.deepEqual(waiting(home), []);
});

// The message has room for 10,000 characters (hooks reference). What does not fit waits for the next prompt.
test("at most five skills are told at once, and the rest at the next prompt", () => {
  const home = tmp();
  attended(home);
  const words = [
    "alpha bravo charlie",
    "delta echo foxtrot",
    "golf hotel india",
    "juliet kilo lima",
    "mike november oscar",
    "papa quebec romeo",
    "sierra tango uniform",
  ];
  for (const [i, text] of words.entries()) {
    learn(home, { name: `skill-${i}`, description: `Use when ${text}.` });
  }
  assert.equal(
    message(prompt(home)).systemMessage.match(/^New skill/gmu).length,
    5
  );
  assert.equal(
    message(prompt(home)).systemMessage.match(/^New skill/gmu).length,
    2
  );
});

test("AGENTICDADDY_DISABLED=tell tells nothing and keeps the notice", () => {
  const home = tmp();
  attended(home);
  learn(home);
  assert.equal(
    message(prompt(home, {}, { AGENTICDADDY_DISABLED: "tell" })),
    null
  );
  assert.equal(waiting(home).length, 1);
});
