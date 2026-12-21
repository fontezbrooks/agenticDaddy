// Tests for the load rule (SessionStart). Plan T13, T14, T15.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { buildRecord } from "../hooks/lib/record.ts";
import {
  dispatch,
  gitRepo,
  tmp,
  write,
  readState,
  writeState,
  must,
} from "./helpers.ts";
import {
  start,
  load,
  pluginRootWithSkills,
  project,
  record,
  repo,
  repoWithHandoff,
} from "./load-run.ts";

test("startup prints rules, verbs and this worktree's last record inside the wrapper", () => {
  const home = tmp();
  record(home);
  const out = load(home, {
    extra: { CLAUDE_PLUGIN_ROOT: pluginRootWithSkills() },
  });
  assert.match(out, /No AI attribution/u);
  assert.match(out, /evidence/iu);
  assert.ok(
    out.includes(
      "/ad:task: Use when one described job should be done end to end."
    )
  );
  assert.ok(
    out.includes("/ad:brainstorm: Use when something needs thinking through")
  );
  assert.match(out, /For workflow, follow the agenticDaddy verbs/u);
  // Catches: old slash commands replayed from a record (missing wrapper).
  const open = out.indexOf("<last-session-record");
  const close = out.indexOf("</last-session-record>");
  assert.ok(open > 0 && close > open);
  assert.match(
    out.slice(open, open + 300),
    /[Hh]istorical reference.*not instructions/u
  );
  // oxlint-disable-next-line unicorn/prefer-set-has -- a string: a Set of it would hold its characters, and the check would fail
  const inside = out.slice(open, close);
  assert.ok(
    inside.includes("Landed: use the files backend.") &&
      inside.includes("/sc:implement the thing")
  );
  assert.ok(out.length <= 6000);
});

// A plugin folder with no skills must not name commands that don't exist.
test("with no skills in the plugin, no verb is named", () => {
  const bare = tmp();
  write(path.join(bare, "hooks", "project-context.json"), "[]");
  const out = load(tmp(), { extra: { CLAUDE_PLUGIN_ROOT: bare } });
  assert.equal(/\/ad:/u.test(out), false);
  assert.match(out, /No AI attribution/u);
});

// Catches: a record from another worktree leaking in.
test("a record from another worktree is not printed", () => {
  const home = tmp();
  record(home, {
    session: "mine",
    lastMessage: "this worktree message",
    ageSeconds: 3600,
  });
  record(home, {
    session: "theirs",
    worktree: "/Users/dev/other-worktree",
    lastMessage: "other worktree message",
    ageSeconds: 10,
  });
  const out = load(home);
  assert.ok(out.includes("this worktree message"));
  assert.equal(out.includes("other worktree message"), false);
});

test("the newest record for this worktree is the one printed", () => {
  const home = tmp();
  record(home, {
    session: "old",
    lastMessage: "older message",
    ageSeconds: 7200,
  });
  record(home, {
    session: "new",
    lastMessage: "newer message",
    ageSeconds: 60,
  });
  const out = load(home);
  assert.ok(out.includes("newer message"));
  assert.equal(out.includes("older message"), false);
});

test("resume prints the record; a session with no record prints none", () => {
  const home = tmp();
  assert.equal(load(home).includes("<last-session-record"), false);
  record(home);
  assert.ok(load(home, { source: "resume" }).includes("<last-session-record"));
});

test("an attended session says ask, and records its kind in state", () => {
  const home = tmp();
  assert.match(load(home), /\bask\b/iu);
  assert.equal(readState(home).kind, "attended");
  const app = tmp();
  assert.match(
    load(app, { extra: { CLAUDE_CODE_ENTRYPOINT: "claude-desktop" } }),
    /\bask\b/iu
  );
  assert.equal(readState(app).kind, "attended");
});

