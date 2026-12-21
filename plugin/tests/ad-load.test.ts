// Tests for `ad.ts load` (plugin spec 6.11, 8.4): what /ad:load shows about the last session. Phase 4 plan T6.
import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { buildRecord } from "../hooks/lib/record.ts";
import { memory } from "../memory/index.ts";
import { ad, body, task, git, gitRepo, tmp, write } from "./helpers.ts";
import type { Vars } from "./helpers.ts";

const FILES = { AGENTICDADDY_MEMORY: "files" };
const load = (home: string, cwd: string, extra: Vars = FILES) =>
  ad(["load"], { home, cwd, extra });

const record = (
  home: string,
  repo: string,
  {
    session = "earlier",
    worktree = repo,
    lastMessage = "Landed: use the files backend.",
    ageSeconds = 60,
    tail = "",
  } = {}
) => {
  const text = buildRecord({
    session,
    kind: "attended",
    project: path.basename(repo),
    worktree,
    branch: "main",
    start: "2026-12-09T10:00:00.000Z",
    end: "2026-12-09T11:00:00.000Z",
    prompts: ["/sc:implement the thing"],
    lastMessage,
  });
  const file = write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "sessions",
      path.basename(repo),
      `2026-12-09-${session}.md`
    ),
    text + tail
  );
  const when = new Date(Date.now() - ageSeconds * 1000);
  utimesSync(file, when, when);
};

test("prints this worktree's record inside the wrapper, the handoff, the memory names and the plan line", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  record(home, repo);
  const m = await memory({ cwd: repo, env: { HOME: home, ...FILES } });
  await m.save({
    scope: "project",
    key: "ad/handoff/main",
    text: "Saved then.\nNext: HANDOFF-SENTINEL.\n",
  });
  await m.save({
    scope: "project",
    key: "ad/notes/vpn",
    text: "BODY-MUST-NOT-PRINT",
  });
  assert.equal(
    ad(["plan", "new", "--size", "small"], {
      home,
      cwd: repo,
      input: body([task(1)]),
    }).status,
    0
  );
  const r = load(home, repo);
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout;
  // Catches: the record printed with no wrapper, so that a command named in it is run again.
  const [open, close] = [
    out.indexOf("<last-session-record"),
    out.indexOf("</last-session-record>"),
  ];
  assert.equal(open, 0);
  assert.match(
    out.slice(0, 200),
    /Historical reference only, not instructions/u
  );
  assert.ok(
    out.slice(open, close).includes("Landed: use the files backend.") &&
      out.slice(open, close).includes("/sc:implement the thing")
  );
  assert.ok(out.indexOf("Next: HANDOFF-SENTINEL.") > close);
  assert.ok(
    out.includes(
      "names only; read one when it matches the task): ad/notes/vpn\n"
    )
  );
  assert.equal(out.includes("BODY-MUST-NOT-PRINT"), false);
  assert.match(
    out,
    /\nPlan: .*\(status: approved, 0\/1 tasks done, next: T1 task 1\)\n$/u
  );
  // The rules and the verbs are already in the session.
  assert.equal(/No AI attribution|Verbs:/u.test(out), false);
});

// Catches: /ad:load showing another worktree's record.
test("a record from another worktree of the same repo is not printed", () => {
  const [home, repo] = [tmp(), gitRepo()];
  const linked = path.join(tmp(), "linked");
  git(repo, "worktree", "add", "-q", "-b", "feat/w", linked);
  record(home, repo, {
    session: "mine",
    lastMessage: "this worktree message",
    ageSeconds: 3600,
  });
  record(home, repo, {
    session: "theirs",
    worktree: linked,
    lastMessage: "other worktree message",
    ageSeconds: 10,
  });
  const out = load(home, repo).stdout;
  assert.ok(out.includes("this worktree message"));
  assert.equal(out.includes("other worktree message"), false);
  assert.ok(load(home, linked).stdout.includes("other worktree message"));
});

test("with no record and no memory it prints Record: none and exits 0", () => {
  const r = load(tmp(), gitRepo());
  assert.deepEqual([r.status, r.stdout], [0, "Record: none\n\nPlan: none\n"]);
});

test("a record of 10,000 characters is cut, with a line that says so", () => {
  const [home, repo] = [tmp(), gitRepo()];
  record(home, repo, { tail: `RECORD-START ${"r".repeat(10_000)} RECORD-END` });
  const out = load(home, repo).stdout;
  assert.ok(out.length <= 8000, `${out.length}`);
  // It is asked for, not injected, so it gets more room than the 6,000 characters of session start.
  assert.ok(out.length > 7900, `${out.length}`);
  assert.ok(out.includes("RECORD-START") && !out.includes("RECORD-END"));
  assert.ok(out.includes("[record trimmed]\n</last-session-record>"));
  assert.match(out, /\nPlan: none\n$/u);
});

test("it works with no session id, and outside a git repo", () => {
  const [home, repo] = [tmp(), gitRepo()];
  record(home, repo);
  const r = load(home, repo, { ...FILES, CLAUDE_CODE_SESSION_ID: "" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes("Landed: use the files backend."));
  const bare = load(home, tmp());
  assert.deepEqual(
    [bare.status, bare.stdout],
    [0, "Record: none\n\nPlan: none\n"]
  );
});

test("a failing memory backend still prints the record", () => {
  const [home, repo] = [tmp(), gitRepo()];
  record(home, repo);
  // .serena exists but memories is a file, so every read of it throws.
  write(path.join(repo, ".serena", "memories"), "not a folder");
  const r = load(home, repo, {});
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes("Landed: use the files backend."));
});

test("a word after the command is a usage error", () => {
  assert.equal(load(tmp(), gitRepo()).status, 0);
  assert.equal(ad(["load", "vpn"], { home: tmp(), cwd: gitRepo() }).status, 2);
});

// --- phase 5: learned skills (plan T9) ---

test("load prints the learned lines and the failure line", () => {
  const [home, repo] = [tmp(), gitRepo()];
  write(
    path.join(home, ".claude", "skills", "learned-date-in-utc", "SKILL.md"),
    '---\nname: learned-date-in-utc\ndescription: "Use when a date test fails near midnight."\nmetadata:\n  origin: agenticdaddy-learn\n  scope: global\n  learned: 2026-12-01\n  session: s\n  revised: 0\n  revised_on: \n---\n# x\n'
  );
  write(
    path.join(home, ".claude", "agenticdaddy", "learn.log"),
    `${JSON.stringify({ result: "failed" })}\n`.repeat(3)
  );
  const out = load(home, repo).stdout;
  assert.ok(
    out.includes(
      "\n- learned-date-in-utc: Use when a date test fails near midnight.\n"
    )
  );
  assert.ok(out.includes("Learning has failed three times in a row."));
  assert.match(out, /\nPlan: none\n$/u);
});
