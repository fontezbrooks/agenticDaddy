// Tests for `ad.ts changed` (plugin spec 6.10). Phase 3 plan T3.
// Every test runs the real CLI in a real git repo, with the session state written by the real edits rule.
import assert from "node:assert/strict";
import { rmSync, mkdirSync, symlinkSync } from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import { memory } from "../memory/index.ts";
import {
  ad,
  dispatch,
  fixture,
  git,
  gitRepo,
  tmp,
  write,
  writeState,
  SESSION,
  must,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";

const editEvent = fixture("PostToolUse/edit.json");
const bashOk = fixture("PostToolUse/bash-exit0.json");
const bashFail = fixture("PostToolUseFailure/bash-exit1.json");

// The edit tool wrote `relative` in `repo`: the file is written, then the edits rule is told.
const edit = (
  home: string,
  repo: string,
  relative: string,
  text = "changed\n"
) => {
  const file = write(nodePath.join(repo, relative), text);
  const r = dispatch(
    "PostToolUse",
    {
      ...editEvent,
      session_id: SESSION,
      cwd: repo,
      tool_input: { ...editEvent.tool_input, file_path: file },
    },
    home
  );
  assert.deepEqual([r.status, r.stdout], [0, ""]);
  return file;
};
const changed = (
  home: string,
  repo: string,
  args: readonly string[] = [],
  extra: Vars = {}
) => ad(["changed", ...args], { home, cwd: repo, extra });
const staged = (repo: string) =>
  git(repo, "diff", "--cached", "--name-only", "--no-renames")
    .split("\n")
    .filter(Boolean)
    .toSorted();
const commit = (repo: string, message = "more") => {
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", message);
};

const UNVERIFIED = "Unverified: files changed and no check has passed since.\n";

test("a file the session edited and git reports as modified is listed", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "src/a.ts");
  const r = changed(home, repo);
  assert.deepEqual(
    [r.status, r.stdout],
    [0, `Changed this session:\n- src/a.ts (modified)\n${UNVERIFIED}`],
    r.stderr
  );
});

// Catches: a file that is already in a commit being offered for the next one.
test("a session file that was committed since is not listed", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "README.md");
  commit(repo);
  assert.deepEqual(
    [changed(home, repo).status, changed(home, repo).stdout],
    [0, "Changed: none\n"]
  );
});

test("a new untracked session file is listed as new, and a deleted one as deleted", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "notes/new.md");
  rmSync(edit(home, repo, "src/a.ts"));
  assert.equal(
    changed(home, repo).stdout,
    `Changed this session:\n- notes/new.md (new)\n- src/a.ts (deleted)\n${UNVERIFIED}`
  );
});

// Catches: /ad:git committing a file this session never touched.
test("a dirty file the session did not edit is in the also-changed group and not in the first", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "README.md");
  write(nodePath.join(repo, "src", "a.ts"), "someone else changed this\n");
  write(nodePath.join(repo, "package-lock.json"), "{}\n");
  assert.equal(
    changed(home, repo).stdout,
    [
      "Changed this session:",
      "- README.md (new)",
      "Also changed in this worktree, not by this session's edit tools:",
      "- package-lock.json (new)",
      "- src/a.ts (modified)",
      "",
    ].join("\n")
  );
});

// Catches: a file from another worktree's session listed here.
test("a session path in another worktree is not listed", () => {
  const home = tmp();
  const repo = gitRepo();
  const other = gitRepo();
  edit(home, other, "README.md");
  assert.equal(changed(home, repo).stdout, "Changed: none\n");
  assert.equal(
    changed(home, other).stdout,
    "Changed this session:\n- README.md (new)\n"
  );
});

test("an untracked session file under docs/design is in the design group", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "docs/design/2026-12-14-cache-design.md");
  edit(home, repo, "docs/guide.md");
  assert.equal(
    changed(home, repo).stdout,
    [
      "Changed this session:",
      "- docs/guide.md (new)",
      "Design docs written this session, not staged unless named:",
      "- docs/design/2026-12-14-cache-design.md",
      "",
    ].join("\n")
  );
});