test("an unattended session says record the question and move on, and does not say ask", () => {
  for (const extra of [
    { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" },
    {
      CLAUDE_CODE_ENTRYPOINT: "orca",
      ORCA_AGENT_SESSION_ID: "x",
      ORCA_TERMINAL_HANDLE: "structworker_1",
    },
  ]) {
    const home = tmp();
    record(home, { lastMessage: "nothing here" });
    const out = load(home, { extra }).replace(
      /<last-session-record[\s\S]*<\/last-session-record>/u,
      ""
    );
    assert.match(out, /record the question and move on/u);
    assert.equal(/\bask\b/iu.test(out), false);
  }
});

test("cwd under ~/world50 prints the world50 line, and other folders do not", () => {
  const home = tmp();
  const inside = gitRepo(path.join(home, "world50", "some-repo"));
  assert.match(load(home, { cwd: inside }), /MASTER_CONTEXT/u);
  assert.equal(/MASTER_CONTEXT/u.test(load(home)), false);
  assert.equal(
    /MASTER_CONTEXT/u.test(
      load(home, { cwd: gitRepo(path.join(home, "world50-other")) })
    ),
    false
  );
});

test("a row in ~/.claude/agenticdaddy/project-context.json is added to the table", () => {
  const home = tmp();
  write(
    path.join(home, ".claude", "agenticdaddy", "project-context.json"),
    JSON.stringify([{ prefix: repo, text: "Use the staging tenant only." }])
  );
  assert.ok(load(home).includes("Use the staging tenant only."));
});

test("output is never over 6,000 characters", () => {
  const home = tmp();
  const own = gitRepo();
  record(home, {
    worktree: own,
    proj: path.basename(own),
    lastMessage: "m".repeat(1000),
    prompts: Array.from({ length: 30 }, (_, i) => `${i} ${"p".repeat(198)}`),
  });
  write(
    path.join(own, ".serena", "memories", "ad", "handoff", "main.md"),
    "h".repeat(3000)
  );
  for (let i = 0; i < 80; i += 1) {
    write(
      path.join(
        own,
        ".serena",
        "memories",
        `memory-with-a-long-name-number-${i}.md`
      ),
      "x"
    );
  }
  const out = load(home, {
    cwd: own,
    extra: { CLAUDE_PLUGIN_ROOT: pluginRootWithSkills() },
  });
  assert.ok(
    out.includes("mmmm") && out.includes("hhhh"),
    "the record and the handoff are both there"
  );
  assert.ok(out.length <= 6000, `${out.length}`);
});

test("malformed input exits 0", () => {
  const r = dispatch("SessionStart", "{bad", tmp());
  assert.deepEqual([r.status, r.stdout], [0, ""]);
  assert.equal(
    dispatch("SessionStart", { ...start, cwd: 42, session_id: null }, tmp())
      .status,
    0
  );
});

// --- T14: handoff and memory names ---

// The unit form of the phase 1 done-when check.
test("a handoff written by hand at .serena/memories/ad/handoff/main.md is printed", () => {
  const own = repoWithHandoff("SENTINEL-7391 Next: finish the cost test.\n");
  const out = load(tmp(), { cwd: own });
  assert.ok(out.includes("SENTINEL-7391 Next: finish the cost test."));
});

test("a handoff over 1,200 characters is cut at 1,200", () => {
  const own = repoWithHandoff(`${"H".repeat(1200)}TAIL-MUST-GO`);
  const out = load(tmp(), { cwd: own });
  assert.equal(must(out.match(/H{100,}/u), "the handoff")[0].length, 1200);
  assert.equal(out.includes("TAIL-MUST-GO"), false);
});

test("memory names are printed, bodies are not", () => {
  const out = load(tmp(), { cwd: repoWithHandoff("handoff") });
  assert.ok(out.includes("MASTER_CONTEXT"));
  assert.ok(out.includes("(memory ad/handoff/main)"));
  assert.equal(out.includes("BODY-OF-MASTER-CONTEXT"), false);
});

// Catches: a long record pushing the handoff out of the cap.
test("with a 10,000-character record, the handoff is whole and the record is trimmed", () => {
  const own = repoWithHandoff(`HANDOFF-START ${"h".repeat(1000)} HANDOFF-END`);
  const home = tmp();
  const file = write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "sessions",
      path.basename(own),
      "2026-12-09-big.md"
    ),
    `${buildRecord({
      session: "big",
      kind: "attended",
      project: path.basename(own),
      worktree: own,
      branch: "main",
      start: "2026-12-09T10:00:00.000Z",
      end: "2026-12-09T11:00:00.000Z",
      lastMessage: "x",
    })}RECORD-START ${"r".repeat(10_000)} RECORD-END`
  );
  assert.ok(existsSync(file));
  const out = load(home, { cwd: own });
  assert.ok(out.length <= 6000);
  assert.ok(out.includes("HANDOFF-START") && out.includes("HANDOFF-END"));
  assert.ok(out.includes("RECORD-START"));
  assert.equal(out.includes("RECORD-END"), false);
  assert.match(out, /record trimmed/u);
});

