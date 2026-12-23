// Tests for `ad.ts memory migrate` (plugin spec 8.4): the dry run and --apply. Phase 4 plan T9, T10.
// Part 2 of ad-memory.test.ts, split from it by moving whole tests.
import assert from "node:assert/strict";
import {
  existsSync,
  readFileSync,
  readdirSync,
  mkdirSync,
  chmodSync,
} from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import { BACKENDS, mem, open } from "./ad-memory-run.ts";
import { gitRepo, tmp, write, writeState, snapshot, must } from "./helpers.ts";
import type { Vars } from "./helpers.ts";

// --- T9: migrate, the dry run ---

// The source is `from`, seeded through the adapter. Each text holds a word that appears nowhere
// else, so a test can tell that no memory text was printed. One memory is a person's, outside ad/.
// Sizes, worked out by hand: "handoff UNIQUEALPHA\n" is 20 bytes, "vpn UNIQUEBETA" is 14, and
// "café UNIQUEGAMMA" is 16 characters and 17 bytes.
const WORDS = ["UNIQUEALPHA", "UNIQUEBETA", "UNIQUEGAMMA", "UNIQUEDELTA"];

const seeded = async (
  from = "files",
  {
    serenaFolder = true,
    repoName,
  }: { serenaFolder?: boolean; repoName?: string } = {}
) => {
  const home = tmp();
  const repo = repoName ? gitRepo(nodePath.join(tmp(), repoName)) : gitRepo();
  if (serenaFolder) {
    mkdirSync(nodePath.join(repo, ".serena"));
  }
  const source = await open(home, repo, from);
  await source.save({
    scope: "project",
    key: "ad/handoff",
    text: "handoff UNIQUEALPHA\n",
  });
  await source.save({
    scope: "project",
    key: "ad/notes/vpn",
    text: "vpn UNIQUEBETA",
  });
  await source.save({
    scope: "global",
    key: "ad/notes/everywhere",
    text: "café UNIQUEGAMMA",
  });
  const person =
    from === "files"
      ? nodePath.join(
          home,
          ".claude",
          "agenticdaddy",
          "memory",
          "projects",
          nodePath.basename(repo),
          "MASTER_CONTEXT.md"
        )
      : nodePath.join(repo, ".serena", "memories", "MASTER_CONTEXT.md");
  write(person, "a person wrote UNIQUEDELTA\n");
  return {
    home,
    repo,
    person,
    from,
    to: from === "files" ? "serena" : "files",
  };
};

// What seeded() gives back, as far as the helpers below read it.
interface Seeded {
  home: string;
  repo: string;
  from: string;
  to: string;
}

const migrate = (
  { home, repo, from }: Seeded,
  args: readonly string[],
  extra: Vars = {}
) =>
  mem(home, repo, ["migrate", ...args], {
    AGENTICDADDY_MEMORY: from,
    ...extra,
  });

const planId = (out: string) =>
  must(out.match(/^Plan id: (?<id>[0-9a-f]{12})$/mu)?.[1], "the plan id");

// The dry run, then --apply with the id it printed.
const applied = (s: Seeded, extra: Vars = {}) => {
  const dry = migrate(s, ["--to", s.to]);
  assert.equal(dry.status, 0, dry.stderr);
  return migrate(s, ["--to", s.to, "--apply", planId(dry.stdout)], extra);
};

const everything = ({ home, repo }: Seeded) => ({
  ...snapshot(home),
  ...snapshot(repo),
});

test("a dry run from files to serena lists each ad/ key as copy, with its size", async () => {
  const s = await seeded();
  const r = migrate(s, ["--to", "serena"]);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split("\n");
  assert.equal(
    lines[0],
    `Migrate agenticDaddy's memories: files -> serena, project ${nodePath.basename(s.repo)}`
  );
  assert.match(must(lines[1], "the second line"), /^Target: .* is writable/u);
  assert.deepEqual(lines.slice(2, 6), [
    "project  ad/handoff  20 bytes  copy",
    "project  ad/notes/vpn  14 bytes  copy",
    "global  ad/notes/everywhere  17 bytes  copy",
    "copy 3, same 0, differs 0",
  ]);
  // Catches: a person's own memory put on the list to copy.
  assert.equal(
    lines[6],
    "Passed over: 1 memory outside ad/. Not copied, not changed."
  );
  assert.equal(
    lines[8],
    `To copy what is listed: ad.ts memory migrate --to serena --apply ${planId(r.stdout)}`
  );
  assert.ok(r.stdout.endsWith("\nDry run. Nothing was written.\n"));
});