// A design doc that is already tracked was named before: a change to it is staged like any other file.
test("a tracked design doc the session revised is in the first group", () => {
  const home = tmp();
  const repo = gitRepo();
  write(nodePath.join(repo, "docs", "design", "old-design.md"), "v1\n");
  commit(repo);
  edit(home, repo, "docs/design/old-design.md", "v2\n");
  assert.equal(
    changed(home, repo).stdout,
    "Changed this session:\n- docs/design/old-design.md (modified)\n"
  );
});

test("designDir in .agenticdaddy.json moves the design group", () => {
  const home = tmp();
  const repo = gitRepo();
  write(
    nodePath.join(repo, ".agenticdaddy.json"),
    JSON.stringify({ designDir: "claudedocs/design/" })
  );
  commit(repo);
  edit(home, repo, "claudedocs/design/x-design.md");
  edit(home, repo, "docs/design/y-design.md");
  assert.equal(
    changed(home, repo).stdout,
    [
      "Changed this session:",
      "- docs/design/y-design.md (new)",
      "Design docs written this session, not staged unless named:",
      "- claudedocs/design/x-design.md",
      "",
    ].join("\n")
  );
});

// Catches: a designDir that points out of the repo making every session file a "design doc" that is never staged.
test("a designDir that is absolute or leaves the repo is ignored", () => {
  for (const designDir of ["/", "..", "../x", "", 7]) {
    const home = tmp();
    const repo = gitRepo();
    write(
      nodePath.join(repo, ".agenticdaddy.json"),
      JSON.stringify({ designDir })
    );
    commit(repo);
    edit(home, repo, "docs/design/y-design.md");
    edit(home, repo, "notes.md");
    assert.equal(
      changed(home, repo).stdout,
      "Changed this session:\n- notes.md (new)\nDesign docs written this session, not staged unless named:\n- docs/design/y-design.md\n",
      JSON.stringify(designDir)
    );
  }
});

test("--stage stages exactly the first group", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "src/a.ts");
  edit(home, repo, "notes/n.md");
  edit(home, repo, "docs/design/d-design.md");
  write(nodePath.join(repo, "b.txt"), "not this session\n");
  const r = changed(home, repo, ["--stage"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(staged(repo), ["notes/n.md", "src/a.ts"]);
  assert.equal(
    r.stdout,
    [
      "Staged:",
      "- notes/n.md",
      "- src/a.ts",
      "Left out:",
      "- docs/design/d-design.md (a design doc: staged only when named)",
      "- b.txt (not changed by this session's edit tools)",
      "",
    ].join("\n")
  );
});

// Catches: a path with a space staged as two paths.
test("--stage with a path that has a space stages that one file", () => {
  const home = tmp();
  const repo = gitRepo();
  write(nodePath.join(repo, "my"), "x\n");
  write(nodePath.join(repo, "notes.md"), "x\n");
  commit(repo);
  write(nodePath.join(repo, "my"), "dirty\n");
  write(nodePath.join(repo, "notes.md"), "dirty\n");
  edit(home, repo, "docs/my notes.md");
  assert.equal(changed(home, repo, ["--stage"]).status, 0);
  assert.deepEqual(staged(repo), ["docs/my notes.md"]);
});

