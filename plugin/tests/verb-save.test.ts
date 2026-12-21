import assert from "node:assert/strict";
import {
  readFileSync,
  readdirSync,
  existsSync,
  utimesSync,
  renameSync,
} from "node:fs";
import path from "node:path";
// Tests for the verb rule (UserPromptExpansion) and the save rule (Stop async, SessionEnd). Plan T10, T16.
import test from "node:test";

import { parseHeader } from "../hooks/lib/record.ts";
import type { TypedVerb } from "../hooks/lib/state.ts";
import {
  ad,
  body,
  task,
  plansDir,
  dispatch,
  fixture,
  gitRepo,
  tmp,
  write,
  readState,
  writeState,
  statePath,
  SESSION,
  must,
} from "./helpers.ts";

const expansion = fixture("verb/user-prompt-expansion.json");
const stopEvent = fixture("Stop/stop.json");
const endEvent = fixture("SessionEnd/end.json");
const TRANSCRIPT = path.join(
  import.meta.dirname,
  "fixtures",
  "transcript",
  "session.jsonl"
);
const repo = gitRepo();
const project = path.basename(repo);

// --- verb ---

type Fields = Readonly<Record<string, unknown>>;

const typed = (
  home: string,
  verb: string,
  args = "",
  cwd = repo,
  extra: Fields = {}
) => {
  const input = {
    ...expansion,
    session_id: SESSION,
    cwd,
    command_name: `ad:${verb}`,
    command_args: args,
    prompt: `/ad:${verb} ${args}`,
  };
  const r = dispatch("UserPromptExpansion", { ...input, ...extra }, home);
  assert.deepEqual([r.status, r.stdout], [0, ""]);
};

// A plan written by hand in the plugin spec 6.4 format.
const plan = (
  home: string,
  name: string,
  { status = "draft", worktree = repo, ageSeconds = 0, proj = project } = {}
) => {
  const text = `---\nstatus: ${status}\napproved:${status === "approved" ? " 2026-12-01T00:00:00.000Z, by: size" : ""}\nsize: standard\nworktree: ${worktree}   branch: feat/x   design: none\n---\n# ${name}\nGoal: test.\n\n- [ ] T1 one\n  status: draft is only text here\n\nRulings:\n`;
  const file = write(
    path.join(home, ".claude", "agenticdaddy", "plans", proj, `${name}.md`),
    text
  );
  const when = new Date(Date.now() - ageSeconds * 1000);
  utimesSync(file, when, when);
  return { file, text };
};

test("a typed /ad:task logs the verb and arguments", () => {
  const home = tmp();
  typed(home, "task", 'execute "fix the login flake"');
  typed(home, "git", "x".repeat(300));
  const { verbs } = readState(home);
  assert.deepEqual(
    verbs.map((v: Required<TypedVerb>) => [v.verb, v.args.length]),
    [
      ["task", 29],
      ["git", 200],
    ]
  );
  assert.equal(verbs[0].args, 'execute "fix the login flake"');
});

// Catches: another plugin's or a built-in command being logged, or stamping a plan.
test("a command that is not the plugin's own is ignored", () => {
  const home = tmp();
  plan(home, "p1");
  typed(home, "implement", "", repo, { command_name: "sc:implement" });
  typed(home, "implement", "", repo, { command_name: "implement" });
  assert.equal(readState(home), null);
});