// Catches: a dry run that writes, or that makes a folder in the target.
test("every file under HOME and under the repo is byte for byte the same after a dry run", async () => {
  for (const from of BACKENDS) {
    // oxlint-disable-next-line no-await-in-loop -- each case seeds and checks its own stores before the next one starts
    const s = await seeded(from, { serenaFolder: from === "serena" });
    const before = everything(s);
    assert.equal(migrate(s, ["--to", s.to]).status, 0);
    assert.equal(migrate(s, ["--to", s.to, "--scope", "global"]).status, 0);
    assert.deepEqual(everything(s), before, from);
  }
});

test("a key the target already holds with the same text is same, and with another text it is differs", async () => {
  const s = await seeded();
  const target = await open(s.home, s.repo, "serena");
  await target.save({
    scope: "project",
    key: "ad/handoff",
    text: "handoff UNIQUEALPHA\n",
  });
  await target.save({
    scope: "project",
    key: "ad/notes/vpn",
    text: "vpn UNIQUEBETA and more",
  });
  const out = migrate(s, ["--to", "serena"]).stdout;
  assert.deepEqual(out.split("\n").slice(2, 6), [
    "project  ad/handoff  20 bytes  same",
    "project  ad/notes/vpn  14 bytes  differs",
    "global  ad/notes/everywhere  17 bytes  copy",
    "copy 1, same 1, differs 1",
  ]);
});

// The output with its random parts taken out: the plan id, a hash, and the temporary folders.
// Any of them may hold "caf" by chance. A memory's text stays in.
const masked = (
  r: { stdout: string; stderr: string },
  { home, repo }: Seeded,
  id: string
) =>
  (r.stdout + r.stderr)
    .replaceAll(id, "<plan id>")
    .replaceAll(repo, "<repo>")
    .replaceAll(home, "<home>");

// Catches: a memory's text printed into the conversation.
// The repo name is picked so that the plan id holds "caf": a check of the output as it is
// fails then, and this one must not.
test("the output holds no word of any memory's text, in a dry run and after --apply", async () => {
  const s = await seeded("files", { repoName: "project-549" });
  const dry = migrate(s, ["--to", "serena"]);
  const id = planId(dry.stdout);
  assert.ok(id.includes("caf"), `plan id ${id}: pick a repo name again`);
  const done = migrate(s, ["--to", "serena", "--apply", id]);
  assert.equal(done.status, 0, done.stderr);
  for (const word of [...WORDS, "handoff U", "caf"]) {
    for (const r of [dry, done]) {
      assert.equal(masked(r, s, id).includes(word), false, word);
    }
  }
});

// Catches: a typo in --to sending a copy of every memory to Serena, which is what an unknown setting means.
test("--to mem0 exits 2 and writes nothing, --to the backend in use exits 1, and no --to exits 2", async () => {
  const s = await seeded();
  const before = everything(s);
  for (const [args, status] of [
    [["--to", "mem0"], 2],
    [["--to", "../files"], 2],
    [["--to", "files"], 1],
    [[], 2],
    [["--to", "serena", "--scope", "team"], 2],
    [["--to", "serena", "extra"], 2],
  ] as const) {
    const r = migrate(s, args);
    assert.deepEqual([r.status, r.stdout], [status, ""], JSON.stringify(args));
  }
  assert.match(migrate(s, ["--to", "mem0"]).stderr, /mem0.*serena, files/su);
  assert.deepEqual(everything(s), before);
});

test("--scope global lists no project key, and --scope project no global one", async () => {
  const s = await seeded();
  const rows = (args: readonly string[]) =>
    migrate(s, ["--to", "serena", ...args])
      .stdout.split("\n")
      .filter((line) => / bytes {2}/u.test(line));
  assert.deepEqual(rows(["--scope", "global"]), [
    "global  ad/notes/everywhere  17 bytes  copy",
  ]);
  assert.deepEqual(rows(["--scope", "project"]), [
    "project  ad/handoff  20 bytes  copy",
    "project  ad/notes/vpn  14 bytes  copy",
  ]);
  // The command to copy keeps the scope.
  assert.match(
    migrate(s, ["--to", "serena", "--scope", "global"]).stdout,
    /^To copy what is listed: ad\.ts memory migrate --to serena --scope global --apply [0-9a-f]{12}$/mu
  );
});

