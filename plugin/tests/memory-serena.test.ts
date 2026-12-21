import assert from "node:assert/strict";
import { existsSync, readFileSync, chmodSync, mkdirSync } from "node:fs";
import path from "node:path";
// What only the Serena backend promises (plugin spec 8.2): where files land, and what it must never write.
import test from "node:test";

import { memory } from "../memory/index.ts";
import { gitRepo, git, tmp, write, snapshot } from "./helpers.ts";

const open = async ({ serenaFolder }: { serenaFolder: boolean }) => {
  const home = tmp();
  const repo = gitRepo();
  if (serenaFolder) {
    write(
      path.join(repo, ".serena", "memories", "MASTER_CONTEXT.md"),
      "# Master context\nThe billing service owns invoices.\n"
    );
  }
  return {
    home,
    repo,
    m: await memory({ cwd: path.join(repo, "src"), env: { HOME: home } }),
  };
};

test("with .serena/, a save lands in .serena/memories/ad/", async () => {
  const { repo, home, m } = await open({ serenaFolder: true });
  await m.save({ scope: "project", key: "ad/handoff", text: "handoff text" });
  assert.equal(
    readFileSync(
      path.join(repo, ".serena", "memories", "ad", "handoff.md"),
      "utf-8"
    ),
    "handoff text"
  );
  assert.equal(
    existsSync(path.join(home, ".serena")),
    false,
    "nothing goes to the global store"
  );
});

// Catches: the plugin creating untracked files in someone else's repo.
test("without .serena/, a save lands in the global ad/projects/<project>/ and no .serena/ appears", async () => {
  const { repo, home, m } = await open({ serenaFolder: false });
  await m.save({ scope: "project", key: "ad/notes/x", text: "note text" });
  assert.equal(
    readFileSync(
      path.join(
        home,
        ".serena",
        "memories",
        "global",
        "ad",
        "projects",
        path.basename(repo),
        "notes",
        "x.md"
      ),
      "utf-8"
    ),
    "note text"
  );
  assert.equal(existsSync(path.join(repo, ".serena")), false);
  assert.equal(
    await m.load({ scope: "project", key: "ad/notes/x" }),
    "note text"
  );
});

test("global scope lands in ~/.serena/memories/global/ad/", async () => {
  const { home, m } = await open({ serenaFolder: true });
  await m.save({ scope: "global", key: "ad/notes/g", text: "global note" });
  assert.equal(
    readFileSync(
      path.join(home, ".serena", "memories", "global", "ad", "notes", "g.md"),
      "utf-8"
    ),
    "global note"
  );
});

// A handoff written by hand, straight to disk, is what the done-when check uses.
test("a memory file written by hand is loaded", async () => {
  const { repo, m } = await open({ serenaFolder: true });
  write(
    path.join(repo, ".serena", "memories", "ad", "handoff.md"),
    "written by hand"
  );
  assert.equal(
    await m.load({ scope: "project", key: "ad/handoff" }),
    "written by hand"
  );
});

test("list and search include MASTER_CONTEXT.md, outside ad/", async () => {
  const { m } = await open({ serenaFolder: true });
  await m.save({ scope: "project", key: "ad/handoff", text: "x" });
  const listed = await m.list({ scope: "project" });
  assert.deepEqual(listed.map((e) => e.key).toSorted(), [
    "MASTER_CONTEXT",
    "ad/handoff",
  ]);
  const hits = await m.search({ words: ["invoices"], scope: "project" });
  assert.deepEqual(
    hits.map((h) => h.key),
    ["MASTER_CONTEXT"]
  );
  assert.equal(
    await m.load({ scope: "project", key: "MASTER_CONTEXT" }),
    "# Master context\nThe billing service owns invoices.\n"
  );
});

// Catches: a write or a delete landing on a memory a person or sc:save wrote.
test("save and remove of a key outside ad/ are refused", async () => {
  const { repo, m } = await open({ serenaFolder: true });
  for (const scope of ["project", "global"]) {
    // oxlint-disable-next-line no-await-in-loop -- one scope after another, as before
    await assert.rejects(
      // oxlint-disable-next-line require-await -- async, so a call that throws at once still makes a rejected promise, as before
      async () => m.save({ scope, key: "MASTER_CONTEXT", text: "overwritten" }),
      /ad\//u
    );
    // oxlint-disable-next-line no-await-in-loop -- one scope after another, as before
    await assert.rejects(
      // oxlint-disable-next-line require-await -- async, so a call that throws at once still makes a rejected promise, as before
      async () => m.save({ scope, key: "adx/handoff", text: "x" }),
      /ad\//u
    );
    // oxlint-disable-next-line no-await-in-loop -- one scope after another, as before
    await assert.rejects(
      // oxlint-disable-next-line require-await -- async, so a call that throws at once still makes a rejected promise, as before
      async () => m.remove({ scope, key: "MASTER_CONTEXT" }),
      /ad\//u
    );
  }
  assert.ok(
    readFileSync(
      path.join(repo, ".serena", "memories", "MASTER_CONTEXT.md"),
      "utf-8"
    ).startsWith("# Master context")
  );
});

