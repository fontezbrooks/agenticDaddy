// Tests for `ad.ts index no | ask | due` and the look with a due mark (spec "Index on first run", F4,
// F9, F10): a person stops the first-run text for one repository and brings it back; a due mark
// brings the remap text, making the map removes it, and a branch without the mark's commit keeps it.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import { mapPlace } from "../hooks/lib/index-map.ts";
import type { MapPlace } from "../hooks/lib/index-map.ts";
import {
  SESSION,
  ad,
  dispatch,
  git,
  gitRepo,
  must,
  tmp,
  write,
} from "./helpers.ts";
import { TEMPLATE, commitAll, look } from "./skills-run.ts";

const REQUEST = "Fix the login bug in the sync service.";
const TODAY = new Date().toISOString().slice(0, 10);

const placeOf = (cwd: string, home: string): MapPlace =>
  must(mapPlace(cwd, { HOME: home }), "the map's place");

// What the rules add at a first prompt of `session`, or null.
const firstPrompt = (
  cwd: string,
  home: string,
  session: string
): string | null => {
  const r = dispatch(
    "UserPromptSubmit",
    {
      session_id: session,
      cwd,
      hook_event_name: "UserPromptSubmit",
      prompt: REQUEST,
    },
    home,
    { AGENTICDADDY_DISABLED: "enhance" }
  );
  assert.deepEqual([r.status, r.stderr], [0, ""]);
  return r.stdout === ""
    ? null
    : JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
};

const head = (cwd: string): string => git(cwd, "rev-parse", "HEAD").trim();

