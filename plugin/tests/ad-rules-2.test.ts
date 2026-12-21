// ad.ts rules, continued: links, records that can't be read or that name paths, --project, list,
// and packs that extend others. Part 2 of ad-rules.test.ts, split from it by moving whole tests.
import assert from "node:assert/strict";
import {
  readFileSync,
  mkdirSync,
  symlinkSync,
  existsSync,
  rmSync,
} from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import { COMMON, PY, STYLE, TESTS, setup, sha, tree } from "./ad-rules-run.ts";
import { ad, tmp, write, gitRepo, must } from "./helpers.ts";

// The rules folder itself may be a link: people keep ~/.claude/rules in a dotfiles repo.
test("rules being a link the person made is followed", () => {
  const t = setup();
  const dotfiles = tmp("ad-dotfiles-");
  mkdirSync(nodePath.join(t.home, ".claude"), { recursive: true });
  symlinkSync(dotfiles, nodePath.join(t.home, ".claude", "rules"));
  assert.equal(t.rules("install", "python").status, 0);
  assert.equal(
    readFileSync(
      nodePath.join(dotfiles, "agenticdaddy", "python", "coding-style.md"),
      "utf-8"
    ),
    PY
  );
});

// Catches: a broken record read as "nothing installed", after which every file looks like the person's own.
test("a record that cannot be read stops install and uninstall", () => {
  const t = setup();
  t.rules("install", "typescript");
  write(nodePath.join(t.base, "installed.json"), "{ not json");
  const before = tree(t.home);
  for (const args of [
    ["install", "python"],
    ["uninstall", "--all"],
  ]) {
    const r = t.rules(...args);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr, /installed\.json/u);
  }
  assert.deepEqual(tree(t.home), before);
});

// The record is read from disk, and in a project it comes with the repo: its names are not trusted.
// Catches: a record that names a path, which would make uninstall delete a file outside the rules folder.
test("a record that names a path, or holds anything but hashes, stops install and uninstall", () => {
  const hash = sha("victim\n");
  const bad = [
    { packs: { typescript: { "../../../victim.md": hash } } },
    { packs: { typescript: { "../../../../victim.txt": hash } } },
    { packs: { typescript: { "sub/victim.md": hash } } },
    { packs: { "../..": { "victim.md": hash } } },
    { packs: { typescript: { "notes.txt": hash } } },
    { packs: { typescript: { "coding-style.md": "not a hash" } } },
    { packs: { typescript: "coding-style.md" } },
    { packs: ["typescript"] },
  ];
  for (const record of bad) {
    const t = setup();
    const victim = write(
      nodePath.join(t.home, ".claude", "victim.md"),
      "victim\n"
    );
    write(nodePath.join(t.home, ".claude", "rules", "victim.md"), "victim\n");
    write(
      nodePath.join(t.base, "installed.json"),
      JSON.stringify({ version: 1, ...record })
    );
    const before = tree(t.home);
    for (const args of [
      ["uninstall", "--all", "--force"],
      ["install", "typescript", "--force"],
    ]) {
      const r = t.rules(...args);
      assert.equal(r.status, 1, `${JSON.stringify(record)} ${args.join(" ")}`);
      assert.match(r.stderr, /installed\.json/u);
    }
    assert.deepEqual(tree(t.home), before, JSON.stringify(record));
    assert.equal(readFileSync(victim, "utf-8"), "victim\n");
  }
});

