// The settings and helpers that load.test.ts and load-2.test.ts share. Moved here, as they were,
// when the tests were split in two.
import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import path from "node:path";

import { buildRecord } from "../hooks/lib/record.ts";
import { dispatch, fixture, gitRepo, tmp, write, SESSION } from "./helpers.ts";
import type { Vars } from "./helpers.ts";

export const start = fixture("SessionStart/startup.json");

export const stopEvent = fixture("Stop/stop.json");

export const repo = gitRepo();

export const project = path.basename(repo);

export const load = (
  home: string,
  {
    source = "startup",
    cwd = repo,
    extra = {},
  }: { source?: string; cwd?: string; extra?: Vars } = {}
) => {
  const r = dispatch(
    "SessionStart",
    { ...start, session_id: SESSION, cwd, source },
    home,
    extra
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

export const record = (
  home: string,
  {
    session = "earlier",
    worktree = repo,
    lastMessage = "Landed: use the files backend.",
    ageSeconds = 60,
    proj = project,
    prompts = ["/sc:implement the thing"],
  } = {}
) => {
  const text = buildRecord({
    session,
    kind: "attended",
    project: proj,
    worktree,
    branch: "main",
    start: "2026-12-09T10:00:00.000Z",
    end: "2026-12-09T11:00:00.000Z",
    prompts,
    lastMessage,
  });
  const file = write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "sessions",
      proj,
      `2026-12-09-${session}.md`
    ),
    text
  );
  const when = new Date(Date.now() - ageSeconds * 1000);
  utimesSync(file, when, when);
  return file;
};

export const pluginRootWithSkills = () => {
  const root = tmp();
  write(
    path.join(root, "skills", "task", "SKILL.md"),
    "---\nname: task\ndescription: Use when one described job should be done end to end.\n---\nbody\n"
  );
  write(
    path.join(root, "skills", "brainstorm", "SKILL.md"),
    "---\nname: brainstorm\ndescription: Use when something needs thinking through before any change.\n---\nbody\n"
  );
  write(path.join(root, "hooks", "project-context.json"), "[]");
  return root;
};

export const repoWithHandoff = (text: string) => {
  const own = gitRepo();
  write(
    path.join(own, ".serena", "memories", "ad", "handoff", "main.md"),
    text
  );
  write(
    path.join(own, ".serena", "memories", "MASTER_CONTEXT.md"),
    "BODY-OF-MASTER-CONTEXT must not be printed"
  );
  return own;
};

export const promptLine = (i: number) =>
  JSON.stringify({
    type: "user",
    timestamp: "2026-12-10T10:00:00.000Z",
    message: { role: "user", content: `prompt ${i} ${"q".repeat(300)}` },
  });