test("the plan id is the same for two runs over the same stores, and changes when a source text changes", async () => {
  const s = await seeded();
  const first = planId(migrate(s, ["--to", "serena"]).stdout);
  assert.equal(planId(migrate(s, ["--to", "serena"]).stdout), first);
  const store = await open(s.home, s.repo, "files");
  await store.save({
    scope: "project",
    key: "ad/notes/vpn",
    text: "vpn UNIQUEBETB",
  });
  assert.notEqual(planId(migrate(s, ["--to", "serena"]).stdout), first);
});

test("another project's memories are not listed", async () => {
  const s = await seeded();
  const store = await open(s.home, gitRepo(), "files");
  await store.save({
    scope: "project",
    key: "ad/notes/of-another-project",
    text: "x",
  });
  assert.equal(
    migrate(s, ["--to", "serena"]).stdout.includes("of-another-project"),
    false
  );
});

// --- T10: migrate --apply ---

// Catches: the source changed by the run.
test("after --apply every file of the source store is byte for byte the same, and every key reads the same from the target", async () => {
  for (const from of BACKENDS) {
    // oxlint-disable-next-line no-await-in-loop -- each case seeds and checks its own stores before the next one starts
    const s = await seeded(from);
    const sourceDirs =
      from === "files"
        ? [nodePath.join(s.home, ".claude", "agenticdaddy", "memory")]
        : [nodePath.join(s.repo, ".serena"), nodePath.join(s.home, ".serena")];
    const before = sourceDirs.map(snapshot);
    const r = applied(s);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^copied 3, same 0, differs 0, failed 0$/mu);
    assert.deepEqual(sourceDirs.map(snapshot), before, from);
    // oxlint-disable-next-line no-await-in-loop -- each case seeds and checks its own stores before the next one starts
    const target = await open(s.home, s.repo, s.to);
    assert.equal(
      // oxlint-disable-next-line no-await-in-loop -- each case seeds and checks its own stores before the next one starts
      await target.load({ scope: "project", key: "ad/handoff" }),
      "handoff UNIQUEALPHA\n"
    );
    assert.equal(
      // oxlint-disable-next-line no-await-in-loop -- each case seeds and checks its own stores before the next one starts
      await target.load({ scope: "project", key: "ad/notes/vpn" }),
      "vpn UNIQUEBETA"
    );
    assert.equal(
      // oxlint-disable-next-line no-await-in-loop -- each case seeds and checks its own stores before the next one starts
      await target.load({ scope: "global", key: "ad/notes/everywhere" }),
      "café UNIQUEGAMMA"
    );
    // It says that nothing was removed, and how to change the setting.
    assert.match(
      r.stdout,
      new RegExp(
        `Nothing was removed or changed in ${from}\\..*AGENTICDADDY_MEMORY.*${s.to}`,
        "su"
      )
    );
  }
});

// Catches: a person's own Serena memory copied into a second store, or changed.
test("a memory outside ad/ in the Serena store is the same bytes after a run in each direction, and is not in the files store", async () => {
  const s = await seeded("serena");
  assert.equal(applied(s).status, 0);
  const back = { ...s, from: "files", to: "serena" };
  const store = await open(s.home, s.repo, "files");
  await store.save({
    scope: "project",
    key: "ad/notes/new-in-files",
    text: "added later",
  });
  assert.equal(applied(back).status, 0);
  assert.equal(readFileSync(s.person, "utf-8"), "a person wrote UNIQUEDELTA\n");
  const filesStore = nodePath.join(s.home, ".claude", "agenticdaddy", "memory");
  assert.equal(
    Object.keys(snapshot(filesStore)).some((path) =>
      path.includes("MASTER_CONTEXT")
    ),
    false
  );
  assert.equal(
    readFileSync(
      nodePath.join(
        s.repo,
        ".serena",
        "memories",
        "ad",
        "notes",
        "new-in-files.md"
      ),
      "utf-8"
    ),
    "added later"
  );
});