// A map in the skill's form, made from HEAD of `cwd` and read from package.json.
const mapOf = (cwd: string): string =>
  TEMPLATE.replace(/^# .*$/mu, "# tool: index")
    .replace(/^Commit: .*$/mu, `Commit: ${head(cwd)}`)
    .replace(/^<One to three sentences[^\n]*$/mu, "A small tool.")
    .replace(/(?<heading>^## Read from\n)[\s\S]*/mu, "$1- package.json\n");

const repoWithManifest = (): string => {
  const cwd = gitRepo();
  write(nodePath.join(cwd, "package.json"), "{}\n");
  commitAll(cwd);
  return cwd;
};

// Catches: a no that does not silence the hook, or an ask that does not bring it back.
test("F4: ad.ts index no stops the text for this repository, and ad.ts index ask brings it back", () => {
  const [cwd, home] = [gitRepo(), tmp()];
  const no = ad(["index", "no"], { cwd, home });
  assert.equal(no.status, 0, no.stderr);
  assert.ok(existsSync(placeOf(cwd, home).no));
  assert.equal(firstPrompt(cwd, home, SESSION), null);
  const ask = ad(["index", "ask"], { cwd, home });
  assert.equal(ask.status, 0, ask.stderr);
  assert.equal(existsSync(placeOf(cwd, home).no), false);
  assert.match(
    must(firstPrompt(cwd, home, "next-session"), "a text"),
    /\/ad:index first-run/u
  );
});

// Catches: a no or a mark written where no map can be, and a call with words it does not read.
test("no, ask and due refuse outside a repository; a wrong call exits 2", () => {
  for (const args of [["no"], ["ask"], ["due", "x"]]) {
    const r = ad(["index", ...args], { cwd: tmp(), home: tmp() });
    assert.equal(r.status, 1, args.join(" "));
  }
  for (const args of [["no", "x"], ["due"], ["due", " "], ["other"]]) {
    const r = ad(["index", ...args], { cwd: gitRepo(), home: tmp() });
    assert.equal(r.status, 2, args.join(" "));
  }
});

// Catches: a mark that names the worktree's commit where origin's default branch was meant, or a reason over several lines.
test("F9: ad.ts index due writes one line: today, origin's default branch commit, and the reason", () => {
  const [cwd, home] = [gitRepo(), tmp()];
  const r = ad(["index", "due", "pull request 41 merged"], { cwd, home });
  assert.equal(r.status, 0, r.stderr);
  const { due } = placeOf(cwd, home);
  assert.equal(
    readFileSync(due, "utf-8"),
    `${TODAY} ${head(cwd)} pull request 41 merged\n`
  );
  const base = head(cwd);
  git(cwd, "update-ref", "refs/remotes/origin/main", base);
  git(
    cwd,
    "symbolic-ref",
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/main"
  );
  write(nodePath.join(cwd, "b.txt"), "b\n");
  commitAll(cwd);
  ad(["index", "due", "two\nlines"], { cwd, home });
  assert.equal(readFileSync(due, "utf-8"), `${TODAY} ${base} two lines\n`);
});

// Catches: a mark that never brings the remap, or one that stays after the map was made.
test("F9: after due, a new session's first prompt gets the remap text, and ad.ts index save removes the mark", () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  assert.equal(
    ad(["index", "save"], { cwd, home, input: mapOf(cwd) }).status,
    0
  );
  assert.equal(firstPrompt(cwd, home, SESSION), null);
  ad(["index", "due", "pull request 41 merged"], { cwd, home });
  assert.equal(
    firstPrompt(cwd, home, "next-session"),
    "agenticDaddy: the map of this repository is due to be made again (pull request 41 merged). Before this request, run /ad:index first-run. Then do the request."
  );
  write(nodePath.join(cwd, "package.json"), '{"name":"x"}\n');
  commitAll(cwd);
  const saved = ad(["index", "save"], { cwd, home, input: mapOf(cwd) });
  assert.match(saved.stdout, /^State: fresh$/mu);
  assert.equal(existsSync(placeOf(cwd, home).due), false);
});

// Catches: a mark removed, or a map made, on a branch that does not hold the merge yet.
test("F10: a mark whose commit this branch does not hold: the look says due, not on this branch, and the mark stays", () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  ad(["index", "save"], { cwd, home, input: mapOf(cwd) });
  git(cwd, "checkout", "-q", "-b", "merged");
  write(nodePath.join(cwd, "c.txt"), "c\n");
  commitAll(cwd);
  const merged = head(cwd);
  git(cwd, "checkout", "-q", "main");
  const { due } = placeOf(cwd, home);
  write(due, `${TODAY} ${merged} pull request 7 merged\n`);
  assert.equal(look(cwd, home).state, "due, not on this branch");
  const saved = ad(["index", "save"], { cwd, home, input: mapOf(cwd) });
  assert.equal(saved.status, 0, saved.stderr);
  assert.ok(existsSync(due));
});

// Catches: a remap paid for a merge that changed no file the map was read from, or a mark that stays on a stale map.
test("F9: a merge that left the map fresh: the look removes the mark; a stale map keeps it", () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  ad(["index", "save"], { cwd, home, input: mapOf(cwd) });
  const { due } = placeOf(cwd, home);
  write(nodePath.join(cwd, "docs.md"), "docs\n");
  commitAll(cwd);
  write(due, `${TODAY} ${head(cwd)} pull request 8 merged\n`);
  assert.equal(look(cwd, home).state, "fresh");
  assert.equal(existsSync(due), false);
  write(nodePath.join(cwd, "package.json"), '{"name":"y"}\n');
  commitAll(cwd);
  write(due, `${TODAY} ${head(cwd)} pull request 9 merged\n`);
  assert.match(must(look(cwd, home).state, "a state"), /^stale\b/u);
  assert.ok(existsSync(due));
});

// Catches: a mark removed by a map whose commit line is no commit, or that line handed to git as an option.
test("F9: a save whose Commit line is no object id keeps the mark", () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  ad(["index", "due", "pull request 3 merged"], { cwd, home });
  const map = mapOf(cwd).replace(/^Commit: .*$/mu, "Commit: --output=x");
  assert.equal(ad(["index", "save"], { cwd, home, input: map }).status, 0);
  assert.ok(existsSync(placeOf(cwd, home).due));
  assert.equal(existsSync(nodePath.join(cwd, "x")), false);
});

