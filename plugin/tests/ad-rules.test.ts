// ad.ts rules: install, list and uninstall rule packs (docs/plans/2026-12-14-coding-rules.md).
// Every test runs the command the way a person or the model does, in a temporary HOME, against
// a small set of packs made here. The packs the plugin ships are tested in rule-packs.test.ts.
import assert from "node:assert/strict";
import {
  readFileSync,
  readdirSync,
  mkdirSync,
  symlinkSync,
  existsSync,
  rmSync,
  statSync,
} from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import { COMMON, STYLE, TESTS, setup, sha, tree } from "./ad-rules-run.ts";
import { tmp, write } from "./helpers.ts";

// Catches: a language pack installed without the rules it extends, and a record that cannot tell an edited file from an installed one.
test("install copies the pack and common into rules/agenticdaddy and records a hash per file", () => {
  const t = setup();
  const r = t.rules("install", "typescript");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(
    tree(nodePath.join(t.home, ".claude", "rules")).map(
      (line) => line.split(" ")[0]
    ),
    [
      "agenticdaddy/",
      "agenticdaddy/common/",
      "agenticdaddy/common/coding-style.md",
      "agenticdaddy/installed.json",
      "agenticdaddy/typescript/",
      "agenticdaddy/typescript/coding-style.md",
      "agenticdaddy/typescript/testing.md",
    ]
  );
  assert.equal(
    readFileSync(
      nodePath.join(t.base, "typescript", "coding-style.md"),
      "utf-8"
    ),
    STYLE
  );
  assert.deepEqual(t.record().packs, {
    common: { "coding-style.md": sha(COMMON) },
    typescript: { "coding-style.md": sha(STYLE), "testing.md": sha(TESTS) },
  });
  assert.match(r.stdout, /common\s+1 added/u);
  assert.match(r.stdout, /typescript\s+2 added/u);
});

// Catches: a dry run that writes, which would make it useless as a preview.
test("install --dry-run says what it would do and writes nothing", () => {
  const t = setup();
  const r = t.rules("install", "typescript", "--dry-run");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run\. Nothing was written\./u);
  assert.match(r.stdout, /typescript\s+2 to add/u);
  assert.deepEqual(tree(t.home), []);
});

// Catches: a pack name used as a path, which would read or write outside the packs and the rules folder.
test("a pack name that holds a path is a wrong call, and nothing is written", () => {
  const t = setup();
  for (const name of [
    "../typescript",
    "typescript/..",
    "/etc",
    "a/b",
    ".",
    "..",
    "Type Script",
  ]) {
    const r = t.rules("install", name);
    assert.equal(r.status, 2, name);
    assert.match(r.stderr, /not a pack name/u, name);
    assert.equal(t.rules("uninstall", name).status, 2, name);
  }
  assert.deepEqual(tree(t.home), []);
});

test("an unknown pack is refused with the names that exist, and nothing is written", () => {
  const t = setup();
  const r = t.rules("install", "typescript", "cobol");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown pack: cobol/u);
  assert.match(r.stderr, /common, python, typescript/u);
  assert.deepEqual(tree(t.home), []);
});

// Catches: a reinstall that rewrites files or the record when nothing changed.
test("installing again when all is current changes nothing on disk", () => {
  const t = setup();
  t.rules("install", "typescript");
  const before = tree(t.home);
  const stamp = statSync(nodePath.join(t.base, "installed.json")).mtimeMs;
  const inode = statSync(nodePath.join(t.base, "typescript", "testing.md")).ino;
  const r = t.rules("install", "typescript");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Everything is current\. Nothing was written\./u);
  assert.deepEqual(tree(t.home), before);
  assert.equal(
    statSync(nodePath.join(t.base, "installed.json")).mtimeMs,
    stamp
  );
  assert.equal(
    statSync(nodePath.join(t.base, "typescript", "testing.md")).ino,
    inode
  );
});

// Catches: an update that overwrites a person's edit, and an update that skips the files nobody edited.
test("installing again updates unedited files, keeps an edited one and names it", () => {
  const t = setup();
  t.rules("install", "typescript");
  const mine = `${STYLE}- My own rule.\n`;
  write(nodePath.join(t.base, "typescript", "coding-style.md"), mine);
  write(
    nodePath.join(t.packs, "typescript", "coding-style.md"),
    `${STYLE}- New upstream rule.\n`
  );
  write(
    nodePath.join(t.packs, "typescript", "testing.md"),
    `${TESTS}- New upstream rule.\n`
  );

  const r = t.rules("install", "typescript");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    readFileSync(
      nodePath.join(t.base, "typescript", "coding-style.md"),
      "utf-8"
    ),
    mine
  );
  assert.equal(
    readFileSync(nodePath.join(t.base, "typescript", "testing.md"), "utf-8"),
    `${TESTS}- New upstream rule.\n`
  );
  assert.match(r.stdout, /typescript\s+1 updated, 1 kept/u);
  assert.match(r.stdout, /Kept[^\n]*\n\s+typescript\/coding-style\.md/u);
  // The record still holds the hash that was installed, so the file stays "edited" next time too.
  assert.equal(t.record().packs.typescript["coding-style.md"], sha(STYLE));
  assert.equal(
    t.record().packs.typescript["testing.md"],
    sha(`${TESTS}- New upstream rule.\n`)
  );
});

