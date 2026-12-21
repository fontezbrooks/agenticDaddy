// Tests for `ad.ts note` (plugin spec 6.5, 6.8). Phase 2 plan T4.
import assert from "node:assert/strict";
import {
  readFileSync,
  readdirSync,
  existsSync,
  mkdirSync,
  chmodSync,
} from "node:fs";
import path from "node:path";
import test from "node:test";

import { memory } from "../memory/index.ts";
import {
  ad,
  body,
  task,
  plansDir,
  dispatch,
  fixture,
  gitRepo,
  tmp,
  readState,
  writeState,
  SESSION,
  must,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";

const repo = gitRepo();
const project = path.basename(repo);
const TIME = "\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z";

const note = (home: string, args: readonly string[], extra: Vars = {}) =>
  ad(["note", ...args], { home, cwd: repo, extra });
const plan = (home: string) => {
  const r = ad(["plan", "new", "--size", "small"], {
    home,
    cwd: repo,
    input: body([task(1)]),
  });
  assert.equal(r.status, 0, r.stderr);
  return path.join(
    plansDir(home, project),
    must(readdirSync(plansDir(home, project))[0], "the plan file")
  );
};

// Catches: a ruling that reaches the state and not the plan, so it is gone in the next session.
test("a ruling appears in the state and under Rulings: in the plan", () => {
  const home = tmp();
  const file = plan(home);
  const text =
    "Kept the old flag name. Why: three callers use it. Cost if wrong: one rename.";
  assert.equal(note(home, ["--ruling", text]).status, 0);
  assert.equal(note(home, ["--ruling", "Second ruling."]).status, 0);
  assert.deepEqual(readState(home).rulings, [text, "Second ruling."]);
  assert.match(
    readFileSync(file, "utf-8"),
    new RegExp(
      `\\nRulings:\\n- ${TIME} Kept the old flag name\\. Why: three callers use it\\. Cost if wrong: one rename\\.\\n- ${TIME} Second ruling\\.\\n$`,
      "u"
    )
  );
  assert.deepEqual(readState(home).notes, []);
});

test("a ruling with no plan goes to the state only and exits 0", () => {
  const home = tmp();
  assert.equal(note(home, ["--ruling", "No plan here."]).status, 0);
  assert.deepEqual(readState(home).rulings, ["No plan here."]);
});

test("with no session id a ruling still goes into the plan, and a plain note exits 1", () => {
  const home = tmp();
  const file = plan(home);
  const none = { CLAUDE_CODE_SESSION_ID: "" };
  assert.equal(
    note(home, ["--ruling", "Written with no session."], none).status,
    0
  );
  assert.match(readFileSync(file, "utf-8"), /Written with no session\.\n$/u);
  const r = note(home, ["a plain note"], none);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no session/iu);
});

test("a note appears in the output of load after compaction", () => {
  const home = tmp();
  note(home, ["the staging tenant is tenant-b"]);
  const r = dispatch(
    "SessionStart",
    {
      ...fixture("SessionStart/startup.json"),
      session_id: SESSION,
      cwd: repo,
      source: "compact",
    },
    home
  );
  assert.ok(
    r.stdout.includes("Notes:\n- the staging tenant is tenant-b\n"),
    r.stdout
  );
});

test("tried: is added by --tried", () => {
  const home = tmp();
  note(home, ["--tried", "restarting the daemon, no change"]);
  assert.deepEqual(readState(home).notes, [
    "tried: restarting the daemon, no change",
  ]);
});

// Catches: notes growing without limit, so every compaction reprints all of them.
test("the 31st note drops the oldest, and the 51st ruling drops the oldest", () => {
  const home = tmp();
  writeState(home, {
    notes: Array.from({ length: 30 }, (_, i) => `note ${i + 1}`),
    rulings: Array.from({ length: 50 }, (_, i) => `ruling ${i + 1}`),
  });
  note(home, ["note 31"]);
  note(home, ["--ruling", "ruling 51"]);
  const s = readState(home);
  assert.deepEqual(
    [s.notes.length, s.notes[0], s.notes[29]],
    [30, "note 2", "note 31"]
  );
  assert.deepEqual(
    [s.rulings.length, s.rulings[0], s.rulings[49]],
    [50, "ruling 2", "ruling 51"]
  );
});

test("a token in a note or a ruling is masked, in the state and in the plan", () => {
  const home = tmp();
  const file = plan(home);
  note(home, ["use ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 to push"]);
  note(home, [
    "--ruling",
    "the key is ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
  ]);
  const s = readState(home);
  assert.deepEqual(
    [s.notes, s.rulings],
    [["use [masked] to push"], ["the key is [masked]"]]
  );
  assert.equal(readFileSync(file, "utf-8").includes("ghp_"), false);
});