// Catches: a save that removes the mark before it checks the saved map is usable, so a failed
// rebuild cancels the remap. Found on 8f61bfc by Codex.
test("F9: a save whose map is not usable keeps the mark and says so; a usable save then removes it", () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  ad(["index", "due", "pull request 5 merged"], { cwd, home });
  const { due } = placeOf(cwd, home);
  const broken = mapOf(cwd).replace(/^- package\.json$/mu, "- missing.json");
  const saved = ad(["index", "save"], { cwd, home, input: broken });
  assert.equal(saved.status, 0, saved.stderr);
  assert.ok(existsSync(due), "an unusable map keeps the mark");
  assert.match(
    saved.stdout,
    /^State: not usable: read from files that are not in its commit:$/mu
  );
  assert.match(
    saved.stdout,
    /^Kept the due mark: the saved map is not usable\.$/mu
  );
  const fixed = ad(["index", "save"], { cwd, home, input: mapOf(cwd) });
  assert.match(fixed.stdout, /^State: fresh$/mu);
  assert.doesNotMatch(fixed.stdout, /Kept the due mark/u);
  assert.equal(existsSync(due), false, "a usable map removes the mark");
});

// A Bash call `gh pr merge 41` that exited 0, through the dispatcher: the edits rule writes the mark.
const mergedInSession = (cwd: string, home: string): void => {
  const r = dispatch(
    "PostToolUse",
    {
      session_id: SESSION,
      cwd,
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      tool_input: { command: "gh pr merge 41 --squash" },
      tool_response: { stdout: "", stderr: "", interrupted: false },
    },
    home
  );
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
};

// origin's default branch, as a fetch after the merge leaves it.
const fetched = (cwd: string, commit: string): void => {
  git(cwd, "update-ref", "refs/remotes/origin/main", commit);
  git(
    cwd,
    "symbolic-ref",
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/main"
  );
};

// Catches: a mark from a merge in a session removed by a look before the merged code was fetched.
// Found on c551feb by Codex.
test("F9: a merge in a session keeps its mark until origin has moved past it, then the usual rules apply", () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  fetched(cwd, head(cwd));
  ad(["index", "save"], { cwd, home, input: mapOf(cwd) });
  mergedInSession(cwd, home);
  const { due } = placeOf(cwd, home);
  assert.equal(look(cwd, home).state, "fresh");
  assert.ok(existsSync(due), "the look before a fetch keeps the mark");
  ad(["index", "save"], { cwd, home, input: mapOf(cwd) });
  assert.ok(existsSync(due), "a save before a fetch keeps the mark");
  write(nodePath.join(cwd, "package.json"), '{"name":"merged"}\n');
  commitAll(cwd);
  fetched(cwd, head(cwd));
  assert.match(must(look(cwd, home).state, "a state"), /^stale\b/u);
  assert.equal(
    readFileSync(due, "utf-8"),
    `${TODAY} ${head(cwd)} pull request 41 merged\n`
  );
  ad(["index", "save"], { cwd, home, input: mapOf(cwd) });
  assert.equal(existsSync(due), false);
});

// Catches: a mark from a merge that touched no source of the map, kept for ever once fetched.
test("F9: once fetched, a merge in a session that left the map fresh loses its mark at the look", () => {
  const [cwd, home] = [repoWithManifest(), tmp()];
  fetched(cwd, head(cwd));
  ad(["index", "save"], { cwd, home, input: mapOf(cwd) });
  mergedInSession(cwd, home);
  write(nodePath.join(cwd, "docs.md"), "docs\n");
  commitAll(cwd);
  fetched(cwd, head(cwd));
  assert.equal(look(cwd, home).state, "fresh");
  assert.equal(existsSync(placeOf(cwd, home).due), false);
});