// Catches: "everything is current" printed over a file that is not.
test("installing again with only an edited file to keep does not call everything current", () => {
  const t = setup();
  t.rules("install", "typescript");
  write(nodePath.join(t.base, "typescript", "coding-style.md"), "mine\n");
  const r = t.rules("install", "typescript");
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /Everything is current/u);
  assert.match(r.stdout, /^Nothing was written\.$/mu);
  assert.match(r.stdout, /typescript\s+1 kept/u);
});

test("install --force replaces an edited file", () => {
  const t = setup();
  t.rules("install", "typescript");
  write(nodePath.join(t.base, "typescript", "coding-style.md"), "mine\n");
  const r = t.rules("install", "typescript", "--force");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    readFileSync(
      nodePath.join(t.base, "typescript", "coding-style.md"),
      "utf-8"
    ),
    STYLE
  );
  assert.equal(t.record().packs.typescript["coding-style.md"], sha(STYLE));
});

// Catches: taking ownership of a file the person put there, so that a later uninstall deletes it.
test("a file that was already there and differs is kept and never recorded", () => {
  const t = setup();
  write(
    nodePath.join(t.base, "typescript", "coding-style.md"),
    "here before\n"
  );
  const r = t.rules("install", "typescript");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    readFileSync(
      nodePath.join(t.base, "typescript", "coding-style.md"),
      "utf-8"
    ),
    "here before\n"
  );
  assert.deepEqual(t.record().packs.typescript, { "testing.md": sha(TESTS) });
  assert.match(r.stdout, /Kept[^\n]*\n\s+typescript\/coding-style\.md/u);

  assert.equal(t.rules("uninstall", "--all").status, 0);
  assert.deepEqual(
    tree(nodePath.join(t.home, ".claude", "rules")).map(
      (line) => line.split(" ")[0]
    ),
    [
      "agenticdaddy/",
      "agenticdaddy/typescript/",
      "agenticdaddy/typescript/coding-style.md",
    ]
  );
});

// Catches: a file a newer plugin dropped from a pack staying installed for ever.
test("a file the pack no longer ships is removed when unedited and kept when edited", () => {
  const t = setup();
  write(nodePath.join(t.packs, "typescript", "old.md"), STYLE);
  write(nodePath.join(t.packs, "typescript", "old-edited.md"), STYLE);
  t.rules("install", "typescript");
  write(nodePath.join(t.base, "typescript", "old-edited.md"), "mine\n");
  rmSync(nodePath.join(t.packs, "typescript", "old.md"));
  rmSync(nodePath.join(t.packs, "typescript", "old-edited.md"));

  const r = t.rules("install", "typescript");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    existsSync(nodePath.join(t.base, "typescript", "old.md")),
    false
  );
  assert.equal(
    readFileSync(nodePath.join(t.base, "typescript", "old-edited.md"), "utf-8"),
    "mine\n"
  );
  // The edited one stays in the record: it is still a file this command installed, and --force can still remove it.
  assert.deepEqual(Object.keys(t.record().packs.typescript).toSorted(), [
    "coding-style.md",
    "old-edited.md",
    "testing.md",
  ]);
  assert.match(r.stdout, /typescript\s+1 removed, 1 kept/u);
});

// Catches: an uninstall that deletes a person's own rule file, or their edit.
test("uninstall removes only what it installed: an edited file and a file of the person's own stay", () => {
  const t = setup();
  t.rules("install", "typescript", "python");
  write(nodePath.join(t.base, "typescript", "coding-style.md"), "edited\n");
  write(nodePath.join(t.base, "typescript", "my-own.md"), "mine\n");

  const dry = t.rules("uninstall", "typescript", "--dry-run");
  assert.match(dry.stdout, /Dry run\. Nothing was removed\./u);
  assert.equal(
    existsSync(nodePath.join(t.base, "typescript", "testing.md")),
    true
  );

  const r = t.rules("uninstall", "typescript");
  assert.equal(
    r.status,
    1,
    "a kept file means the pack is not gone: not a success"
  );
  assert.match(r.stdout, /typescript\s+1 removed, 1 kept/u);
  assert.match(r.stderr, /Kept[^\n]*\n\s+typescript\/coding-style\.md/u);
  assert.deepEqual(
    readdirSync(nodePath.join(t.base, "typescript")).toSorted(),
    ["coding-style.md", "my-own.md"]
  );
  assert.equal(
    existsSync(nodePath.join(t.base, "python", "coding-style.md")),
    true
  );
  // The kept file stays in the record, so list still shows it and a later --force can finish the job.
  assert.deepEqual(t.record().packs.typescript, {
    "coding-style.md": sha(STYLE),
  });
  assert.match(t.rules("list").stdout, /^ {2}typescript .* user: 1 edited$/mu);
});