test("a note with a newline is stored as one line, and a long one is cut at 300 characters", () => {
  const home = tmp();
  const file = plan(home);
  note(home, ["first line\nsecond line"]);
  note(home, ["--ruling", `line one\n- [ ] T9 not a task\n${"x".repeat(400)}`]);
  const s = readState(home);
  assert.equal(s.notes[0], "first line second line");
  assert.equal(s.rulings[0].length, 300);
  assert.equal(
    /\n- \[ \] T9/u.test(readFileSync(file, "utf-8")),
    false,
    "a ruling cannot add a task line to the plan"
  );
});

test("note with no text exits 2 and stores nothing", () => {
  const home = tmp();
  for (const args of [[], [""], ["   "], ["--ruling"], ["--tried", ""]]) {
    assert.equal(note(home, args).status, 2, JSON.stringify(args));
  }
  assert.equal(readState(home), null);
});

// The verify hook also writes to notes. A run of its stop notes must not push out a real note.
test("repeated stops with unchecked edits leave one verify note, and real notes stay", () => {
  const home = tmp();
  note(home, ["a real note"]);
  writeState(home, {
    ...readState(home),
    changed: [path.join(repo, "src", "a.ts")],
    unverified: true,
  });
  for (let i = 0; i < 40; i += 1) {
    dispatch(
      ["Stop", "verify"],
      {
        ...fixture("Stop/stop.json"),
        session_id: SESSION,
        cwd: repo,
        stop_hook_active: true,
      },
      home
    );
  }
  const { notes } = readState(home);
  assert.deepEqual(notes, [
    "a real note",
    "verify: the turn stopped with unchecked edits (1 file(s)).",
  ]);
});

// --- phase 3, T4: note --list ---

// Catches: a plain note printed as something that was tried.
test("--list --tried prints only the tried notes, oldest first", () => {
  const home = tmp();
  note(home, ["--tried", "the cache is stale -> no, same failure with it off"]);
  note(home, ["the staging tenant is tenant-b"]);
  note(home, ["--tried", "fix: bump the timeout -> failed: still times out"]);
  const r = note(home, ["--list", "--tried"]);
  assert.deepEqual(
    [r.status, r.stdout],
    [
      0,
      "Tried:\n- the cache is stale -> no, same failure with it off\n- fix: bump the timeout -> failed: still times out\n",
    ]
  );
});

test("--list prints every note", () => {
  const home = tmp();
  note(home, ["--tried", "restarting the daemon, no change"]);
  note(home, ["the staging tenant is tenant-b"]);
  const r = note(home, ["--list"]);
  assert.deepEqual(
    [r.status, r.stdout],
    [
      0,
      "Notes:\n- tried: restarting the daemon, no change\n- the staging tenant is tenant-b\n",
    ]
  );
});

// Catches: troubleshoot opening with "Shell command failed" in a session that has no notes yet. The skill injects this command.
test("--list --tried with no notes prints Tried: none and exits 0", () => {
  const home = tmp();
  assert.deepEqual(
    [
      note(home, ["--list", "--tried"]).status,
      note(home, ["--list", "--tried"]).stdout,
    ],
    [0, "Tried: none\n"]
  );
  note(home, ["a plain note"]);
  assert.equal(note(home, ["--list", "--tried"]).stdout, "Tried: none\n");
  assert.equal(note(tmp(), ["--list"]).stdout, "Notes: none\n");
});

test("--list with no session id prints Notes: none and exits 0", () => {
  const none = { CLAUDE_CODE_SESSION_ID: "" };
  const r = note(tmp(), ["--list"], none);
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "Notes: none\n", ""]);
  assert.deepEqual(
    [
      note(tmp(), ["--list", "--tried"], none).status,
      note(tmp(), ["--list", "--tried"], none).stdout,
    ],
    [0, "Tried: none\n"]
  );
});

test("--list with text, or with --ruling, exits 2 and stores nothing", () => {
  const home = tmp();
  for (const args of [
    ["--list", "some text"],
    ["--list", "--tried", "x"],
    ["--list", "--ruling"],
    ["--list", "--ruling", "x"],
  ]) {
    const r = note(home, args);
    assert.deepEqual([r.status, r.stdout], [2, ""], JSON.stringify(args));
  }
  assert.equal(readState(home), null);
});

