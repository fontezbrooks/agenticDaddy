// Tests for `ad.ts memory` (plugin spec 8.1, 8.4): list, load and migrate. Phase 4 plan T2, T8, T9, T10.
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import { buildRecord } from "../hooks/lib/record.ts";
import { BACKENDS, mem, open } from "./ad-memory-run.ts";
import { ad, gitRepo, tmp, write, must } from "./helpers.ts";

// --- T2: list and load ---

test("list prints every key with a date, ad/ and not", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  write(
    nodePath.join(repo, ".serena", "memories", "MASTER_CONTEXT.md"),
    "# Master context\n"
  );
  const m = await open(home, repo, "serena");
  await m.save({ scope: "project", key: "ad/handoff", text: "x" });
  await m.save({ scope: "project", key: "ad/notes/vpn", text: "y" });
  const r = mem(home, repo, ["list"]);
  assert.equal(r.status, 0, r.stderr);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(
    r.stdout,
    `MASTER_CONTEXT  ${today}\nad/handoff  ${today}\nad/notes/vpn  ${today}\n`
  );
});

test("list with no memories prints Memory: none and exits 0", () => {
  for (const name of BACKENDS) {
    const r = mem(tmp(), gitRepo(), ["list"], { AGENTICDADDY_MEMORY: name });
    assert.deepEqual([r.status, r.stdout], [0, "Memory: none\n"], name);
  }
});

test("load prints the text, byte for byte", async () => {
  for (const name of BACKENDS) {
    const [home, repo] = [tmp(), gitRepo()];
    const text = "Line one\r\n\n  indented, no last line break: café \u{1F600}";
    // oxlint-disable-next-line no-await-in-loop -- each case seeds and checks its own stores before the next one starts
    const store = await open(home, repo, name);
    // oxlint-disable-next-line no-await-in-loop -- each case seeds and checks its own stores before the next one starts
    await store.save({ scope: "project", key: "ad/notes/x", text });
    const r = mem(home, repo, ["load", "ad/notes/x"], {
      AGENTICDADDY_MEMORY: name,
    });
    assert.deepEqual([r.status, r.stdout], [0, text], name);
  }
});

test("load of a text over 20,000 characters prints 20,000 and a line that says how much was cut", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  const store = await open(home, repo, "files");
  await store.save({
    scope: "project",
    key: "ad/notes/long",
    text: `${"a".repeat(20_000)}TAIL-OF-123-CHARACTERS${"b".repeat(101)}`,
  });
  const r = mem(home, repo, ["load", "ad/notes/long"], {
    AGENTICDADDY_MEMORY: "files",
  });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, `${"a".repeat(20_000)}\n[cut: 123 more characters]\n`);
});

// Catches: a missing memory read as an empty one, which the model would report as "the note is empty".
test("load of a key that does not exist exits 1, and an empty memory exits 0", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  const r = mem(home, repo, ["load", "ad/notes/none"], {
    AGENTICDADDY_MEMORY: "files",
  });
  assert.deepEqual([r.status, r.stdout], [1, ""]);
  assert.match(
    r.stderr,
    /^No memory named ad\/notes\/none in the project scope\.\n$/u
  );
  const store = await open(home, repo, "files");
  await store.save({ scope: "project", key: "ad/notes/empty", text: "" });
  assert.deepEqual(
    [
      mem(home, repo, ["load", "ad/notes/empty"], {
        AGENTICDADDY_MEMORY: "files",
      }).status,
    ],
    [0]
  );
});

// Catches: a key with .. reaching a file outside the memory folder.
test("load of ad/../../x exits 2", () => {
  const [home, repo] = [tmp(), gitRepo()];
  write(
    nodePath.join(
      home,
      ".claude",
      "agenticdaddy",
      "memory",
      "projects",
      "x.md"
    ),
    "OUTSIDE-THE-STORE"
  );
  for (const key of ["ad/../../x", "../x", "/etc/passwd"]) {
    const r = mem(home, repo, ["load", key], { AGENTICDADDY_MEMORY: "files" });
    assert.deepEqual([r.status, r.stdout], [2, ""], key);
  }
});

test("--global reads the global scope and not the project", async () => {
  const [home, repo] = [tmp(), gitRepo()];
  const m = await open(home, repo, "files");
  await m.save({ scope: "project", key: "ad/notes/p", text: "project text" });
  await m.save({ scope: "global", key: "ad/notes/g", text: "global text" });
  const files = { AGENTICDADDY_MEMORY: "files" };
  assert.equal(
    mem(home, repo, ["load", "ad/notes/g", "--global"], files).stdout,
    "global text"
  );
  assert.equal(
    mem(home, repo, ["load", "ad/notes/p", "--global"], files).status,
    1
  );
  assert.match(
    mem(home, repo, ["list", "--global"], files).stdout,
    /^ad\/notes\/g {2}\d{4}-\d\d-\d\d\n$/u
  );
});

test("memory with no subcommand, or an unknown one, exits 2 and names the three", () => {
  for (const args of [
    [],
    ["lst"],
    ["load"],
    ["load", "a", "b"],
    ["list", "extra"],
  ]) {
    const r = mem(tmp(), gitRepo(), args);
    assert.deepEqual([r.status, r.stdout], [2, ""], JSON.stringify(args));
    assert.match(r.stderr, /list.*load.*migrate/su);
  }
});