// Catches: a session file with * in its name staging other files that match it. git reads each argument as a pattern.
test("--stage of a deleted session file named file*.txt does not stage a modified file-other.txt the session never edited", () => {
  const home = tmp();
  const repo = gitRepo();
  write(nodePath.join(repo, "file*.txt"), "star\n");
  write(nodePath.join(repo, "file-other.txt"), "other\n");
  commit(repo);
  rmSync(edit(home, repo, "file*.txt"));
  write(nodePath.join(repo, "file-other.txt"), "changed by someone else\n");
  const r = changed(home, repo, ["--stage"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(staged(repo), ["file*.txt"]);
});

test("--stage with a named design doc stages it, and a named file from the also-changed group too", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "notes.md");
  edit(home, repo, "docs/design/d-design.md");
  write(nodePath.join(repo, "package-lock.json"), "{}\n");
  write(nodePath.join(repo, "unrelated.txt"), "x\n");
  const r = changed(home, repo, [
    "--stage",
    "docs/design/d-design.md",
    nodePath.join(repo, "package-lock.json"),
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(staged(repo), [
    "docs/design/d-design.md",
    "notes.md",
    "package-lock.json",
  ]);
  assert.ok(
    r.stdout.endsWith(
      "Left out:\n- unrelated.txt (not changed by this session's edit tools)\n"
    ),
    r.stdout
  );
});

test("--stage with a path outside the worktree, or one git does not report as changed, exits 1 and the index is unchanged", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "notes.md");
  const outside = write(nodePath.join(tmp(), "elsewhere.md"), "x\n");
  for (const [path, why] of [
    [outside, /outside this worktree/u],
    ["../x.md", /outside this worktree/u],
    ["src/a.ts", /not a path git reports as changed/u],
    ["nope.md", /not a path git reports as changed/u],
  ] as const) {
    const r = changed(home, repo, ["--stage", path]);
    assert.equal(r.status, 1, path);
    assert.match(r.stderr, why);
    assert.equal(r.stdout, "");
    assert.deepEqual(staged(repo), [], path);
  }
});

test("--stage with nothing to stage exits 1", () => {
  const home = tmp();
  const repo = gitRepo();
  write(nodePath.join(repo, "b.txt"), "not this session\n");
  edit(home, repo, "docs/design/d-design.md");
  const r = changed(home, repo, ["--stage"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Nothing to stage/u);
  assert.deepEqual(staged(repo), []);
  assert.equal(
    changed(home, tmp(), ["--stage"]).status,
    1,
    "outside a git repo"
  );
});

// A commit takes the whole index. The command can only say what was in it before.
test("a file staged before the command is named in the already-staged group", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "notes.md");
  write(nodePath.join(repo, "b.txt"), "staged by the person\n");
  write(nodePath.join(repo, "src", "a.ts"), "staged, then changed again\n");
  git(repo, "add", "b.txt", "src/a.ts");
  write(nodePath.join(repo, "src", "a.ts"), "changed again\n");
  assert.equal(
    changed(home, repo).stdout,
    [
      "Changed this session:",
      "- notes.md (new)",
      "Also changed in this worktree, not by this session's edit tools:",
      "- src/a.ts (modified)",
      "Already staged before this command:",
      "- b.txt",
      "- src/a.ts",
      "",
    ].join("\n")
  );
});

// Review focus of T3: a rename shows in git's output as two paths. The new one is listed and staged.
test("a session file moved with git mv is listed under its new path, and --stage keeps the rename", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "src/a.ts", "export const a = 1;\n// a comment\n");
  git(repo, "mv", "src/a.ts", "src/b.ts");
  // git mv stages the rename, so the new path is also in the already-staged group.
  assert.equal(
    changed(home, repo).stdout,
    `Changed this session:\n- src/b.ts (renamed from src/a.ts)\nAlready staged before this command:\n- src/b.ts (also changed this session)\n${UNVERIFIED}`
  );
  assert.equal(changed(home, repo, ["--stage"]).status, 0);
  assert.deepEqual(staged(repo), ["src/a.ts", "src/b.ts"]);
});

