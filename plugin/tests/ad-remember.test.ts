// Tests for `ad.ts remember` (plugin spec 8.3). Phase 4 plan T1.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { memory } from "../memory/index.ts";
import { ad, folderOf, gitRepo, tmp, write, must } from "./helpers.ts";
import type { Vars } from "./helpers.ts";

const FILES: Vars = { AGENTICDADDY_MEMORY: "files" };
const TOKEN = "ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const TRAILER =
  /\n\nRemembered \d{4}-\d\d-\d\d, project (?<project>\S+), branch (?<branch>\S+)\.\n$/u;

const remember = (
  home: string,
  cwd: string,
  args: readonly string[],
  { input = "", extra = FILES }: { input?: string; extra?: Vars } = {}
) => ad(["remember", ...args], { home, cwd, input, extra });
const store = (home: string, cwd: string, name = "files") =>
  memory({ cwd, env: { HOME: home, AGENTICDADDY_MEMORY: name } });
const keys = async (home: string, cwd: string, scope: string) => {
  const backend = await store(home, cwd);
  const listed = await backend.list({ scope });
  return listed.map((entry) => entry.key).toSorted();
};

// Every file under a folder, as relative paths.
const files = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => path.join(folderOf(e), e.name).slice(dir.length + 1))
        .toSorted()
    : [];

test("remember writes ad/notes/<slug> in the project scope, and the text reads back", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  const r = remember(home, repo, ["the deploy script wants node 24"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(await keys(home, repo, "project"), [
    "ad/notes/the-deploy-script-wants-node-24",
  ]);
  const backend = await store(home, repo);
  const text = must(
    await backend.load({
      scope: "project",
      key: "ad/notes/the-deploy-script-wants-node-24",
    }),
    "the note"
  );
  assert.ok(
    text.startsWith("the deploy script wants node 24\n\nRemembered "),
    text
  );
  assert.deepEqual(must(text.match(TRAILER), "the trailer").slice(1), [
    path.basename(repo),
    "main",
  ]);
  // It says where the note went: the key, the scope and the backend.
  assert.match(
    r.stdout,
    /ad\/notes\/the-deploy-script-wants-node-24.*project.*files/u
  );
});

// Worked out by hand: the first six words are "The staging API needs the VPN,". Lower case, and
// each run of other characters is one dash: the-staging-api-needs-the-vpn.
test("the slug of 'The staging API needs the VPN, always!' is the-staging-api-needs-the-vpn", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  remember(home, repo, ["The staging API needs the VPN, always!"]);
  assert.deepEqual(await keys(home, repo, "project"), [
    "ad/notes/the-staging-api-needs-the-vpn",
  ]);
});

test("a slug is cut at 48 characters and does not end in a dash", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  // Six words of ten letters: 65 characters with the dashes. 48 characters end inside the fifth word.
  remember(home, repo, [
    "aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd eeeeeeeeee ffffffffff tail",
  ]);
  assert.deepEqual(await keys(home, repo, "project"), [
    "ad/notes/aaaaaaaaaa-bbbbbbbbbb-cccccccccc-dddddddddd-eeee",
  ]);
  remember(home, repo, [
    "aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd eee !!!! x",
  ]);
  const listed = await keys(home, repo, "project");
  assert.ok(
    listed.includes("ad/notes/aaaaaaaaaa-bbbbbbbbbb-cccccccccc-dddddddddd-eee")
  );
});

test("a text with no letter or digit gets note-<date>", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  assert.equal(remember(home, repo, ["?!? ..."]).status, 0);
  const listed = await keys(home, repo, "project");
  assert.match(
    must(listed[0], "the first key"),
    /^ad\/notes\/note-\d{4}-\d\d-\d\d$/u
  );
});

// Catches: a note that is not about this project landing in the project's store, or the other way round.
test("--global writes to the global scope and the project scope stays empty", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  assert.equal(
    remember(home, repo, ["--global", "prefer bun over npm"]).status,
    0
  );
  assert.deepEqual(await keys(home, repo, "global"), [
    "ad/notes/prefer-bun-over-npm",
  ]);
  assert.deepEqual(await keys(home, repo, "project"), []);
});

// Catches: a note written over an older note that starts with the same words.
test("a second note with the same first six words gets -2, and the first is unchanged", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  remember(home, repo, ["the staging API needs the VPN on mondays"]);
  const m = await store(home, repo);
  const first = await m.load({
    scope: "project",
    key: "ad/notes/the-staging-api-needs-the-vpn",
  });
  remember(home, repo, ["the staging API needs the VPN on fridays"]);
  remember(home, repo, ["the staging API needs the VPN on sundays"]);
  assert.deepEqual(await keys(home, repo, "project"), [
    "ad/notes/the-staging-api-needs-the-vpn",
    "ad/notes/the-staging-api-needs-the-vpn-2",
    "ad/notes/the-staging-api-needs-the-vpn-3",
  ]);
  assert.equal(
    await m.load({
      scope: "project",
      key: "ad/notes/the-staging-api-needs-the-vpn",
    }),
    first
  );
  const second = must(
    await m.load({
      scope: "project",
      key: "ad/notes/the-staging-api-needs-the-vpn-2",
    }),
    "the second note"
  );
  assert.ok(second.startsWith("the staging API needs the VPN on fridays\n"));
});