test("a global key under ad/projects/ is refused, since that is where project memories fall back to", async () => {
  const { m } = await open({ serenaFolder: false });
  await assert.rejects(
    // oxlint-disable-next-line require-await -- async, so a call that throws at once still makes a rejected promise, as before
    async () =>
      m.save({ scope: "global", key: "ad/projects/other/handoff", text: "x" }),
    /key/u
  );
});

test("health is not ok when the folder can't be written", async (t) => {
  const { repo, m } = await open({ serenaFolder: true });
  const dir = path.join(repo, ".serena", "memories");
  chmodSync(dir, 0o555);
  t.after(() => chmodSync(dir, 0o755));
  const h = await m.health();
  assert.equal(h.ok, false);
  assert.ok(h.detail.includes(dir), h.detail);
});

// Catches: a linked worktree not seeing the handoff kept in the main checkout, and saves
// splitting one project's memory across two stores.
test("a linked worktree with no .serena of its own uses the main checkout's", async () => {
  const home = tmp();
  const repo = gitRepo();
  write(
    path.join(repo, ".serena", "memories", "ad", "handoff.md"),
    "handoff in the main checkout"
  );
  const linked = path.join(tmp(), "linked");
  git(repo, "worktree", "add", "-q", "-b", "feat/w", linked);
  const m = await memory({ cwd: linked, env: { HOME: home } });
  assert.equal(
    await m.load({ scope: "project", key: "ad/handoff" }),
    "handoff in the main checkout"
  );
  await m.save({
    scope: "project",
    key: "ad/notes/w",
    text: "from the worktree",
  });
  assert.equal(
    readFileSync(
      path.join(repo, ".serena", "memories", "ad", "notes", "w.md"),
      "utf-8"
    ),
    "from the worktree"
  );
  assert.equal(existsSync(path.join(linked, ".serena")), false);
  assert.equal(existsSync(path.join(home, ".serena")), false);
});

test("a linked worktree that has its own .serena uses its own", async () => {
  const repo = gitRepo();
  write(path.join(repo, ".serena", "memories", "ad", "handoff.md"), "main");
  const linked = path.join(tmp(), "linked");
  git(repo, "worktree", "add", "-q", "-b", "feat/w", linked);
  write(
    path.join(linked, ".serena", "memories", "ad", "handoff.md"),
    "worktree"
  );
  const m = await memory({ cwd: linked, env: { HOME: tmp() } });
  assert.equal(
    await m.load({ scope: "project", key: "ad/handoff" }),
    "worktree"
  );
});

// Serena's location template (serena_config.yml, project_serena_folder_location) can move the folder.
test("a changed project_serena_folder_location is followed", async () => {
  const home = tmp();
  const repo = gitRepo();
  const moved = path.join(home, "serena-data", path.basename(repo));
  write(
    path.join(home, ".serena", "serena_config.yml"),
    "gui_log_window: false\nproject_serena_folder_location: $HOME_PLACEHOLDER/serena-data/$projectFolderName\n".replace(
      "$HOME_PLACEHOLDER",
      home
    )
  );
  mkdirSync(moved, { recursive: true });
  const m = await memory({ cwd: repo, env: { HOME: home } });
  await m.save({ scope: "project", key: "ad/handoff", text: "moved" });
  assert.equal(
    readFileSync(path.join(moved, "memories", "ad", "handoff.md"), "utf-8"),
    "moved"
  );
  assert.equal(existsSync(path.join(repo, ".serena")), false);
});

// --- phase 4, T3 (question 1, answer A): the files show in git status, and the plugin writes nothing inside a .git folder ---

// Catches: the plugin adding an ignore line to .git/info/exclude, which Fontez ruled out.
test("a save in a repo with .serena writes nothing inside .git, and the file shows as untracked", async () => {
  const { repo, m } = await open({ serenaFolder: true });
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "the person tracks MASTER_CONTEXT");
  const before = snapshot(path.join(repo, ".git"));
  await m.save({ scope: "project", key: "ad/handoff", text: "handoff text" });
  await m.save({ scope: "project", key: "ad/notes/x", text: "note text" });
  await m.save({ scope: "global", key: "ad/notes/g", text: "global note" });
  assert.deepEqual(snapshot(path.join(repo, ".git")), before);
  assert.equal(
    git(repo, "status", "--porcelain", "--untracked-files=all"),
    "?? .serena/memories/ad/handoff.md\n?? .serena/memories/ad/notes/x.md\n"
  );
});

test("a save from a linked worktree writes nothing inside the shared .git folder", async () => {
  const repo = gitRepo();
  mkdirSync(path.join(repo, ".serena"));
  const linked = path.join(tmp(), "linked");
  git(repo, "worktree", "add", "-q", "-b", "feat/w", linked);
  const before = snapshot(path.join(repo, ".git"));
  const m = await memory({ cwd: linked, env: { HOME: tmp() } });
  await m.save({
    scope: "project",
    key: "ad/notes/w",
    text: "from the worktree",
  });
  assert.deepEqual(snapshot(path.join(repo, ".git")), before);
  assert.equal(
    git(linked, "status", "--porcelain"),
    "",
    "the file is in the main checkout, so the worktree stays clean"
  );
  assert.equal(
    git(repo, "status", "--porcelain", "--untracked-files=all"),
    "?? .serena/memories/ad/notes/w.md\n"
  );
});