test("the session's checks are printed with their exit codes, and the unverified line appears only when the state says so", () => {
  const home = tmp();
  const repo = gitRepo();
  const bash = (command: string, exit: number) =>
    exit === 0
      ? dispatch(
          "PostToolUse",
          {
            ...bashOk,
            session_id: SESSION,
            cwd: repo,
            tool_input: { command },
          },
          home
        )
      : dispatch(
          "PostToolUseFailure",
          {
            ...bashFail,
            session_id: SESSION,
            cwd: repo,
            tool_input: { command },
            error: `Exit code ${exit}`,
          },
          home
        );
  edit(home, repo, "src/a.ts");
  bash("npm test", 1);
  assert.equal(
    changed(home, repo).stdout,
    `Changed this session:\n- src/a.ts (modified)\nChecks this session:\n- \`npm test\` exit 1\n${UNVERIFIED}`
  );
  bash("npm test", 0);
  assert.equal(
    changed(home, repo).stdout,
    "Changed this session:\n- src/a.ts (modified)\nChecks this session:\n- `npm test` exit 1\n- `npm test` exit 0\n"
  );
});

// Catches: /ad:git opening with an error text in a session that has no state. The skill injects this command.
test("with no session id it prints Changed: none and exits 0", () => {
  const r = changed(tmp(), gitRepo(), [], { CLAUDE_CODE_SESSION_ID: "" });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "Changed: none\n", ""]);
});

test("outside a git repo it exits 0", () => {
  const dir = tmp();
  mkdirSync(nodePath.join(dir, "plain"));
  const r = changed(tmp(), nodePath.join(dir, "plain"));
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "Changed: none\n", ""]);
});

test("a path without --stage, or an unknown option, is a usage error", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "notes.md");
  assert.equal(changed(home, repo, ["notes.md"]).status, 2);
  assert.equal(changed(home, repo, ["--all"]).status, 2);
  assert.deepEqual(staged(repo), []);
});

// 300 new files. Each line is "- notes/nNNN.md (new)", and the heading is one more line: 301 lines in all.
test("the output is capped at 4,000 characters, with a count of what was cut", () => {
  const home = tmp();
  const repo = gitRepo();
  for (let i = 0; i < 300; i += 1) {
    edit(home, repo, `notes/n${String(i).padStart(3, "0")}.md`);
  }
  const out = changed(home, repo).stdout;
  assert.ok(out.length <= 4000, `${out.length} characters`);
  const lines = out.trimEnd().split("\n");
  const cut = Number(
    must(lines.at(-1), "the last line").match(
      /^\[cut: (?<count>\d+) more lines\. Run git status for the rest\.\]$/u
    )?.[1]
  );
  assert.equal(lines.length - 1 + cut, 301, lines.at(-1));
  assert.equal(lines[1], "- notes/n000.md (new)");
});

// macOS: /tmp is a link to /private/tmp. The edit tool may name a file through the link while the shell's folder is the real one.
// Catches: a session file missing from the list because its path was written through a symlinked folder.
test("a session path written through a symlinked folder is still this worktree's file", () => {
  const home = tmp();
  const repo = gitRepo();
  const link = nodePath.join(tmp(), "link");
  symlinkSync(repo, link);
  write(nodePath.join(repo, "notes.md"), "x\n");
  const viaLink = {
    ...editEvent,
    session_id: SESSION,
    cwd: link,
    tool_input: {
      ...editEvent.tool_input,
      file_path: nodePath.join(link, "notes.md"),
    },
  };
  assert.equal(dispatch("PostToolUse", viaLink, home).status, 0);
  assert.equal(
    changed(home, repo).stdout,
    "Changed this session:\n- notes.md (new)\n"
  );
  assert.equal(changed(home, link, ["--stage"]).status, 0);
  assert.deepEqual(staged(repo), ["notes.md"]);
});