// The case the review reproduced: a record checked into a repo, naming a file at the repo root with its real hash.
test("uninstall --all --project does not delete a file a checked-in record points to outside the rules folder", () => {
  const t = setup();
  const repo = gitRepo();
  const victim = write(nodePath.join(repo, "victim.txt"), "victim\n");
  write(
    nodePath.join(repo, ".claude", "rules", "agenticdaddy", "installed.json"),
    JSON.stringify({
      version: 1,
      packs: { typescript: { "../../../../victim.txt": sha("victim\n") } },
    })
  );
  for (const force of [[], ["--force"]]) {
    const r = ad(["rules", "uninstall", "--all", "--project", ...force], {
      home: t.home,
      cwd: repo,
      extra: { AGENTICDADDY_RULES_DIR: t.packs },
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /installed\.json/u);
    assert.equal(readFileSync(victim, "utf-8"), "victim\n");
  }
});

// Catches: a cloned repo whose .claude or rules folder is a link, sending the files somewhere else on the computer.
test("--project refuses a rules folder that links out of the repo", () => {
  for (const linked of [".claude", nodePath.join(".claude", "rules")]) {
    const t = setup();
    const repo = gitRepo();
    const outside = tmp("ad-outside-");
    mkdirSync(nodePath.join(repo, linked, ".."), { recursive: true });
    symlinkSync(outside, nodePath.join(repo, linked));
    const run = (...args: string[]) =>
      ad(["rules", ...args], {
        home: t.home,
        cwd: repo,
        extra: { AGENTICDADDY_RULES_DIR: t.packs },
      });
    for (const args of [
      ["install", "python", "--project"],
      ["uninstall", "--all", "--project"],
    ]) {
      const r = run(...args);
      assert.equal(r.status, 1, `${linked}: ${args.join(" ")}`);
      assert.match(r.stderr, /outside this project/u, linked);
    }
    assert.deepEqual(tree(outside), [], linked);
    assert.equal(run("list").status, 0, "list still prints");
  }

  // A link that stays inside the repo is the project's own business.
  const t = setup();
  const repo = gitRepo();
  mkdirSync(nodePath.join(repo, "config", "claude"), { recursive: true });
  symlinkSync(
    nodePath.join(repo, "config", "claude"),
    nodePath.join(repo, ".claude")
  );
  const r = ad(["rules", "install", "python", "--project"], {
    home: t.home,
    cwd: repo,
    extra: { AGENTICDADDY_RULES_DIR: t.packs },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    existsSync(
      nodePath.join(
        repo,
        "config",
        "claude",
        "rules",
        "agenticdaddy",
        "python",
        "coding-style.md"
      )
    ),
    true
  );
});

// Catches: a pack shown as installed when none of its files is this command's, and a crash on a file where a folder belongs.
test("a pack whose files were all there already is not recorded, and a file in a pack folder's place is refused", () => {
  const t = setup();
  write(nodePath.join(t.base, "python", "coding-style.md"), "here before\n");
  assert.equal(t.rules("install", "python").status, 0);
  assert.deepEqual(Object.keys(t.record().packs), ["common"]);
  assert.match(t.rules("list").stdout, /^ {2}python .* not installed$/mu);

  const blocked = setup();
  write(nodePath.join(blocked.base, "python"), "a file, not a folder\n");
  const r = blocked.rules("install", "python");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /python is a file, not a folder/u);
  assert.equal(
    existsSync(nodePath.join(blocked.base, "common")),
    false,
    "nothing was written"
  );
});

// Catches: --project writing to the home folder, or to the folder the command ran in instead of the repo root.
test("install --project writes under the repo root, and uninstall --project restores it", () => {
  const t = setup();
  const repo = gitRepo();
  write(nodePath.join(repo, "src", "deep", "b.ts"), "export const b = 2;\n");
  const files = () => tree(repo).filter((line) => !line.startsWith(".git/"));
  const before = files();
  const run = (...args: string[]) =>
    ad(["rules", ...args], {
      home: t.home,
      cwd: nodePath.join(repo, "src", "deep"),
      extra: { AGENTICDADDY_RULES_DIR: t.packs },
    });

  const r = run("install", "python", "--project");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    readFileSync(
      nodePath.join(
        repo,
        ".claude",
        "rules",
        "agenticdaddy",
        "python",
        "coding-style.md"
      ),
      "utf-8"
    ),
    PY
  );
  assert.equal(existsSync(nodePath.join(t.home, ".claude", "rules")), false);

  assert.equal(run("uninstall", "--all", "--project").status, 0);
  assert.deepEqual(files(), before);
});