test("reading never makes a folder", () => {
  const [home, repo] = [tmp(), gitRepo()];
  mem(home, repo, ["list"]);
  mem(home, repo, ["load", "ad/handoff"]);
  mem(home, repo, ["list", "--global"], { AGENTICDADDY_MEMORY: "files" });
  assert.deepEqual(
    [
      existsSync(nodePath.join(home, ".claude")),
      existsSync(nodePath.join(home, ".serena")),
      existsSync(nodePath.join(repo, ".serena")),
    ],
    [false, false, false]
  );
});

// --- T8: --project, the store of another project ---

// A repo the plugin has seen: one session record names its worktree.
const seen = (home: string) => {
  const repo = gitRepo();
  const text = buildRecord({
    session: "s",
    kind: "attended",
    project: nodePath.basename(repo),
    worktree: repo,
    branch: "main",
    start: "2026-12-10T10:00:00.000Z",
    end: "2026-12-10T11:00:00.000Z",
    prompts: ["p"],
  });
  write(
    nodePath.join(
      home,
      ".claude",
      "agenticdaddy",
      "sessions",
      nodePath.basename(repo),
      "2026-12-10-s.md"
    ),
    text
  );
  return repo;
};

for (const name of BACKENDS) {
  const extra = { AGENTICDADDY_MEMORY: name };

  // Catches: a note that is found in another project and then can't be read.
  test(`${name}: the command a search in B printed for a note of A, run in B, prints A's note`, () => {
    const home = tmp();
    const [a, b] = [seen(home), seen(home)];
    assert.equal(
      ad(["remember", "The staging API needs the VPN."], {
        home,
        cwd: a,
        extra,
      }).status,
      0
    );
    const found = ad(["search", "vpn"], { home, cwd: b, extra }).stdout;
    const command = must(
      found.match(/^ {2}read it: ad\.ts (?<command>memory load .+)$/mu)?.[1],
      "the read-it line"
    );
    assert.equal(
      command,
      `memory load ad/notes/the-staging-api-needs-the-vpn --project ${nodePath.basename(a)}`
    );
    const r = ad(command.split(" "), { home, cwd: b, extra });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(
      r.stdout.startsWith("The staging API needs the VPN.\n\nRemembered "),
      r.stdout
    );
  });

  // Catches: this project's memory of the same name printed in place of the other project's.
  test(`${name}: when A and B each have ad/notes/x, memory load ad/notes/x --project A run in B prints A's text and not B's`, async () => {
    const home = tmp();
    const [a, b] = [seen(home), seen(home)];
    const store = await open(home, a, name);
    await store.save({
      scope: "project",
      key: "ad/notes/x",
      text: "the text of A",
    });
    const store2 = await open(home, b, name);
    await store2.save({
      scope: "project",
      key: "ad/notes/x",
      text: "the text of B",
    });
    assert.equal(
      mem(
        home,
        b,
        ["load", "ad/notes/x", "--project", nodePath.basename(a)],
        extra
      ).stdout,
      "the text of A"
    );
    assert.equal(
      mem(home, b, ["load", "ad/notes/x"], extra).stdout,
      "the text of B"
    );
    assert.equal(
      mem(
        home,
        b,
        ["load", "ad/notes/x", "--project", nodePath.basename(b)],
        extra
      ).stdout,
      "the text of B"
    );
  });

  test(`${name}: memory list --project A run in B lists A's keys`, async () => {
    const home = tmp();
    const [a, b] = [seen(home), seen(home)];
    const store = await open(home, a, name);
    await store.save({ scope: "project", key: "ad/notes/of-a", text: "x" });
    const store2 = await open(home, b, name);
    await store2.save({ scope: "project", key: "ad/notes/of-b", text: "x" });
    assert.match(
      mem(home, b, ["list", "--project", nodePath.basename(a)], extra).stdout,
      /^ad\/notes\/of-a {2}\d{4}-\d\d-\d\d\n$/u
    );
  });

  test(`${name}: --project with a name no record knows, or whose worktree is gone, exits 1, and with --global exits 2`, async () => {
    const home = tmp();
    const [a, b] = [seen(home), seen(home)];
    const store = await open(home, a, name);
    await store.save({
      scope: "project",
      key: "ad/notes/x",
      text: "the text of A",
    });
    const unknown = mem(
      home,
      b,
      ["load", "ad/notes/x", "--project", "no-such-project"],
      extra
    );
    assert.deepEqual([unknown.status, unknown.stdout], [1, ""]);
    assert.match(
      unknown.stderr,
      /^No session record names a project called no-such-project\.\n$/u
    );
    assert.equal(
      mem(home, b, ["list", "--project", "no-such-project"], extra).status,
      1
    );
    assert.equal(
      mem(
        home,
        b,
        ["load", "ad/notes/x", "--project", nodePath.basename(a), "--global"],
        extra
      ).status,
      2
    );
    rmSync(a, { recursive: true });
    const gone = mem(
      home,
      b,
      ["load", "ad/notes/x", "--project", nodePath.basename(a)],
      extra
    );
    assert.deepEqual([gone.status, gone.stdout], [1, ""]);
    assert.match(gone.stderr, /worktree.*gone/u);
  });
}