// Review of the PR, round 1. Rules 5 and 6 of the git skill act on these two warnings, and git status can't say whether a check passed.
// Catches: a long file list pushing the already-staged group and the unverified line past the cap.
test("with more files than fit the cap, the already-staged group and the unverified line are still printed", () => {
  const home = tmp();
  const repo = gitRepo();
  for (let i = 0; i < 220; i += 1) {
    edit(home, repo, `notes/n${String(i).padStart(3, "0")}.md`);
  }
  edit(home, repo, "src/a.ts");
  write(nodePath.join(repo, "b.txt"), "staged by the person\n");
  write(nodePath.join(repo, "design-notes.txt"), "not this session\n");
  git(repo, "add", "b.txt");
  const out = changed(home, repo).stdout;
  assert.ok(out.length <= 4000, `${out.length} characters`);
  assert.ok(
    out.includes(
      "\nAlso changed in this worktree, not by this session's edit tools:\n- design-notes.txt (new)\n"
    ),
    out.slice(-600)
  );
  assert.ok(
    out.includes("\nAlready staged before this command:\n- b.txt\n"),
    out.slice(-600)
  );
  assert.ok(out.includes(`\n${UNVERIFIED}`), out.slice(-600));
  assert.match(
    out,
    /\n\[cut: \d+ more lines\. Run git status for the rest\.\]\n$/u
  );
});

// Review of the PR, round 1: the fact behind rule 7 of the git skill. /ad:design tells the person to type /ad:git <path>.
test("in a session that wrote only a design doc, --stage with the doc named stages it", () => {
  const home = tmp();
  const repo = gitRepo();
  edit(home, repo, "docs/design/d-design.md");
  assert.equal(
    changed(home, repo).stdout,
    "Changed: none\nDesign docs written this session, not staged unless named:\n- docs/design/d-design.md\n"
  );
  const r = changed(home, repo, ["--stage", "docs/design/d-design.md"]);
  assert.deepEqual(
    [r.status, r.stdout],
    [0, "Staged:\n- docs/design/d-design.md\n"],
    r.stderr
  );
  assert.deepEqual(staged(repo), ["docs/design/d-design.md"]);
});

// Review of the PR, round 2. Catches: the person's own staged change to a file going into the commit with no warning, because the session edited the same file afterwards.
test("a file the person staged and the session then edited is in the first group and in the already-staged group", () => {
  const home = tmp();
  const repo = gitRepo();
  write(nodePath.join(repo, "README.md"), "v1\n");
  commit(repo);
  write(
    nodePath.join(repo, "README.md"),
    "the person changed and staged this\n"
  );
  git(repo, "add", "README.md");
  edit(
    home,
    repo,
    "README.md",
    "the person changed and staged this\nthe session added this\n"
  );
  edit(home, repo, "notes.md");
  assert.equal(
    changed(home, repo).stdout,
    [
      "Changed this session:",
      "- README.md (modified)",
      "- notes.md (new)",
      "Already staged before this command:",
      "- README.md (also changed this session)",
      "",
    ].join("\n")
  );
});

// --- phase 4, T3 (question 1, answer A): memory files show in git status, and this command never lists or stages one ---

// A repo with a .serena folder: a handoff and a note the plugin wrote, and one memory a person wrote.
const repoWithMemories = async (home: string) => {
  const repo = gitRepo();
  write(
    nodePath.join(repo, ".serena", "memories", "MASTER_CONTEXT.md"),
    "a person wrote this\n"
  );
  const m = await memory({ cwd: repo, env: { HOME: home } });
  await m.save({ scope: "project", key: "ad/handoff", text: "handoff\n" });
  await m.save({ scope: "project", key: "ad/notes/vpn", text: "note\n" });
  return repo;
};
const ALSO =
  "Also changed in this worktree, not by this session's edit tools:\n";

// Catches: /ad:git offering a handoff or a note for a commit in a team's repo.
test("the plugin's memory files show in git status, and changed lists them in no group", async () => {
  const home = tmp();
  const repo = await repoWithMemories(home);
  const untracked = git(repo, "status", "--porcelain", "--untracked-files=all")
    .split("\n")
    .filter(Boolean);
  assert.deepEqual(untracked, [
    "?? .serena/memories/MASTER_CONTEXT.md",
    "?? .serena/memories/ad/handoff.md",
    "?? .serena/memories/ad/notes/vpn.md",
  ]);
  assert.equal(
    changed(home, repo).stdout,
    `Changed: none\n${ALSO}- .serena/memories/MASTER_CONTEXT.md (new)\n`
  );
  edit(home, repo, "src/a.ts");
  assert.equal(
    changed(home, repo).stdout,
    `Changed this session:\n- src/a.ts (modified)\n${ALSO}- .serena/memories/MASTER_CONTEXT.md (new)\n${UNVERIFIED}`
  );
});