// Question 2, answer A: leave both as they are, and say so.
test("a differs key is unchanged in both stores, and is named in the output", async () => {
  const s = await seeded();
  const target = await open(s.home, s.repo, "serena");
  await target.save({
    scope: "project",
    key: "ad/handoff",
    text: "a newer handoff in the target\n",
  });
  const r = applied(s);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^copied 2, same 0, differs 1, failed 0$/mu);
  assert.match(
    r.stdout,
    /^differs \(left as it is in both stores\): project ad\/handoff$/mu
  );
  assert.equal(
    await target.load({ scope: "project", key: "ad/handoff" }),
    "a newer handoff in the target\n"
  );
  const source = await open(s.home, s.repo, "files");
  assert.equal(
    await source.load({ scope: "project", key: "ad/handoff" }),
    "handoff UNIQUEALPHA\n"
  );
});

// Catches: a copy of something no dry run showed.
test("--apply with the id of an older state exits 1 and writes nothing, and --apply with no id exits 2", async () => {
  const s = await seeded();
  const old = planId(migrate(s, ["--to", "serena"]).stdout);
  const store = await open(s.home, s.repo, "files");
  await store.save({
    scope: "project",
    key: "ad/notes/added-after-the-dry-run",
    text: "x",
  });
  const before = everything(s);
  const r = migrate(s, ["--to", "serena", "--apply", old]);
  assert.deepEqual([r.status, r.stdout], [1, ""]);
  assert.match(r.stderr, /dry run again/u);
  for (const args of [
    ["--to", "serena", "--apply"],
    ["--to", "serena", "--apply", ""],
  ]) {
    assert.equal(migrate(s, args).status, 2, JSON.stringify(args));
  }
  assert.deepEqual(everything(s), before);
});