// Catches: Claude Code reading user rules from one folder and the installer writing to another.
test("user rules go to CLAUDE_CONFIG_DIR when it is set", () => {
  const t = setup();
  const config = tmp("ad-config-");
  const r = ad(["rules", "install", "python"], {
    home: t.home,
    cwd: t.cwd,
    extra: { AGENTICDADDY_RULES_DIR: t.packs, CLAUDE_CONFIG_DIR: config },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    existsSync(
      nodePath.join(
        config,
        "rules",
        "agenticdaddy",
        "python",
        "coding-style.md"
      )
    ),
    true
  );
  assert.deepEqual(tree(t.home), []);
});

test("list shows every pack, what is installed where, and what each costs", () => {
  const t = setup();
  const fresh = t.rules("list");
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.deepEqual(
    fresh.stdout
      .split("\n")
      .filter((line) => /^ {2}\S/u.test(line))
      .map((line) => line.trim().split(/\s{2,}/u)),
    [
      [
        "common",
        "Every language",
        `~${Math.round(COMMON.length / 4)} tokens, always loaded`,
        "not installed",
      ],
      [
        "python",
        "Python",
        `~${Math.round(PY.length / 4)} tokens, on matching files`,
        "not installed",
      ],
      [
        "typescript",
        "TypeScript",
        `~${Math.round((STYLE.length + TESTS.length) / 4)} tokens, on matching files`,
        "not installed",
      ],
    ]
  );
  assert.deepEqual(tree(t.home), [], "list writes nothing");

  t.rules("install", "typescript");
  write(nodePath.join(t.base, "typescript", "testing.md"), "edited\n");
  write(
    nodePath.join(t.packs, "common", "coding-style.md"),
    `${COMMON}- More.\n`
  );
  const out = t.rules("list").stdout;
  assert.match(out, /^ {2}common .* user: update available$/mu);
  assert.match(out, /^ {2}python .* not installed$/mu);
  assert.match(out, /^ {2}typescript .* user: 1 edited$/mu);
  assert.equal(t.rules().stdout, out, "no subcommand means list");
});

// Catches: suggesting a pack the project has no use for, or one that is already installed, and installing on a suggestion.
test("list suggests the packs a project shows and prints the command, and installs nothing", () => {
  const t = setup();
  const repo = gitRepo();
  rmSync(nodePath.join(repo, "src"), { recursive: true });
  write(nodePath.join(repo, "pyproject.toml"), '[project]\nname = "x"\n');
  write(
    nodePath.join(repo, "web", "package.json"),
    JSON.stringify({ devDependencies: { typescript: "^5" } })
  );
  const run = (...args: string[]) =>
    ad(["rules", ...args], {
      home: t.home,
      cwd: repo,
      extra: { AGENTICDADDY_RULES_DIR: t.packs },
    });

  assert.match(
    run("list").stdout,
    /^This project shows: python, typescript\nTo install them here: ad\.ts rules install --project python typescript$/mu
  );
  assert.deepEqual(tree(t.home), []);

  run("install", "python");
  assert.match(run("list").stdout, /^This project shows: typescript\n/mu);
  run("install", "typescript", "--project");
  assert.doesNotMatch(run("list").stdout, /This project shows/u);
});

// Catches: two rule sets loading side by side with nobody told.
test("install and list say so when ECC's rules are in the same rules folder, and leave them alone", () => {
  const t = setup();
  const ecc = write(
    nodePath.join(t.home, ".claude", "rules", "ecc", "common", "testing.md"),
    "ecc\n"
  );
  for (const args of [["list"], ["install", "python"]]) {
    const r = t.rules(...args);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /ECC's rules are also installed/u, args.join(" "));
  }
  assert.equal(readFileSync(ecc, "utf-8"), "ecc\n");
  assert.doesNotMatch(setup().rules("list").stdout, /ECC/u);
});

// Catches: a pack installed without a pack its files say they extend, leaving links to rules that are not there.
test("install brings along every pack the named one extends, and uninstall will not take one a remaining pack extends", () => {
  const t = setup();
  write(
    nodePath.join(t.packs, "react", "pack.json"),
    JSON.stringify({ summary: "React", extends: ["typescript"] })
  );
  write(nodePath.join(t.packs, "react", "coding-style.md"), STYLE);
  write(
    nodePath.join(t.packs, "next", "pack.json"),
    JSON.stringify({ summary: "Next", extends: ["react"] })
  );
  write(nodePath.join(t.packs, "next", "coding-style.md"), STYLE);

  const r = t.rules("install", "next");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(Object.keys(t.record().packs).toSorted(), [
    "common",
    "next",
    "react",
    "typescript",
  ]);
  assert.match(r.stdout, /typescript\s+2 added/u);

  const before = tree(t.home);
  const refused = t.rules("uninstall", "typescript");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /typescript stays.*react/u);
  assert.deepEqual(tree(t.home), before);

  assert.equal(t.rules("uninstall", "next").status, 0);
  assert.deepEqual(
    Object.keys(t.record().packs).toSorted(),
    ["common", "react", "typescript"],
    "what it extends stays, as common does"
  );
  assert.equal(t.rules("uninstall", "react", "typescript").status, 0);
});