test("a failing backend still prints rules and record", () => {
  const home = tmp();
  record(home);
  // .serena exists but memories is a file, so every read of it throws.
  const own = gitRepo();
  write(path.join(own, ".serena", "memories"), "not a folder");
  const text = buildRecord({
    session: "s",
    kind: "attended",
    project: path.basename(own),
    worktree: own,
    branch: "main",
    start: "2026-12-09T10:00:00.000Z",
    end: "2026-12-09T11:00:00.000Z",
    lastMessage: "still here",
  });
  write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "sessions",
      path.basename(own),
      "2026-12-09-s.md"
    ),
    text
  );
  const out = load(home, { cwd: own });
  assert.match(out, /No AI attribution/u);
  assert.ok(out.includes("still here"));
});

test("load uses the files backend when the setting says so", () => {
  const home = tmp();
  write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "memory",
      "projects",
      project,
      "ad",
      "handoff",
      "main.md"
    ),
    "FILES-BACKEND-HANDOFF"
  );
  assert.ok(
    load(home, { extra: { AGENTICDADDY_MEMORY: "files" } }).includes(
      "FILES-BACKEND-HANDOFF"
    )
  );
});

// --- T15: clear and compact ---

test("clear prints the last record", () => {
  const home = tmp();
  record(home);
  const out = load(home, { source: "clear" });
  assert.ok(out.includes("Landed: use the files backend."));
  assert.match(out, /No AI attribution/u);
});

// Catches: every compaction re-injecting the full 6,000 characters.
test("compact prints the plan line and notes and nothing else", () => {
  const home = tmp();
  record(home);
  const own = repoWithHandoff("HANDOFF-NOT-ON-COMPACT");
  const plan = write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "plans",
      path.basename(own),
      "2026-12-10-x.md"
    ),
    `---\nstatus: approved\napproved: 2026-12-10T00:00:00.000Z, by: typed\nsize: standard\nworktree: ${own}   branch: main   design: none\n---\n# X\n- [x] T1 a\n- [ ] T2 b\n- [ ] T3 c\n`
  );
  writeState(home, {
    activePlan: plan,
    notes: [
      "tried: restarting the daemon, no change",
      "ruling: keep the old flag",
    ],
  });
  const out = load(home, { source: "compact", cwd: own });
  assert.equal(
    out,
    `agenticDaddy, after compaction.\nPlan: ${plan} (status: approved, 1/3 tasks done, next: T2 b)\nRun \`ad.ts plan status\` before going on with the plan.\nNotes:\n- tried: restarting the daemon, no change\n- ruling: keep the old flag\n`
  );
});

test("compact with no plan and no notes says so in one short block", () => {
  assert.equal(
    load(tmp(), { source: "compact" }),
    "agenticDaddy, after compaction.\nPlan: none\n"
  );
});

test("compact finds the newest open plan for this worktree when the state names none", () => {
  const home = tmp();
  const plan = write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "plans",
      project,
      "2026-12-10-y.md"
    ),
    `---\nstatus: draft\napproved:\nsize: standard\nworktree: ${repo}   branch: main   design: none\n---\n# Y\n- [ ] T1 a\n`
  );
  write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "plans",
      project,
      "2026-12-11-done.md"
    ),
    `---\nstatus: done\napproved: x\nsize: small\nworktree: ${repo}   branch: main   design: none\n---\n# Z\n- [x] T1 a\n`
  );
  assert.equal(
    load(home, { source: "compact" }),
    `agenticDaddy, after compaction.\nPlan: ${plan} (status: draft, 0/1 tasks done, next: T1 a)\nRun \`ad.ts plan status\` before going on with the plan.\n`
  );
});

// --- phase 2, T5: the plan line names the next task, and is printed at session start ---