test("the verify rule's stop note is not printed by --list --tried", () => {
  const home = tmp();
  note(home, ["--tried", "one thing"]);
  writeState(home, {
    ...readState(home),
    changed: [path.join(repo, "src", "a.ts")],
    unverified: true,
  });
  dispatch(
    ["Stop", "verify"],
    {
      ...fixture("Stop/stop.json"),
      session_id: SESSION,
      cwd: repo,
      stop_hook_active: true,
    },
    home
  );
  assert.equal(readState(home).notes.length, 2);
  assert.equal(
    note(home, ["--list", "--tried"]).stdout,
    "Tried:\n- one thing\n"
  );
});

// Catches: reading the list writing a state file for a session that had none.
test("--list writes nothing", () => {
  const home = tmp();
  note(home, ["--list"]);
  note(home, ["--list", "--tried"]);
  assert.equal(readState(home), null);
});

// --- phase 4, T4: note --save ---

const expansion = fixture("verb/user-prompt-expansion.json");
const stopEvent = fixture("Stop/stop.json");
const FILES: Vars = { AGENTICDADDY_MEMORY: "files" };
const SUMMARY =
  "Done: the slug fix, in src/strings.mjs.\nNext: ship it.\nNotes: ask Dana about the cache";

// A person typed /ad:<verb>: the real verb hook writes it into the session state.
const typed = (
  home: string,
  verb: string,
  { cwd = repo, session = SESSION } = {}
) => {
  const r = dispatch(
    "UserPromptExpansion",
    {
      ...expansion,
      session_id: session,
      cwd,
      command_name: `ad:${verb}`,
      command_args: "",
      prompt: `/ad:${verb}`,
    },
    home
  );
  assert.deepEqual([r.status, r.stdout], [0, ""]);
};
interface SaveOptions {
  cwd?: string;
  extra?: Vars;
  args?: readonly string[];
}
const save = (
  home: string,
  text: string,
  { cwd = repo, extra = FILES, args = [] }: SaveOptions = {}
) => ad(["note", "--save", ...args], { home, cwd, input: text, extra });
const handoff = async (home: string, cwd = repo) => {
  const store = await memory({ cwd, env: { HOME: home, ...FILES } });
  return store.load({ scope: "project", key: "ad/handoff/main" });
};

test("after a typed /ad:save, note --save writes the summary to the state and the handoff to memory", async () => {
  const home = tmp();
  typed(home, "save");
  const r = save(home, `${SUMMARY}\n`);
  assert.deepEqual(
    [r.status, r.stdout],
    [0, "Saved. ad/handoff/main (files)\n"],
    r.stderr
  );
  assert.equal(readState(home).summary, SUMMARY);
  const lines = must(await handoff(home), "the handoff").split("\n");
  assert.equal(lines.slice(1).join("\n"), `${SUMMARY}\n`);
});

test("the handoff's first line names the branch, the worktree and the session", async () => {
  const home = tmp();
  typed(home, "save");
  save(home, SUMMARY);
  assert.match(
    must(
      must(await handoff(home), "the handoff").split("\n")[0],
      "the first line"
    ),
    new RegExp(
      `^Saved ${TIME}\\. Branch main\\. Worktree ${repo}\\. Session ${SESSION}\\.$`,
      "u"
    )
  );
});

// Catches: a summary that is in the handoff and not in the record.
test("a Stop event after it writes a record whose Summary is the text", () => {
  const home = tmp();
  typed(home, "save");
  save(home, SUMMARY);
  dispatch(
    ["Stop", "save"],
    { ...stopEvent, session_id: SESSION, cwd: repo },
    home
  );
  const dir = path.join(home, ".claude", "agenticdaddy", "sessions", project);
  const record = readFileSync(
    path.join(
      dir,
      must(
        readdirSync(dir).find((name) => name.endsWith(".md")),
        "the record"
      )
    ),
    "utf-8"
  );
  assert.ok(record.includes(`## Summary\n${SUMMARY}\n## Notes\n`), record);
});

// Catches: a handoff too long for load to print whole. load prints 1,200 characters of it.
test("a startup event in a new session prints the handoff whole: 1,000 characters, in a worktree whose path is 150 characters long", async () => {
  const home = tmp();
  const base = tmp();
  const long = gitRepo(path.join(base, "w".repeat(150 - base.length - 1)));
  assert.equal(long.length, 150);
  typed(home, "save", { cwd: long });
  const text = `START ${"s".repeat(988)} FINIS`;
  assert.equal(text.length, 1000);
  assert.equal(save(home, text, { cwd: long }).status, 0);
  const saved = must(await handoff(home, long), "the handoff");
  const first = must(saved.split("\n")[0], "the first line");
  // The whole line would be 229 characters. The worktree path is cut from its start.
  assert.ok(first.length <= 199, `${first.length}`);
  assert.ok(first.endsWith(`${"w".repeat(40)}. Session ${SESSION}.`), first);
  assert.ok(saved.trim().length <= 1200, `${saved.trim().length}`);
  const out = dispatch(
    "SessionStart",
    {
      ...fixture("SessionStart/startup.json"),
      session_id: "next-session",
      cwd: long,
    },
    home,
    FILES
  ).stdout;
  assert.ok(
    out.includes(saved.trim()),
    "the start text holds the whole handoff"
  );
  assert.ok(out.includes("s FINIS"));
});