// A draft written by the real CLI: `ad.ts plan new`, standard size, attended. `daysOld` moves the date in its file name back.
const draft = (home: string, { daysOld = 0, title = "Add slugify" } = {}) => {
  const r = ad(["plan", "new", "--size", "standard"], {
    home,
    cwd: repo,
    input: body([task(1), task(2)], title),
    extra: { CLAUDE_CODE_SESSION_ID: "planner" },
  });
  assert.equal(r.status, 0, r.stderr);
  const dir = plansDir(home, project);
  const name = must(
    readdirSync(dir).find((n) =>
      readFileSync(path.join(dir, n), "utf-8").includes(`# ${title}\n`)
    ),
    "the draft"
  );
  const date = new Date(Date.now() - daysOld * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const file = path.join(dir, name.replace(/^\d{4}-\d\d-\d\d/u, date));
  renameSync(path.join(dir, name), file);
  return { file, text: readFileSync(file, "utf-8") };
};

test("a bare /ad:implement stamps a draft that plan new wrote, by: typed", () => {
  const home = tmp();
  const { file, text } = draft(home);
  assert.deepEqual(text.split("\n").slice(1, 3), [
    "status: draft",
    "approved:",
  ]);
  typed(home, "implement");
  const lines = readFileSync(file, "utf-8").split("\n");
  assert.equal(lines[1], "status: approved");
  assert.match(
    must(lines[2], "the approved line"),
    /^approved: \d{4}-\d\d-\d\dT[\d:.]+Z, by: typed$/u
  );
  const before = text.split("\n");
  assert.deepEqual(
    lines.filter((_, i) => i !== 1 && i !== 2),
    before.filter((_, i) => i !== 1 && i !== 2),
    "only those two lines change"
  );
  assert.equal(readState(home).activePlan, file);
  // The plan is now one that ad.ts done accepts.
  assert.equal(ad(["done", "T1"], { home, cwd: repo }).status, 0);
});

// Open question 1. Catches: "/ad:implement fix the login bug" approving an unrelated plan that was waiting.
test("/ad:implement with words after it stamps nothing and logs the verb", () => {
  const home = tmp();
  const { file, text } = draft(home);
  typed(home, "implement", "fix the flaky checkout test");
  typed(home, "implement", " x ");
  assert.equal(readFileSync(file, "utf-8"), text);
  const s = readState(home);
  assert.deepEqual(
    s.verbs.map((v: TypedVerb) => [v.verb, v.args]),
    [
      ["implement", "fix the flaky checkout test"],
      ["implement", " x "],
    ]
  );
  assert.equal(s.activePlan, null);
});

test("/ad:implement followed only by spaces is the bare command", () => {
  const home = tmp();
  const { file } = draft(home);
  typed(home, "implement", "  ");
  assert.equal(readFileSync(file, "utf-8").split("\n")[1], "status: approved");
});

// Open question 2. Catches: a bare /ad:implement approving a plan from three weeks ago.
test("a draft older than 7 days is not stamped, and one 7 days old is", () => {
  const stale = tmp();
  const old = draft(stale, { daysOld: 8 });
  typed(stale, "implement");
  assert.equal(readFileSync(old.file, "utf-8"), old.text);
  assert.deepEqual(
    readState(stale).verbs.map((v: TypedVerb) => v.verb),
    ["implement"]
  );
  assert.equal(readState(stale).activePlan, null);

  const fresh = tmp();
  const week = draft(fresh, { daysOld: 7 });
  typed(fresh, "implement");
  assert.equal(
    readFileSync(week.file, "utf-8").split("\n")[1],
    "status: approved"
  );
});

// Catches: a ruling added to an old draft making it look new again.
test("a stale draft stays stale after a ruling is written into it", () => {
  const home = tmp();
  const old = draft(home, { daysOld: 20 });
  assert.equal(
    ad(["note", "--ruling", "still thinking", "--plan", old.file], {
      home,
      cwd: repo,
    }).status,
    0
  );
  typed(home, "implement");
  assert.equal(readFileSync(old.file, "utf-8").split("\n")[1], "status: draft");
});

test("a draft with no approved line gets one", () => {
  const home = tmp();
  const file = write(
    path.join(plansDir(home, project), "handmade.md"),
    `---\nstatus: draft\nsize: standard\nworktree: ${repo}\nbranch: main\ndesign: none\n---\n${body([task(1)])}`
  );
  typed(home, "implement");
  const lines = readFileSync(file, "utf-8").split("\n");
  assert.equal(lines[1], "status: approved");
  assert.match(
    must(lines[2], "the approved line"),
    /^approved: \S+, by: typed$/u
  );
  assert.deepEqual(lines.slice(3, 8), [
    "size: standard",
    `worktree: ${repo}`,
    "branch: main",
    "design: none",
    "---",
  ]);
});

test("/ad:implement stamps the newest draft for this worktree", () => {
  const home = tmp();
  const older = plan(home, "older", { ageSeconds: 3600 });
  const newest = plan(home, "newest", { ageSeconds: 60 });
  typed(home, "implement");
  const lines = readFileSync(newest.file, "utf-8").split("\n");
  assert.equal(lines[1], "status: approved");
  assert.match(
    must(lines[2], "the approved line"),
    /^approved: \d{4}-\d\d-\d\dT[\d:.]+Z, by: typed$/u
  );
  // Only those two lines change.
  const before = newest.text.split("\n");
  assert.deepEqual(
    lines.filter((_, i) => i !== 1 && i !== 2),
    before.filter((_, i) => i !== 1 && i !== 2)
  );
  // Catches: approving the wrong plan.
  assert.equal(
    readFileSync(older.file, "utf-8"),
    older.text,
    "an older draft stays draft"
  );
  assert.equal(readState(home).activePlan, newest.file);
  assert.deepEqual(
    readState(home).verbs.map((v: TypedVerb) => v.verb),
    ["implement"]
  );
});

test("a draft for another worktree is untouched", () => {
  const home = tmp();
  const other = plan(home, "other", { worktree: "/Users/dev/elsewhere" });
  typed(home, "implement");
  assert.equal(readFileSync(other.file, "utf-8"), other.text);
});

test("an approved plan is untouched", () => {
  const home = tmp();
  const done = plan(home, "done", { status: "approved" });
  typed(home, "implement");
  assert.equal(readFileSync(done.file, "utf-8"), done.text);
});

test("no draft: the verb is logged and no plan file changes", () => {
  const home = tmp();
  typed(home, "implement");
  assert.deepEqual(
    readState(home).verbs.map((v: TypedVerb) => [v.verb, v.args]),
    [["implement", ""]]
  );
  assert.equal(
    existsSync(path.join(home, ".claude", "agenticdaddy", "plans")),
    false
  );
});

test("a verb other than implement stamps nothing", () => {
  const home = tmp();
  const p = plan(home, "p1");
  typed(home, "plan", "something");
  assert.equal(readFileSync(p.file, "utf-8"), p.text);
});

// --- save ---

const sessionsDir = (home: string, proj = project) =>
  path.join(home, ".claude", "agenticdaddy", "sessions", proj);
const save = (
  home: string,
  { event = "Stop", extra = {}, input = {}, transcript = TRANSCRIPT } = {}
) => {
  const base = event === "Stop" ? stopEvent : endEvent;
  // The save rule alone: at SessionEnd the learn rule also runs, and it starts a worker (learn-rule.test.ts).
  const r = dispatch(
    [event, "save"],
    {
      ...base,
      session_id: SESSION,
      cwd: repo,
      transcript_path: transcript,
      ...input,
    },
    home,
    extra
  );
  assert.deepEqual([r.status, r.stdout], [0, ""]);
  const dir = sessionsDir(home);
  return existsSync(dir)
    ? readdirSync(dir).filter((f) => f.endsWith(".md"))
    : [];
};

test("a Stop event writes a record with the transcript's first prompt and the state's changed files", () => {
  const home = tmp();
  writeState(home, {
    changed: [path.join(repo, "src", "a.ts")],
    checks: [{ command: "npm test", exit: 0 }],
    verbs: [{ verb: "task", args: "go" }],
  });
  const files = save(home);
  // The fixture transcript's first record is stamped 2026-12-10 or 11 (UTC); the name carries that date.
  assert.equal(files.length, 1);
  assert.match(
    must(files[0], "the record"),
    new RegExp(`^\\d{4}-\\d\\d-\\d\\d-${SESSION}\\.md$`, "u")
  );
  const text = readFileSync(
    path.join(sessionsDir(home), must(files[0], "the record")),
    "utf-8"
  );
  const h = must(parseHeader(text), "a header");
  assert.deepEqual(
    [h.session, h.kind, h.project, h.worktree, h.branch],
    [SESSION, "attended", project, repo, "main"]
  );
  for (const want of [
    "Do exactly these steps, in order",
    path.join(repo, "src", "a.ts"),
    "`npm test` exit 0",
    "/ad:task go",
    stopEvent.last_assistant_message,
  ]) {
    assert.ok(text.includes(want), `missing: ${want}`);
  }
});

// Catches: a new file per turn instead of one per session.
test("a second Stop in the same session overwrites the same file", () => {
  const home = tmp();
  const first = save(home);
  const second = save(home, {
    input: { last_assistant_message: "second turn answer" },
  });
  assert.deepEqual(second, first);
  assert.ok(
    readFileSync(
      path.join(sessionsDir(home), must(second[0], "the second record")),
      "utf-8"
    ).includes("second turn answer")
  );
});

test("SessionEnd writes the record too, with the transcript's last message", () => {
  const home = tmp();
  const files = save(home, { event: "SessionEnd" });
  assert.equal(files.length, 1);
  assert.ok(
    readFileSync(
      path.join(sessionsDir(home), must(files[0], "the record")),
      "utf-8"
    ).includes("pong frommodel")
  );
});

const oldRecord = (home: string, kind: string, daysOld: number) => {
  const date = new Date(Date.now() - daysOld * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return write(
    path.join(sessionsDir(home), `${date}-old-${kind}-${daysOld}.md`),
    `---\nsession: old-${kind}\nkind: ${kind}\nproject: ${project}\n---\n# old\n`
  );
};

// Catches: retention deleting attended records, which would empty search.
test("a headless record 31 days old is removed; attended and bot records 31 days old are kept", () => {
  const home = tmp();
  const gone = oldRecord(home, "headless", 31);
  const kept = [
    oldRecord(home, "attended", 31),
    oldRecord(home, "bot", 31),
    oldRecord(home, "headless", 29),
  ];
  save(home);
  assert.equal(existsSync(gone), false);
  for (const file of kept) {
    assert.equal(existsSync(file), true, path.basename(file));
  }
});

test("the session kind comes from the environment the hook runs in", () => {
  const home = tmp();
  const files = save(home, { extra: { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" } });
  assert.equal(
    must(
      parseHeader(
        readFileSync(
          path.join(sessionsDir(home), must(files[0], "the record")),
          "utf-8"
        )
      ),
      "a header"
    ).kind,
    "headless"
  );
});

test("verify's stop note appears in the record", () => {
  const home = tmp();
  writeState(home, {
    changed: [path.join(repo, "src", "a.ts")],
    unverified: true,
  });
  dispatch(
    ["Stop", "verify"],
    { ...stopEvent, session_id: SESSION, cwd: repo, stop_hook_active: true },
    home
  );
  const files = save(home);
  assert.match(
    readFileSync(
      path.join(sessionsDir(home), must(files[0], "the record")),
      "utf-8"
    ),
    /stopped with unchecked edits/u
  );
});

test("the plan path and its progress are in the header", () => {
  const home = tmp();
  const file = write(
    path.join(home, "plan.md"),
    "---\nstatus: approved\n---\n- [x] T1 a\n- [ ] T2 b\n- [x] T3 c\n"
  );
  writeState(home, { activePlan: file });
  const files = save(home);
  const h = must(
    parseHeader(
      readFileSync(
        path.join(sessionsDir(home), must(files[0], "the record")),
        "utf-8"
      )
    ),
    "a header"
  );
  assert.deepEqual([h.plan, h.progress], [file, "2/3"]);
});

test("a token in a typed prompt is masked on disk", () => {
  const home = tmp();
  const transcript = write(
    path.join(home, "t.jsonl"),
    `${JSON.stringify({
      type: "user",
      timestamp: "2026-12-10T10:00:00.000Z",
      message: {
        role: "user",
        content: "use ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 to push",
      },
    })}\n`
  );
  const files = save(home, { transcript });
  const text = readFileSync(
    path.join(sessionsDir(home), must(files[0], "the record")),
    "utf-8"
  );
  assert.equal(text.includes("ghp_"), false);
  assert.ok(text.includes("use [masked] to push"));
  assert.equal(files[0], `2026-12-10-${SESSION}.md`);
});

test("malformed input exits 0 with no output and writes nothing", () => {
  const home = tmp();
  for (const args of [["Stop", "save"], "SessionEnd"]) {
    const r = dispatch(args, "{bad", home);
    assert.deepEqual([r.status, r.stdout], [0, ""]);
  }
  assert.equal(existsSync(path.join(home, ".claude")), false);
});

test("save still runs in the minimal profile", () => {
  const home = tmp();
  assert.equal(
    save(home, { extra: { AGENTICDADDY_PROFILE: "minimal" } }).length,
    1
  );
});

// --- phase 3, T5: the grant a typed /ad:task sets ---

test("a typed /ad:task sets the grant, and any other typed verb removes it", () => {
  const home = tmp();
  typed(home, "task", 'execute "one job"');
  assert.match(readState(home).taskGrant, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/u);
  typed(home, "brainstorm", "something");
  assert.equal(readState(home).taskGrant, null);
});

test("a Stop event removes the grant after the record is written, and the record still lists /ad:task under Verbs typed", () => {
  const home = tmp();
  typed(home, "task", 'execute "one job"');
  const files = save(home);
  assert.equal(readState(home).taskGrant, null);
  assert.ok(
    readFileSync(
      path.join(sessionsDir(home), must(files[0], "the record")),
      "utf-8"
    ).includes('## Verbs typed\n- /ad:task execute "one job"\n')
  );
  assert.deepEqual(
    readState(home).verbs.map((v: TypedVerb) => v.verb),
    ["task"],
    "nothing else in the state changes"
  );
});

// Catches: the save rule rewriting the state at every Stop, where a late write could erase what the next turn stored.
test("a Stop event with no grant leaves the state file byte-for-byte unchanged", () => {
  const home = tmp();
  writeState(home, {
    verbs: [{ verb: "plan", args: "", at: "2026-12-14T10:00:00.000Z" }],
    notes: ["n1"],
    taskGrant: null,
  });
  const before = readFileSync(statePath(home));
  save(home);
  assert.deepEqual(readFileSync(statePath(home)), before);
  const none = tmp();
  save(none);
  assert.equal(
    existsSync(statePath(none)),
    false,
    "a session with no state gets none"
  );
});

// The Stop registration for save is async. A slow one can still be running when the person types the next /ad:task.
// Catches: a late save from the turn before removing the grant the new turn just set.
test("a grant set after the save rule started is left alone", () => {
  const home = tmp();
  const later = new Date(Date.now() + 60_000).toISOString();
  writeState(home, { taskGrant: later });
  save(home);
  assert.equal(readState(home).taskGrant, later);
});

test("SessionEnd leaves the grant alone", () => {
  const home = tmp();
  typed(home, "task", "one job");
  save(home, { event: "SessionEnd" });
  assert.equal(typeof readState(home).taskGrant, "string");
});

// --- phase 4, T4: the save rule never writes memory ---

// Catches: the save hook writing a handoff at every stop. Only a typed /ad:save writes one (plugin spec 8.4).
test("a Stop event with no note --save leaves no ad/handoff in memory", () => {
  for (const extra of [{}, { AGENTICDADDY_MEMORY: "files" }]) {
    const home = tmp();
    const own = gitRepo();
    write(path.join(own, ".serena", "project.yml"), "name: x\n");
    writeState(home, {
      summary: "a summary an earlier note --save left",
      verbs: [{ verb: "save", args: "" }],
    });
    for (const [args, event] of [
      [["Stop", "save"], stopEvent],
      [["SessionEnd", "save"], endEvent],
    ]) {
      const r = dispatch(
        args,
        {
          ...event,
          session_id: SESSION,
          cwd: own,
          transcript_path: TRANSCRIPT,
        },
        home,
        extra
      );
      assert.deepEqual([r.status, r.stdout], [0, ""]);
    }
    assert.equal(
      existsSync(
        path.join(
          home,
          ".claude",
          "agenticdaddy",
          "sessions",
          path.basename(own)
        )
      ),
      true,
      "the record was written"
    );
    assert.deepEqual(
      [
        existsSync(path.join(own, ".serena", "memories")),
        existsSync(path.join(home, ".serena")),
        existsSync(path.join(home, ".claude", "agenticdaddy", "memory")),
      ],
      [false, false, false]
    );
  }
});

// --- phase 5: the record names what was learned (plan T8) ---

const learnFile = (home: string) =>
  path.join(home, ".claude", "agenticdaddy", "state", `${SESSION}.learn.json`);
const written = (home: string) =>
  must(
    readFileSync(
      path.join(sessionsDir(home), must(save(home)[0], "the record")),
      "utf-8"
    ).match(/## Learned skills written\n(?<written>[\s\S]*?)\n## /u),
    "the learned list"
  )[1];

// Catches: a record that says nothing was learned in the session that learned it.
test("a Stop event after a learning run lists the new skill under Learned skills written", () => {
  const home = tmp();
  write(
    learnFile(home),
    JSON.stringify({
      offset: 10,
      written: [
        { name: "learned-date-in-utc", result: "new" },
        { name: "learned-jest-timers", result: "updated" },
        { name: "learned-date-in-utc", result: "updated" },
      ],
    })
  );
  // one line a name: new wins over a later update
  assert.equal(
    written(home),
    "- learned-date-in-utc (new)\n- learned-jest-timers (updated)"
  );
});

test("a session that learned nothing prints - none, and so does one whose learn file can't be read", () => {
  const home = tmp();
  assert.equal(written(home), "- none");
  write(learnFile(home), "{broken");
  assert.equal(written(home), "- none");
});

// Catches: a typed command's arguments cut just before the @ of a URL's password, so the
// record's masker can no longer know it (review, round 2: masked whole, then cut).
test("a typed verb's arguments are masked before they are cut to 200 characters", () => {
  const home = tmp();
  typed(
    home,
    "task",
    `${"x".repeat(200 - " postgres://dbuser:hunter2Winter".length)} postgres://dbuser:hunter2Winter@db.internal/main`
  );
  const [verb] = readState(home).verbs;
  assert.equal(verb.args.includes("hunter2Winter"), false);
  assert.ok(verb.args.includes("postgres://dbuser:[masked]@"));
  assert.equal(verb.args.length, 200);
});