test("--stage stages the session's file and no memory file", async () => {
  const home = tmp();
  const repo = await repoWithMemories(home);
  edit(home, repo, "src/a.ts");
  const r = changed(home, repo, ["--stage"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(staged(repo), ["src/a.ts"]);
  assert.equal(r.stdout.includes("memories/ad"), false, r.stdout);
});

test("--stage with a memory file named exits 1 and stages nothing", async () => {
  const home = tmp();
  const repo = await repoWithMemories(home);
  edit(home, repo, "src/a.ts");
  const r = changed(home, repo, ["--stage", ".serena/memories/ad/handoff.md"]);
  assert.deepEqual([r.status, r.stdout], [1, ""]);
  assert.match(r.stderr, /memory file.*Nothing was staged/u);
  assert.deepEqual(staged(repo), []);
});

// The model can write a file there with its own edit tool. It is still a memory file.
test("a memory file this session's edit tool wrote is not listed and not staged", async () => {
  const home = tmp();
  const repo = await repoWithMemories(home);
  edit(home, repo, ".serena/memories/ad/notes/by-hand.md");
  edit(home, repo, ".serena/memories/MASTER_CONTEXT.md");
  assert.equal(
    changed(home, repo).stdout,
    "Changed this session:\n- .serena/memories/MASTER_CONTEXT.md (new)\n"
  );
  changed(home, repo, ["--stage"]);
  assert.deepEqual(staged(repo), [".serena/memories/MASTER_CONTEXT.md"]);
});

// With no .serena the memories are outside the repo, so a folder of that name in the repo is the person's.
test("in a repo with no Serena folder, nothing is left out", () => {
  const home = tmp();
  const repo = gitRepo();
  write(
    nodePath.join(repo, "ad", "notes.md"),
    "a folder of the person's named ad\n"
  );
  assert.equal(
    changed(home, repo).stdout,
    `Changed: none\n${ALSO}- ad/notes.md (new)\n`
  );
});

// Catches: a memory file a person staged being hidden from the warning, so a commit takes it without anyone being told.
test("a memory file a person already staged is named in the already-staged group, and --stage still adds none", async () => {
  const home = tmp();
  const repo = await repoWithMemories(home);
  git(repo, "add", ".serena/memories/ad/handoff.md");
  edit(home, repo, "src/a.ts");
  assert.equal(
    changed(home, repo).stdout,
    `Changed this session:\n- src/a.ts (modified)\n${ALSO}- .serena/memories/MASTER_CONTEXT.md (new)\nAlready staged before this command:\n- .serena/memories/ad/handoff.md\n${UNVERIFIED}`
  );
  // Changed after it was staged: still only in the already-staged group.
  write(
    nodePath.join(repo, ".serena", "memories", "ad", "handoff.md"),
    "a newer handoff\n"
  );
  assert.equal(
    changed(home, repo).stdout.includes(
      "- .serena/memories/ad/handoff.md (modified)"
    ),
    false
  );
  assert.equal(changed(home, repo, ["--stage"]).status, 0);
  assert.deepEqual(staged(repo), [
    ".serena/memories/ad/handoff.md",
    "src/a.ts",
  ]);
  assert.equal(
    git(repo, "diff", "--cached", ".serena/memories/ad/handoff.md").includes(
      "a newer handoff"
    ),
    false,
    "the newer text was not staged"
  );
});

// Catches: the secret in a state written before the command of a check was masked, printed into the session.
test("a check from an older state is printed without its secret", () => {
  const [home, repo] = [tmp(), gitRepo()];
  writeState(home, {
    checks: [{ command: "npm test --token correcthorse", exit: 0 }],
  });
  const { stdout } = changed(home, repo);
  assert.ok(stdout.includes("- `npm test --token [masked]` exit 0"), stdout);
});
