import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
// Tests for the handoff per branch (phase 7): the key made from a branch name, and the way from a
// typed /ad:save to the next session's start, with the real hooks and the real CLI.
import test from "node:test";

import { handoffKey } from "../memory/handoff.ts";
import { memory, BACKENDS } from "../memory/index.ts";
import {
  ad,
  body,
  task,
  dispatch,
  fixture,
  git,
  gitRepo,
  tmp,
  write,
  must,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";

const on = (branch: string) => {
  const repo = gitRepo();
  git(repo, "switch", "-q", "-c", branch);
  return repo;
};
const keyOn = (branch: string) => handoffKey(on(branch));

test("a branch name that is a memory key is the key, and the folders stay", () => {
  assert.equal(handoffKey(gitRepo()), "ad/handoff/main");
  assert.equal(keyOn("feat/export/v2.1_x"), "ad/handoff/feat/export/v2.1_x");
});

// Git allows many characters a memory key does not. Catches: /ad:save failing on such a branch, or two of them sharing one handoff.
test("any other branch name gives a key both backends take, with no two alike", async () => {
  const names = [
    "fix/bug#12",
    "fix/bug@12",
    "fix/bug-12",
    "fix/bug+12",
    "größe",
    "x".repeat(220),
    `feat/${"y".repeat(205)}`,
  ];
  const keys = names.map(keyOn);
  assert.equal(new Set(keys).size, names.length);
  assert.match(
    must(keys[0], "a key"),
    /^ad\/handoff\/fix\/bug-12-[0-9a-f]{8}$/u
  );
  for (const name of BACKENDS) {
    // oxlint-disable-next-line no-await-in-loop -- one backend and one key after another, as before
    const m = await memory({
      cwd: gitRepo(),
      env: { HOME: tmp(), AGENTICDADDY_MEMORY: name },
    });
    for (const key of keys) {
      // oxlint-disable-next-line no-await-in-loop -- one backend and one key after another, as before
      await m.save({ scope: "project", key, text: key });
      // oxlint-disable-next-line no-await-in-loop -- one backend and one key after another, as before
      assert.equal(await m.load({ scope: "project", key }), key);
    }
  }
});

// A commit's id would be a new key after each commit. Catches: a handoff nobody finds again.
test("on a detached HEAD the key is the worktree's own, and stays the same from commit to commit", () => {
  const repo = gitRepo();
  git(repo, "switch", "-q", "--detach");
  const before = handoffKey(repo);
  assert.match(before, /^ad\/handoff\/HEAD\/ad-repo-\w+-[0-9a-f]{8}$/u);
  git(repo, "commit", "-q", "--allow-empty", "-m", "next");
  assert.equal(handoffKey(repo), before);
  const linked = path.join(tmp(), "linked");
  git(repo, "worktree", "add", "-q", "--detach", linked);
  assert.notEqual(handoffKey(linked), before);
});

test("outside a git repo there is one handoff", () => {
  assert.equal(handoffKey(tmp()), "ad/handoff");
});

// --- from /ad:save to the next start ---

const FILES = { AGENTICDADDY_MEMORY: "files" };
const save = (home: string, cwd: string, text: string, extra: Vars = FILES) => {
  const session = `saving-${text.replaceAll(/\W/gu, "").slice(0, 40)}`;
  dispatch(
    "UserPromptExpansion",
    {
      ...fixture("verb/user-prompt-expansion.json"),
      session_id: session,
      cwd,
      command_name: "ad:save",
      command_args: "",
      prompt: "/ad:save",
    },
    home
  );
  const r = ad(["note", "--save"], {
    home,
    cwd,
    input: text,
    extra: { ...extra, CLAUDE_CODE_SESSION_ID: session },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const start = (home: string, cwd: string, extra: Vars = FILES) =>
  dispatch(
    "SessionStart",
    { ...fixture("SessionStart/startup.json"), session_id: "next", cwd },
    home,
    extra
  ).stdout;

// Proven on main: worktree B's save replaced A's, and A's next session read B's next steps.
test("two worktrees that share a store each keep and read their own handoff, and see the other's name", () => {
  const stores: readonly Vars[] = [FILES, {}];
  for (const extra of stores) {
    const home = tmp();
    const a = gitRepo();
    if (!extra.AGENTICDADDY_MEMORY) {
      // the main checkout's store, for both
      mkdirSync(path.join(a, ".serena"));
    }
    const b = path.join(tmp(), "b");
    git(a, "worktree", "add", "-q", "-b", "feat/b", b);
    assert.match(
      save(home, a, "Next: WORK-OF-A", extra),
      /^Saved\. ad\/handoff\/main \(/u
    );
    assert.match(
      save(home, b, "Next: WORK-OF-B", extra),
      /^Saved\. ad\/handoff\/feat\/b \(/u
    );
    const [inA, inB] = [start(home, a, extra), start(home, b, extra)];
    assert.ok(inA.includes("WORK-OF-A") && !inA.includes("WORK-OF-B"), inA);
    assert.ok(inB.includes("WORK-OF-B") && !inB.includes("WORK-OF-A"), inB);
    const today = new Date().toISOString().slice(0, 10);
    assert.ok(
      inA.includes(
        `\nHandoffs of other branches (\`ad.ts memory load <name>\` prints one): ad/handoff/feat/b (${today})`
      ),
      inA
    );
    assert.ok(
      ad(["load"], { home, cwd: b, extra }).stdout.includes(
        `ad/handoff/main (${today})`
      )
    );
  }
});

// Catches: a new branch that starts with the next steps of the one before, as if they were its own.
test("a branch with no handoff prints none and names the others, and ad.ts memory load prints one", () => {
  const home = tmp();
  const repo = gitRepo();
  save(home, repo, "Next: WORK-ON-MAIN");
  git(repo, "switch", "-q", "-c", "feat/new");
  const out = start(home, repo);
  assert.equal(/WORK-ON-MAIN|Handoff from the last/u.test(out), false);
  assert.ok(out.includes("ad/handoff/main ("));
  assert.ok(
    ad(["memory", "load", "ad/handoff/main"], {
      home,
      cwd: repo,
      extra: FILES,
    }).stdout.includes("WORK-ON-MAIN")
  );
});

// Catches: the handoffs of a year of branches pushing the notes out of the names.
test("at most five other handoffs are named, the newest first, and they are not among the memory names", () => {
  const home = tmp();
  const repo = gitRepo();
  const dir = path.join(
    home,
    ".claude",
    "agenticdaddy",
    "memory",
    "projects",
    must(repo.split("/").at(-1), "the repo's name"),
    "ad"
  );
  for (let i = 0; i < 40; i += 1) {
    write(
      path.join(dir, "handoff", "feat", `${String(i).padStart(2, "0")}.md`),
      "x"
    );
  }
  write(path.join(dir, "notes", "vpn.md"), "x");
  save(home, repo, "Next: mine");
  const out = start(home, repo);
  const line = must(
    out.split("\n").find((l) => l.startsWith("Handoffs of other branches")),
    "the line of other branches"
  );
  assert.equal(
    must(line.match(/ad\/handoff\/feat\/\d\d \(/gu), "their names").length,
    5
  );
  assert.match(line, /, and 35 more$/u);
  assert.match(out, /matches the task\): ad\/notes\/vpn$/mu);
});

// Everything a start can hold, all at once. Catches: the names of other branches' handoffs pushing
// the last record out of the 6,000 characters.
test("with a full handoff, seven other branches, thirty notes and an open plan, the start still holds the last record", () => {
  const home = tmp();
  const repo = gitRepo();
  const dir = path.join(
    home,
    ".claude",
    "agenticdaddy",
    "memory",
    "projects",
    must(repo.split("/").at(-1), "the repo's name"),
    "ad"
  );
  for (let i = 0; i < 7; i += 1) {
    write(
      path.join(
        dir,
        "handoff",
        "fontezbrooks",
        `some-longer-branch-name-${i}.md`
      ),
      "x"
    );
  }
  for (let i = 0; i < 30; i += 1) {
    write(path.join(dir, "notes", `a-note-with-a-longer-name-${i}.md`), "x");
  }
  assert.equal(
    ad(["plan", "new", "--size", "small"], {
      home,
      cwd: repo,
      input: body([task(1)]),
    }).status,
    0
  );
  save(home, repo, `Next: ${"h".repeat(990)}`);
  dispatch(
    ["Stop", "save"],
    {
      ...fixture("Stop/stop.json"),
      session_id: "last",
      cwd: repo,
      last_assistant_message: "THE-LAST-MESSAGE",
    },
    home,
    FILES
  );
  const out = start(home, repo);
  assert.ok(out.length <= 6000);
  assert.ok(
    out.includes("THE-LAST-MESSAGE"),
    out.slice(out.indexOf("<last-session"))
  );
  // Both lists together keep to the room the memory names had before.
  const lists = must(
    out.match(
      /prints one\): (?<record>.*)\n.*matches the task\): (?<task>.*)/u
    ),
    "the two lists"
  );
  assert.ok(
    must(lists[1], "the first list").length +
      must(lists[2], "the second list").length <=
      600,
    `${must(lists[1], "the first list").length} + ${must(lists[2], "the second list").length}`
  );
});

// Every verb adds a line to the start. Catches: the names of the memories cut in a start that has room for them, and
// names that stay whole while the last record is cut before its last message.
test("in a full start the memory names give way to the last record, and only then", () => {
  const home = tmp();
  const repo = gitRepo();
  const notes = path.join(
    home,
    ".claude",
    "agenticdaddy",
    "memory",
    "projects",
    must(repo.split("/").at(-1), "the repo's name"),
    "ad",
    "notes"
  );
  for (let i = 0; i < 30; i += 1) {
    write(path.join(notes, `a-note-with-a-longer-name-${i}.md`), "x");
  }
  const names = () =>
    must(
      start(home, repo).match(/matches the task\): (?<task>.*)/u)?.[1],
      "the list of memory names"
    ).length;
  save(home, repo, "Next: one line");
  assert.equal(names(), 600, "no record and a short handoff");
  save(home, repo, `Next: ${"h".repeat(990)}`);
  dispatch(
    ["Stop", "save"],
    {
      ...fixture("Stop/stop.json"),
      session_id: "last",
      cwd: repo,
      last_assistant_message: "m".repeat(900),
    },
    home,
    FILES
  );
  const full = start(home, repo);
  assert.ok(full.length <= 6000);
  assert.ok(
    must(
      full.match(/<last-session-record[\s\S]*<\/last-session-record>/u),
      "the record"
    )[0].length >= 555,
    "the record is cut"
  );
  assert.ok(names() > 200, "more names are gone than the record needs");
});