// Catches: a migration run by a bot.
test("in a bot or headless session --apply exits 1 and writes nothing, and the dry run still works", async () => {
  for (const bot of [
    {
      CLAUDE_CODE_ENTRYPOINT: "orca",
      ORCA_AGENT_SESSION_ID: "x",
      ORCA_TERMINAL_HANDLE: "structworker_1",
    },
    { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" },
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- each case seeds and checks its own stores before the next one starts
    const s = await seeded();
    const dry = migrate(s, ["--to", "serena"], bot);
    assert.equal(dry.status, 0, dry.stderr);
    const before = everything(s);
    const r = migrate(
      s,
      ["--to", "serena", "--apply", planId(dry.stdout)],
      bot
    );
    assert.deepEqual([r.status, r.stdout], [1, ""]);
    assert.match(r.stderr, /person/u);
    assert.deepEqual(everything(s), before);
  }
});

// The kind the load rule recorded wins over a variable put in front of the command.
test("a session the state calls a bot can't apply by setting AGENTICDADDY_KIND", async () => {
  const s = await seeded();
  const id = planId(migrate(s, ["--to", "serena"]).stdout);
  writeState(s.home, { kind: "bot" });
  assert.equal(
    migrate(s, ["--to", "serena", "--apply", id], {
      AGENTICDADDY_KIND: "attended",
    }).status,
    1
  );
  assert.equal(existsSync(nodePath.join(s.repo, ".serena", "memories")), false);
});

test("a target that can't be written exits 1 before any key is copied", async (t) => {
  const s = await seeded();
  const dir = nodePath.join(s.repo, ".serena", "memories");
  mkdirSync(dir);
  const id = planId(migrate(s, ["--to", "serena"]).stdout);
  chmodSync(dir, 0o555);
  t.after(() => chmodSync(dir, 0o755));
  const r = migrate(s, ["--to", "serena", "--apply", id]);
  assert.deepEqual([r.status, r.stdout], [1, ""]);
  assert.match(r.stderr, /can't be read and written/u);
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(
    existsSync(nodePath.join(s.home, ".serena")),
    false,
    "the global key was not copied either"
  );
});

test("a key that can't be saved is failed, the others are copied, and the exit code is 1", async (t) => {
  const s = await seeded();
  // The notes folder of the target can't be written: the note fails, the handoff beside it does not.
  const notes = nodePath.join(s.repo, ".serena", "memories", "ad", "notes");
  mkdirSync(notes, { recursive: true });
  chmodSync(notes, 0o555);
  t.after(() => chmodSync(notes, 0o755));
  const r = applied(s);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^copied 2, same 0, differs 0, failed 1$/mu);
  assert.match(r.stdout, /^failed \(not copied\): project ad\/notes\/vpn$/mu);
  assert.equal(
    readFileSync(
      nodePath.join(s.repo, ".serena", "memories", "ad", "handoff.md"),
      "utf-8"
    ),
    "handoff UNIQUEALPHA\n"
  );
});

test("a repo with no .serena migrates to the global ad/projects/<project>/ and gets no .serena", async () => {
  const s = await seeded("files", { serenaFolder: false });
  assert.equal(applied(s).status, 0);
  assert.equal(existsSync(nodePath.join(s.repo, ".serena")), false);
  assert.equal(
    readFileSync(
      nodePath.join(
        s.home,
        ".serena",
        "memories",
        "global",
        "ad",
        "projects",
        nodePath.basename(s.repo),
        "handoff.md"
      ),
      "utf-8"
    ),
    "handoff UNIQUEALPHA\n"
  );
  assert.equal(
    readFileSync(
      nodePath.join(
        s.home,
        ".serena",
        "memories",
        "global",
        "ad",
        "notes",
        "everywhere.md"
      ),
      "utf-8"
    ),
    "café UNIQUEGAMMA"
  );
});

test("another project's memories are the same bytes after the run, in both stores", async () => {
  const s = await seeded();
  const other = gitRepo();
  mkdirSync(nodePath.join(other, ".serena"));
  const store = await open(s.home, other, "files");
  await store.save({
    scope: "project",
    key: "ad/handoff",
    text: "the other project, files",
  });
  const store2 = await open(s.home, other, "serena");
  await store2.save({
    scope: "project",
    key: "ad/handoff",
    text: "the other project, serena",
  });
  const before = [
    snapshot(nodePath.join(other, ".serena")),
    snapshot(
      nodePath.join(
        s.home,
        ".claude",
        "agenticdaddy",
        "memory",
        "projects",
        nodePath.basename(other)
      )
    ),
  ];
  assert.equal(applied(s).status, 0);
  assert.deepEqual(
    [
      snapshot(nodePath.join(other, ".serena")),
      snapshot(
        nodePath.join(
          s.home,
          ".claude",
          "agenticdaddy",
          "memory",
          "projects",
          nodePath.basename(other)
        )
      ),
    ],
    before
  );
});

test("the run file lists every key with its action, and holds no word of any memory's text", async () => {
  const s = await seeded();
  const target = await open(s.home, s.repo, "serena");
  await target.save({
    scope: "project",
    key: "ad/handoff",
    text: "a newer handoff in the target\n",
  });
  const r = applied(s);
  const dir = nodePath.join(s.home, ".claude", "agenticdaddy", "migrations");
  const name = must(readdirSync(dir)[0], "the run file");
  assert.match(name, /^\d{4}-\d\d-\d\dT[\d-]+Z-files-to-serena\.json$/u);
  assert.ok(r.stdout.includes(`Run file: ${nodePath.join(dir, name)}`));
  const text = readFileSync(nodePath.join(dir, name), "utf-8");
  const run = JSON.parse(text);
  assert.deepEqual(
    [run.source, run.target, run.project],
    ["files", "serena", nodePath.basename(s.repo)]
  );
  assert.deepEqual(
    run.rows.map((row: Record<string, unknown>) => [
      row.scope,
      row.key,
      row.action,
      row.size,
    ]),
    [
      ["project", "ad/handoff", "differs", 20],
      ["project", "ad/notes/vpn", "copied", 14],
      ["global", "ad/notes/everywhere", "copied", 17],
    ]
  );
  // SHA-256 of "vpn UNIQUEBETA", from `printf 'vpn UNIQUEBETA' | shasum -a 256`.
  assert.equal(
    run.rows[1].sha256,
    "752b68f6c265115275ab130a05f5cbc1abf6a51697dfc4195bf8afad93aa1516"
  );
  for (const word of WORDS) {
    assert.equal(text.includes(word), false, word);
  }
});

test("a second --apply with a fresh id copies nothing: every row is same", async () => {
  const s = await seeded();
  assert.equal(applied(s).status, 0);
  const before = [
    snapshot(nodePath.join(s.repo, ".serena")),
    snapshot(nodePath.join(s.home, ".serena")),
  ];
  const again = applied(s);
  assert.equal(again.status, 0);
  assert.match(again.stdout, /^copied 0, same 3, differs 0, failed 0$/mu);
  assert.deepEqual(
    [
      snapshot(nodePath.join(s.repo, ".serena")),
      snapshot(nodePath.join(s.home, ".serena")),
    ],
    before
  );
});