// Catches: the model replacing a project's handoff when nobody typed /ad:save.
test("with no typed verb it exits 1 and writes neither", async () => {
  const home = tmp();
  const r = save(home, SUMMARY);
  assert.deepEqual([r.status, r.stdout], [1, ""]);
  assert.match(r.stderr, /typed \/ad:save/u);
  assert.equal(readState(home)?.summary ?? "", "");
  assert.equal(await handoff(home), null);
});

test("after a typed /ad:save and then a typed /ad:plan it exits 1", async () => {
  const home = tmp();
  typed(home, "save");
  typed(home, "plan");
  assert.equal(save(home, SUMMARY).status, 1);
  assert.deepEqual([readState(home).summary, await handoff(home)], ["", null]);
});

test("a text of 1,001 characters exits 1 and the old handoff is unchanged", async () => {
  const home = tmp();
  typed(home, "save");
  assert.equal(save(home, "x".repeat(1000)).status, 0);
  const before = await handoff(home);
  const r = save(home, "y".repeat(1001));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /1,000/u);
  assert.equal(await handoff(home), before);
  assert.equal(readState(home).summary, "x".repeat(1000));
});

// The person says "add this to the save": no other /ad: verb was typed since.
test("a second note --save replaces both", async () => {
  const home = tmp();
  typed(home, "save");
  save(home, "first summary");
  assert.equal(save(home, "second summary").status, 0);
  assert.equal(readState(home).summary, "second summary");
  assert.equal(
    must(await handoff(home), "the handoff")
      .split("\n")
      .slice(1)
      .join("\n"),
    "second summary\n"
  );
});

test("a token is masked in the state and in the handoff", async () => {
  const home = tmp();
  typed(home, "save");
  save(home, "Next: rotate ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 today");
  assert.equal(readState(home).summary, "Next: rotate [masked] today");
  assert.equal(
    must(await handoff(home), "the handoff").includes("ghp_"),
    false
  );
});

// Catches: a failed handoff reported as saved. The summary is still in the record.
test("when the memory folder can't be written it exits 1, and the state holds the summary", (t) => {
  const home = tmp();
  const dir = path.join(home, ".claude", "agenticdaddy", "memory");
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o555);
  t.after(() => chmodSync(dir, 0o755));
  typed(home, "save");
  const r = save(home, SUMMARY);
  assert.deepEqual([r.status, r.stdout], [1, ""]);
  assert.match(
    r.stderr,
    /summary is in the session record.*handoff was not written/iu
  );
  assert.equal(readState(home).summary, SUMMARY);
});

test("with no session id it exits 1", () => {
  const home = tmp();
  typed(home, "save");
  const r = save(home, SUMMARY, {
    extra: { ...FILES, CLAUDE_CODE_SESSION_ID: "" },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no session/iu);
});

test("--save with words after it, with another flag, or with no text exits 2 and writes nothing", async () => {
  const home = tmp();
  typed(home, "save");
  for (const args of [["some words"], ["--ruling"], ["--tried"], ["--list"]]) {
    assert.equal(save(home, SUMMARY, { args }).status, 2, JSON.stringify(args));
  }
  assert.equal(save(home, " \n").status, 2);
  assert.deepEqual([readState(home).summary, await handoff(home)], ["", null]);
});

test("Serena: in a repo with .serena the handoff is the file .serena/memories/ad/handoff/<branch>.md", () => {
  const home = tmp();
  const own = gitRepo();
  mkdirSync(path.join(own, ".serena"));
  typed(home, "save", { cwd: own });
  const r = save(home, SUMMARY, { cwd: own, extra: {} });
  assert.deepEqual(
    [r.status, r.stdout],
    [0, "Saved. ad/handoff/main (serena)\n"],
    r.stderr
  );
  assert.ok(
    readFileSync(
      path.join(own, ".serena", "memories", "ad", "handoff", "main.md"),
      "utf-8"
    ).endsWith(`\n${SUMMARY}\n`)
  );
  assert.equal(existsSync(path.join(home, ".serena")), false);
});
