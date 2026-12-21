import assert from "node:assert/strict";
// One contract, run against every backend (plugin spec 8.1, 13). A new backend is done when it passes.
import test from "node:test";

import { memory, BACKENDS as NAMES } from "../memory/index.ts";
import { plan, apply } from "../memory/migrate.ts";
import type { MemoryBackend } from "../memory/store.ts";
import { gitRepo, tmp, must } from "./helpers.ts";

const BACKENDS = ["files", "serena"];

const open = (name: string) =>
  memory({
    cwd: gitRepo(),
    env: { HOME: tmp(), AGENTICDADDY_MEMORY: name },
  });

for (const name of BACKENDS) {
  test(`${name}: save then load returns the text`, async () => {
    const m = await open(name);
    assert.deepEqual(
      await m.save({
        scope: "project",
        key: "ad/handoff",
        text: "Next: wire the cost test.\n",
      }),
      { key: "ad/handoff" }
    );
    assert.equal(
      await m.load({ scope: "project", key: "ad/handoff" }),
      "Next: wire the cost test.\n"
    );
  });

  test(`${name}: save overwrites`, async () => {
    const m = await open(name);
    await m.save({ scope: "project", key: "ad/handoff", text: "one" });
    await m.save({ scope: "project", key: "ad/handoff", text: "two" });
    assert.equal(await m.load({ scope: "project", key: "ad/handoff" }), "two");
  });

  test(`${name}: search finds a word in it`, async () => {
    const m = await open(name);
    await m.save({
      scope: "project",
      key: "ad/notes/maestro-login-flake",
      text: "The login flow is flaky.\nWait for the Spinner to go.\n",
    });
    await m.save({
      scope: "project",
      key: "ad/notes/other",
      text: "Nothing relevant.\n",
    });
    const hits = await m.search({
      words: ["spinner", "wait"],
      scope: "project",
    });
    assert.equal(hits.length, 1);
    const hit = must(hits[0], "a hit");
    assert.deepEqual(
      [hit.scope, hit.key, hit.line],
      ["project", "ad/notes/maestro-login-flake", "Wait for the Spinner to go."]
    );
    assert.ok(!Number.isNaN(Date.parse(hit.updated)));
    assert.deepEqual(
      await m.search({ words: ["absentword"], scope: "project" }),
      []
    );
  });

  test(`${name}: search honours the limit`, async () => {
    const m = await open(name);
    for (const n of [1, 2, 3]) {
      // oxlint-disable-next-line no-await-in-loop -- one call after another on the same store, as before
      await m.save({
        scope: "project",
        key: `ad/notes/n${n}`,
        text: `shared word ${n}`,
      });
    }
    const hits = await m.search({
      words: ["shared"],
      scope: "project",
      limit: 2,
    });
    assert.equal(hits.length, 2);
  });

  test(`${name}: list shows the key`, async () => {
    const m = await open(name);
    await m.save({ scope: "project", key: "ad/handoff", text: "x" });
    await m.save({ scope: "project", key: "ad/notes/a", text: "y" });
    const listed = await m.list({ scope: "project" });
    assert.deepEqual(listed.map((e) => e.key).toSorted(), [
      "ad/handoff",
      "ad/notes/a",
    ]);
    assert.ok(
      !Number.isNaN(Date.parse(must(listed[0], "a listed key").updated))
    );
  });

  // Phase 7: one handoff per branch. A branch can be named like a folder of another one's key.
  test(`${name}: handoff keys made from branch names are kept apart`, async () => {
    const m = await open(name);
    const keys = [
      "ad/handoff",
      "ad/handoff/main",
      "ad/handoff/feat/a.b-c_d",
      "ad/handoff/feat/export/v2",
      "ad/handoff/HEAD/repo-1a2b3c4d",
    ];
    for (const key of keys) {
      // oxlint-disable-next-line no-await-in-loop -- one call after another on the same store, as before
      await m.save({ scope: "project", key, text: key });
    }
    for (const key of keys) {
      // oxlint-disable-next-line no-await-in-loop -- one call after another on the same store, as before
      assert.equal(await m.load({ scope: "project", key }), key);
    }
    const listed = await m.list({ scope: "project" });
    assert.deepEqual(listed.map((e) => e.key).toSorted(), [...keys].toSorted());
  });

  test(`${name}: remove makes load return null`, async () => {
    const m = await open(name);
    await m.save({ scope: "project", key: "ad/handoff", text: "x" });
    await m.remove({ scope: "project", key: "ad/handoff" });
    assert.equal(await m.load({ scope: "project", key: "ad/handoff" }), null);
    assert.deepEqual(await m.list({ scope: "project" }), []);
    // removing a missing key is not an error
    await m.remove({ scope: "project", key: "ad/handoff" });
  });

  test(`${name}: load of a key never saved is null`, async () => {
    const m = await open(name);
    assert.equal(await m.load({ scope: "global", key: "ad/notes/none" }), null);
  });

  // Catches: a key walking out of the memory folder.
  test(`${name}: a key with .. is refused`, async () => {
    const m = await open(name);
    for (const key of [
      "ad/../../escape",
      "../x",
      "ad/..",
      "/etc/passwd",
      "ad//x",
      "",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one call after another on the same store, as before
      await assert.rejects(
        // oxlint-disable-next-line require-await -- async, so a call that throws at once still makes a rejected promise, as before
        async () => m.save({ scope: "project", key, text: "x" }),
        /key/u,
        key
      );
      // oxlint-disable-next-line no-await-in-loop -- one call after another on the same store, as before
      await assert.rejects(
        // oxlint-disable-next-line require-await -- async, so a call that throws at once still makes a rejected promise, as before
        async () => m.load({ scope: "project", key }),
        /key/u,
        key
      );
      // oxlint-disable-next-line no-await-in-loop -- one call after another on the same store, as before
      await assert.rejects(
        // oxlint-disable-next-line require-await -- async, so a call that throws at once still makes a rejected promise, as before
        async () => m.remove({ scope: "project", key }),
        /key/u,
        key
      );
    }
  });

  test(`${name}: an unknown scope is refused`, async () => {
    const m = await open(name);
    await assert.rejects(
      // oxlint-disable-next-line require-await -- async, so a call that throws at once still makes a rejected promise, as before
      async () => m.save({ scope: "team", key: "ad/x", text: "x" }),
      /scope/u
    );
  });

  test(`${name}: project and global scopes don't see each other's keys`, async () => {
    const m = await open(name);
    await m.save({
      scope: "project",
      key: "ad/notes/p",
      text: "project only zebra",
    });
    await m.save({
      scope: "global",
      key: "ad/notes/g",
      text: "global only zebra",
    });
    const inProject = await m.list({ scope: "project" });
    assert.deepEqual(
      inProject.map((e) => e.key),
      ["ad/notes/p"]
    );
    const inGlobal = await m.list({ scope: "global" });
    assert.deepEqual(
      inGlobal.map((e) => e.key),
      ["ad/notes/g"]
    );
    assert.equal(await m.load({ scope: "global", key: "ad/notes/p" }), null);
    assert.equal(await m.load({ scope: "project", key: "ad/notes/g" }), null);
    const globalHits = await m.search({ words: ["zebra"], scope: "global" });
    assert.deepEqual(
      globalHits.map((h) => h.key),
      ["ad/notes/g"]
    );
    // No scope searches both.
    const allHits = await m.search({ words: ["zebra"] });
    assert.deepEqual(allHits.map((h) => `${h.scope}:${h.key}`).toSorted(), [
      "global:ad/notes/g",
      "project:ad/notes/p",
    ]);
  });

  test(`${name}: two projects don't see each other's project memories`, async () => {
    const home = tmp();
    const a = await memory({
      cwd: gitRepo(),
      env: { HOME: home, AGENTICDADDY_MEMORY: name },
    });
    const b = await memory({
      cwd: gitRepo(),
      env: { HOME: home, AGENTICDADDY_MEMORY: name },
    });
    await a.save({ scope: "project", key: "ad/handoff", text: "from a" });
    assert.equal(await b.load({ scope: "project", key: "ad/handoff" }), null);
  });

  test(`${name}: health is ok on a fresh home`, async () => {
    const m = await open(name);
    const h = await m.health();
    assert.equal(h.ok, true, h.detail);
    assert.equal(typeof h.detail, "string");
  });
}

// --- the adapter ---

test("no setting gives serena", async () => {
  const m = await memory({ cwd: tmp(), env: { HOME: tmp() } });
  assert.equal(m.name, "serena");
});

test("AGENTICDADDY_MEMORY=files gives files", async () => {
  const m = await memory({
    cwd: tmp(),
    env: { HOME: tmp(), AGENTICDADDY_MEMORY: "files" },
  });
  assert.equal(m.name, "files");
});

// Catches: a typo in the setting crashing every hook that touches memory, or sending writes to a path built from the typo.
test("an unknown AGENTICDADDY_MEMORY value falls back to serena", async () => {
  for (const value of ["mem0", "../files", ""]) {
    // oxlint-disable-next-line no-await-in-loop -- one value after another, as before
    const m = await memory({
      cwd: tmp(),
      env: { HOME: tmp(), AGENTICDADDY_MEMORY: value },
    });
    assert.equal(m.name, "serena", value);
  }
});

test("the memory_backend plugin option is used when the environment variable is absent", async () => {
  const fromOption = await memory({
    cwd: tmp(),
    env: { HOME: tmp(), CLAUDE_PLUGIN_OPTION_MEMORY_BACKEND: "files" },
  });
  assert.equal(fromOption.name, "files");
  const fromVariable = await memory({
    cwd: tmp(),
    env: {
      HOME: tmp(),
      CLAUDE_PLUGIN_OPTION_MEMORY_BACKEND: "files",
      AGENTICDADDY_MEMORY: "serena",
    },
  });
  assert.equal(fromVariable.name, "serena");
});

// --- phase 4, T10: migrate. The case phase 1 left for phase 4. ---

test("the adapter exports the names of its backends", () => {
  assert.deepEqual([...NAMES].toSorted(), [...BACKENDS].toSorted());
});

// Catches: a memory lost or changed on the way: a last line break dropped, a character outside
// ASCII changed, an empty memory skipped.
test("migrate from files to serena and back loses nothing", async () => {
  const [home, cwd] = [tmp(), gitRepo()];
  const openOn = (backend: string) =>
    memory({ cwd, env: { HOME: home }, backend });
  const [files, serena] = [await openOn("files"), await openOn("serena")];
  const seeds: readonly (readonly [string, string, string])[] = [
    ["project", "ad/handoff", "Saved then.\nNext: wire the cost test.\n"],
    ["project", "ad/notes/no-last-line-break", "line one\nline two"],
    ["project", "ad/notes/crlf", "line one\r\nline two\r\n"],
    ["global", "ad/notes/emoji", "café \u{1F600} 日本\n"],
    ["global", "ad/notes/empty", ""],
  ];
  for (const [scope, key, text] of seeds) {
    // oxlint-disable-next-line no-await-in-loop -- one call after another on the same store, as before
    await files.save({ scope, key, text });
  }

  const there = await plan({ source: files, target: serena, project: "p" });
  assert.deepEqual(
    there.rows.map((row) => row.action),
    ["copy", "copy", "copy", "copy", "copy"]
  );
  const copied = await apply(there, { source: files, target: serena });
  assert.deepEqual(
    copied.map((row) => row.action),
    ["copied", "copied", "copied", "copied", "copied"]
  );
  for (const [scope, key, text] of seeds) {
    // oxlint-disable-next-line no-await-in-loop -- one call after another on the same store, as before
    assert.equal(await serena.load({ scope, key }), text, key);
  }

  await serena.save({
    scope: "project",
    key: "ad/notes/added-in-serena",
    text: "new\n",
  });
  const back = await plan({ source: serena, target: files, project: "p" });
  assert.deepEqual(
    Object.fromEntries(back.rows.map((row) => [row.key, row.action])),
    {
      "ad/handoff": "same",
      "ad/notes/added-in-serena": "copy",
      "ad/notes/crlf": "same",
      "ad/notes/no-last-line-break": "same",
      "ad/notes/emoji": "same",
      "ad/notes/empty": "same",
    }
  );
  const copiedBack = await apply(back, { source: serena, target: files });
  assert.deepEqual(
    copiedBack
      .filter((row) => row.action !== "same")
      .map((row) => [row.key, row.action]),
    [["ad/notes/added-in-serena", "copied"]]
  );
  for (const [scope, key, text] of [
    ...seeds,
    ["project", "ad/notes/added-in-serena", "new\n"],
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one call after another on the same store, as before
    assert.equal(await files.load({ scope, key }), text, key);
    // oxlint-disable-next-line no-await-in-loop -- one call after another on the same store, as before
    assert.equal(await serena.load({ scope, key }), text, key);
  }
});

// Catches: migrate removing or replacing anything. It calls only list, load, health and save.
test("migrate never calls remove, and saves only the keys marked copy", async () => {
  const [home, cwd] = [tmp(), gitRepo()];
  const [files, serena] = [
    await memory({ cwd, env: { HOME: home }, backend: "files" }),
    await memory({ cwd, env: { HOME: home }, backend: "serena" }),
  ];
  await files.save({ scope: "project", key: "ad/notes/a", text: "a" });
  await files.save({ scope: "project", key: "ad/notes/b", text: "b in files" });
  await serena.save({
    scope: "project",
    key: "ad/notes/b",
    text: "b in serena",
  });
  const calls: string[] = [];
  // Reflect reads and calls a property by a name only known when it is asked for, with no cast.
  const watched = (store: MemoryBackend): MemoryBackend =>
    new Proxy(store, {
      get: (target, name) => {
        const value: unknown = Reflect.get(target, name);
        return typeof value === "function"
          ? (...args: readonly { readonly key?: string }[]) => {
              calls.push(
                `${store.name}.${String(name)}${name === "save" ? ` ${must(args[0], "the entry").key}` : ""}`
              );
              return Reflect.apply(value, target, args);
            }
          : value;
      },
    });
  const [source, target] = [watched(files), watched(serena)];
  await apply(await plan({ source, target, project: "p" }), { source, target });
  assert.deepEqual(
    calls.filter((call) => /remove|save/u.test(call)),
    ["serena.save ad/notes/a"]
  );
  assert.equal(
    calls.some(
      (call) => call.startsWith("files.") && !/\.(?:list|load)$/u.test(call)
    ),
    false,
    "the source is only read"
  );
});