// Catches: an uninstall that kept a file and then forgot it, leaving a folder no command can clear.
test("after uninstall kept an edited file, uninstall --force removes it and the home folder is as it was", () => {
  const t = setup();
  t.rules("install", "typescript");
  write(nodePath.join(t.base, "typescript", "coding-style.md"), "edited\n");
  assert.equal(t.rules("uninstall", "--all").status, 1);
  assert.deepEqual(Object.keys(t.record().packs), ["typescript"]);
  const r = t.rules("uninstall", "--all", "--force");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(tree(t.home), []);
});

test("uninstall --force removes an edited file, and still not a file of the person's own", () => {
  const t = setup();
  t.rules("install", "typescript");
  write(nodePath.join(t.base, "typescript", "coding-style.md"), "edited\n");
  write(nodePath.join(t.base, "typescript", "my-own.md"), "mine\n");
  const r = t.rules("uninstall", "typescript", "--force");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(nodePath.join(t.base, "typescript")), [
    "my-own.md",
  ]);
});

// Catches: language packs left behind with the rules they extend gone.
test("uninstalling common while another pack is installed is refused", () => {
  const t = setup();
  t.rules("install", "typescript");
  const before = tree(t.home);
  const r = t.rules("uninstall", "common");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /common.*typescript/u);
  assert.deepEqual(tree(t.home), before);
  assert.equal(t.rules("uninstall", "common", "typescript").status, 0);
});

test("uninstall of a pack that is not installed says so, and of a name nobody knows is refused", () => {
  const t = setup();
  t.rules("install", "typescript");
  const r = t.rules("uninstall", "python");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /python\s+not installed/u);
  const unknown = t.rules("uninstall", "cobol");
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /unknown pack: cobol/u);
});

// Catches: uninstall leaving folders or a record behind, or touching ECC's rules and the person's own.
test("install then uninstall --all leaves the home folder as it was", () => {
  const empty = setup();
  empty.rules("install", "typescript", "python");
  assert.equal(empty.rules("uninstall", "--all").status, 0);
  assert.deepEqual(
    tree(empty.home),
    [],
    "nothing was there before, so nothing is there after"
  );

  const t = setup();
  write(
    nodePath.join(
      t.home,
      ".claude",
      "rules",
      "ecc",
      "common",
      "coding-style.md"
    ),
    "ecc\n"
  );
  write(nodePath.join(t.home, ".claude", "rules", "mine.md"), "mine\n");
  mkdirSync(nodePath.join(t.home, ".claude", "rules", "empty-of-mine"));
  const before = tree(t.home);
  t.rules("install", "typescript", "python");
  const r = t.rules("uninstall", "--all");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(tree(t.home), before);
});

// Catches: writing or deleting through a link to somewhere outside the rules folder.
test("a link at or under rules/agenticdaddy is refused, for install and for uninstall", () => {
  for (const where of [
    "agenticdaddy",
    "agenticdaddy/typescript",
    "agenticdaddy/typescript/coding-style.md",
    "agenticdaddy/installed.json",
  ]) {
    const t = setup();
    const outside = tmp("ad-outside-");
    const target =
      where.endsWith(".md") || where.endsWith(".json")
        ? write(nodePath.join(outside, "file"), "outside\n")
        : outside;
    const link = nodePath.join(t.home, ".claude", "rules", where);
    mkdirSync(nodePath.join(link, ".."), { recursive: true });
    symlinkSync(target, link);
    const before = tree(outside);

    const r = t.rules("install", "typescript");
    assert.equal(r.status, 1, where);
    assert.match(r.stderr, /is a link/u, where);
    assert.deepEqual(tree(outside), before, where);
    assert.deepEqual(
      tree(nodePath.join(t.home, ".claude", "rules")).filter((line) =>
        /\.md [0-9a-f]{64}$/u.test(line)
      ),
      [],
      `${where}: no rule file written beside the link`
    );
  }

  // A link put in after install: uninstall must not follow it or delete through it.
  const t = setup();
  t.rules("install", "typescript");
  const outside = tmp("ad-outside-");
  write(nodePath.join(outside, "coding-style.md"), STYLE);
  write(nodePath.join(outside, "testing.md"), TESTS);
  rmSync(nodePath.join(t.base, "typescript"), { recursive: true });
  symlinkSync(outside, nodePath.join(t.base, "typescript"));
  const r = t.rules("uninstall", "typescript");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /is a link/u);
  assert.deepEqual(readdirSync(outside).toSorted(), [
    "coding-style.md",
    "testing.md",
  ]);
});