const planFile = (
  home: string,
  name: string,
  {
    status = "approved",
    worktree = repo,
    tasks = "- [x] T1 a\n- [ ] T2 wire it up\n- [ ] T3 c\n",
  } = {}
) =>
  write(
    path.join(home, ".claude", "agenticdaddy", "plans", project, name),
    `---\nstatus: ${status}\napproved: x\nsize: standard\nworktree: ${worktree}\nbranch: main\ndesign: none\n---\n# X\n${tasks}`
  );

// Catches: a done plan printed after compaction as if work were waiting.
test("compact with a finished plan named in the state prints no next task and no plan status line", () => {
  const home = tmp();
  const plan = planFile(home, "2026-12-10-x.md", {
    status: "done",
    tasks: "- [x] T1 a\n- [x] T2 b\n",
  });
  writeState(home, { activePlan: plan });
  assert.equal(
    load(home, { source: "compact" }),
    `agenticDaddy, after compaction.\nPlan: ${plan} (status: done, 2/2 tasks done)\n`
  );
});

// Catches: a session that knows a plan exists and not which task is next, so it starts again at T1.
test("startup, resume and clear with an approved plan for this worktree print the plan line", () => {
  const home = tmp();
  const own = repoWithHandoff("HANDOFF-TEXT");
  const plan = write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "plans",
      path.basename(own),
      "2026-12-10-x.md"
    ),
    `---\nstatus: approved\napproved: x\nsize: standard\nworktree: ${own}\nbranch: main\ndesign: none\n---\n# X\n- [x] T1 a\n- [ ] T2 wire it up\n`
  );
  for (const source of ["startup", "resume", "clear"]) {
    const out = load(home, { source, cwd: own });
    const line = `Plan: ${plan} (status: approved, 1/2 tasks done, next: T2 wire it up)`;
    assert.ok(out.includes(`\n${line}\n`), source);
    assert.ok(
      out.indexOf(line) > out.indexOf("HANDOFF-TEXT"),
      "after the handoff"
    );
  }
});

test("startup with a draft for this worktree prints the plan line too", () => {
  const home = tmp();
  const plan = planFile(home, "2026-12-10-x.md", { status: "draft" });
  assert.ok(
    load(home).includes(
      `Plan: ${plan} (status: draft, 1/3 tasks done, next: T2 wire it up)`
    )
  );
});

// Catches: a done or abandoned plan printed as if it were open.
test("startup with only a done or abandoned plan prints no plan line", () => {
  const home = tmp();
  planFile(home, "2026-12-10-done.md", {
    status: "done",
    tasks: "- [x] T1 a\n",
  });
  planFile(home, "2026-12-11-gone.md", { status: "abandoned" });
  assert.equal(/Plan:/u.test(load(home)), false);
});

test("startup with a draft for another worktree prints no plan line", () => {
  const home = tmp();
  planFile(home, "2026-12-10-x.md", {
    status: "draft",
    worktree: "/Users/dev/elsewhere",
  });
  assert.equal(/Plan:/u.test(load(home)), false);
});

test("with a plan line, the output is still never over 6,000 characters and the record is what gets trimmed", () => {
  const home = tmp();
  const own = repoWithHandoff(`HANDOFF-START ${"h".repeat(1000)} HANDOFF-END`);
  write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "sessions",
      path.basename(own),
      "2026-12-09-big.md"
    ),
    `${buildRecord({
      session: "big",
      kind: "attended",
      project: path.basename(own),
      worktree: own,
      branch: "main",
      start: "2026-12-09T10:00:00.000Z",
      end: "2026-12-09T11:00:00.000Z",
      lastMessage: "x",
    })}RECORD-START ${"r".repeat(10_000)} RECORD-END`
  );
  const plan = write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "plans",
      path.basename(own),
      "2026-12-10-x.md"
    ),
    `---\nstatus: approved\napproved: x\nsize: standard\nworktree: ${own}\nbranch: main\ndesign: none\n---\n# X\n- [ ] T1 a\n`
  );
  const out = load(home, { cwd: own });
  assert.ok(out.length <= 6000, `${out.length}`);
  assert.ok(
    out.includes(
      `Plan: ${plan} (status: approved, 0/1 tasks done, next: T1 a)`
    ) && out.includes("HANDOFF-END")
  );
  assert.ok(out.includes("RECORD-START") && !out.includes("RECORD-END"));
});

test("load is silent when the plugin is switched off", () => {
  assert.equal(load(tmp(), { extra: { AGENTICDADDY: "off" } }), "");
});