test("the same text twice leaves one note", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  remember(home, repo, ["the staging API needs the VPN"]);
  const r = remember(home, repo, ["the staging API needs the VPN"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /already kept/u);
  assert.deepEqual(await keys(home, repo, "project"), [
    "ad/notes/the-staging-api-needs-the-vpn",
  ]);
});

test("a GitHub token in the text is masked in the file", () => {
  const [home, repo] = [tmp(), gitRepo()];
  remember(home, repo, [`push with ${TOKEN} from the build box`]);
  const dir = path.join(home, ".claude", "agenticdaddy", "memory");
  assert.equal(
    readFileSync(
      path.join(
        dir,
        "projects",
        path.basename(repo),
        "ad",
        "notes",
        "push-with-masked-from-the-build.md"
      ),
      "utf-8"
    ).startsWith("push with [masked] from the build box\n"),
    true
  );
});

// Catches: a token reaching the note's name, which load prints at every session start.
test("a note whose first word is a token: no part of the token is in the key, in the file name, in the file or in what the command prints", () => {
  const [home, repo] = [tmp(), gitRepo()];
  const r = remember(home, repo, [`${TOKEN} is the deploy key`]);
  assert.equal(r.status, 0, r.stderr);
  const dir = path.join(home, ".claude", "agenticdaddy", "memory");
  const names = files(dir);
  assert.deepEqual(names, [
    path.join(
      "projects",
      path.basename(repo),
      "ad",
      "notes",
      "masked-is-the-deploy-key.md"
    ),
  ]);
  for (const part of ["ghp_", "AbCdEf", "abcdef", "0123456789"]) {
    assert.equal(
      names.join(" ").toLowerCase().includes(part.toLowerCase()),
      false,
      part
    );
    assert.equal(
      readFileSync(
        path.join(dir, must(names[0], "names[0]")),
        "utf-8"
      ).includes(part),
      false,
      part
    );
    assert.equal((r.stdout + r.stderr).includes(part), false, part);
  }
});

// Catches: a note of several lines saved as one line.
test("a text of three lines on standard input keeps its line breaks", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  const r = remember(home, repo, [], {
    input: "Deploy steps\n1. tag\n2. push the tag\n",
  });
  assert.equal(r.status, 0, r.stderr);
  const backend = await store(home, repo);
  const text = must(
    await backend.load({
      scope: "project",
      key: "ad/notes/deploy-steps-1-tag-2-push",
    }),
    "the note"
  );
  assert.ok(
    text.startsWith("Deploy steps\n1. tag\n2. push the tag\n\nRemembered "),
    text
  );
});

test("no text exits 2 and writes nothing", () => {
  const [home, repo] = [tmp(), gitRepo()];
  for (const [args, input] of [
    [[], ""],
    [["   "], ""],
    [[], " \n\n"],
    [["--global"], ""],
  ] as const) {
    const r = remember(home, repo, args, { input });
    assert.deepEqual(
      [r.status, r.stdout],
      [2, ""],
      JSON.stringify([args, input])
    );
  }
  assert.deepEqual(files(path.join(home, ".claude")), []);
});

test("a text of 4,001 characters exits 1 and writes nothing, and one of 4,000 is kept", () => {
  const [home, repo] = [tmp(), gitRepo()];
  const r = remember(home, repo, [], { input: `note ${"x".repeat(3996)}` });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /4,000/u);
  assert.deepEqual(files(path.join(home, ".claude")), []);
  assert.equal(
    remember(home, repo, [], { input: `note ${"x".repeat(3995)}` }).status,
    0
  );
});

test("it needs no session", () => {
  const [home, repo] = [tmp(), gitRepo()];
  assert.equal(
    remember(home, repo, ["works with no session"], {
      extra: { ...FILES, CLAUDE_CODE_SESSION_ID: "" },
    }).status,
    0
  );
});

test("Serena: in a repo with .serena the note is the file .serena/memories/ad/notes/<slug>.md", () => {
  const [home, repo] = [tmp(), gitRepo()];
  write(path.join(repo, ".serena", "project.yml"), "name: x\n");
  const r = remember(home, repo, ["the staging API needs the VPN"], {
    extra: {},
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /serena/u);
  assert.ok(
    readFileSync(
      path.join(
        repo,
        ".serena",
        "memories",
        "ad",
        "notes",
        "the-staging-api-needs-the-vpn.md"
      ),
      "utf-8"
    ).startsWith("the staging API needs the VPN\n")
  );
  assert.equal(existsSync(path.join(home, ".serena")), false);
});

// Catches: a write landing on a memory a person or sc:save wrote.
test("Serena: a memory outside ad/ is unchanged after a remember", () => {
  const [home, repo] = [tmp(), gitRepo()];
  const own = write(
    path.join(repo, ".serena", "memories", "the-staging-api-needs-the-vpn.md"),
    "written by a person\n"
  );
  const mine = write(
    path.join(repo, ".serena", "memories", "MASTER_CONTEXT.md"),
    "# Master context\n"
  );
  assert.equal(
    remember(home, repo, ["the staging API needs the VPN"], { extra: {} })
      .status,
    0
  );
  assert.deepEqual(
    [readFileSync(own, "utf-8"), readFileSync(mine, "utf-8")],
    ["written by a person\n", "# Master context\n"]
  );
  assert.deepEqual(files(path.join(repo, ".serena", "memories")), [
    "MASTER_CONTEXT.md",
    "ad/notes/the-staging-api-needs-the-vpn.md",
    "the-staging-api-needs-the-vpn.md",
  ]);
});