// Catches: a framework pack going to the user rules with nobody told that it then loads in other projects too.
test("a pack marked for one project says so when it is installed for the user, and not with --project", () => {
  const t = setup();
  write(
    nodePath.join(t.packs, "python", "pack.json"),
    JSON.stringify({ summary: "Python", scope: "project" })
  );
  assert.match(
    t.rules("install", "python", "typescript").stdout,
    /^Note: python is written for one framework\./mu
  );
  const repo = gitRepo();
  const here = ad(["rules", "install", "python", "--project"], {
    home: t.home,
    cwd: repo,
    extra: { AGENTICDADDY_RULES_DIR: t.packs },
  });
  assert.equal(here.status, 0, here.stderr);
  assert.doesNotMatch(here.stdout, /Note:/u);
});

// Catches: uninstall --all with nothing installed read as a failure, or printing an empty table.
test("uninstall --all with nothing installed says so, exits 0 and writes nothing", () => {
  const t = setup();
  const r = t.rules("uninstall", "--all");
  assert.deepEqual(
    [r.status, r.stdout, r.stderr],
    [0, `No packs are installed in ${t.base}.\n`, ""]
  );
  assert.deepEqual(tree(t.home), []);
});

// Catches: uninstall that stops or calls a pack kept when the person already deleted one of its files.
test("a file the person deleted is counted as already gone, and the pack is still uninstalled", () => {
  const t = setup();
  t.rules("install", "typescript");
  rmSync(nodePath.join(t.base, "typescript", "testing.md"));
  const r = t.rules("uninstall", "typescript");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^ {2}typescript\s+1 removed, 1 already gone$/mu);
  assert.equal(existsSync(nodePath.join(t.base, "typescript")), false);
  assert.equal(t.record().packs.typescript, undefined);
});

// Catches: a write into a folder path that is a file, or a stack trace instead of the reason.
test("a file where rules/agenticdaddy should be is refused, and nothing is written", () => {
  const t = setup();
  write(t.base, "a file of the person's own\n");
  const before = tree(t.home);
  const r = t.rules("install", "typescript");
  assert.deepEqual(
    [r.status, r.stdout, r.stderr],
    [1, "", `${t.base} is a file, not a folder. Nothing was changed.\n`]
  );
  assert.deepEqual(tree(t.home), before);
});

// Catches: list failing as a whole, or hiding a pack, when the record cannot be read. A record
// that cannot be read cannot say a pack is not installed either.
test("list says the record is unreadable in place of each state, and still lists every pack", () => {
  const t = setup();
  t.rules("install", "typescript");
  write(nodePath.join(t.base, "installed.json"), "{ not json");
  const r = t.rules("list");
  assert.equal(r.status, 0, r.stderr);
  for (const pack of ["common", "python", "typescript"]) {
    assert.match(
      r.stdout,
      new RegExp(`^ {2}${pack} .* user: record unreadable$`, "mu")
    );
  }
});

// Catches: a pack with files for every file and files for some counted as only one of the two.
test("list prices a pack with an always-loaded file and a scoped one as both", () => {
  const t = setup();
  const always = "# Always\n- One.\n";
  write(nodePath.join(t.packs, "python", "always.md"), always);
  const line = must(
    t
      .rules("list")
      .stdout.split("\n")
      .find((text) => text.startsWith("  python ")),
    "the python line"
  );
  assert.ok(
    line.includes(
      `~${Math.round(always.length / 4)} tokens always, ~${Math.round(PY.length / 4)} on matching files`
    ),
    line
  );
});

test("a wrong call exits 2 with the usage", () => {
  const t = setup();
  for (const args of [
    ["install"],
    ["install", "--all"],
    ["install", "python", "--all"],
    ["uninstall"],
    ["uninstall", "--all", "python"],
    ["frobnicate"],
    ["list", "python"],
  ]) {
    const r = t.rules(...args);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, /Usage: ad\.ts rules/u);
  }
  assert.deepEqual(tree(t.home), [], "a wrong call writes nothing");
});
