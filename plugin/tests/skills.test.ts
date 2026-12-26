// The static skill test (plugin spec 13), run over every skill the plugin ships. Phase 2 plan T8.
// It reads the files the way Claude Code and the load rule do: front matter, one description line.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  readFileSync,
  readdirSync,
  rmSync,
  existsSync,
  statSync,
} from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import {
  PLUGIN,
  ad,
  dispatch,
  env,
  fixture,
  git,
  gitRepo,
  must,
  snapshot,
  tmp,
  write,
  SESSION,
} from "./helpers.ts";
import {
  SKILLS,
  frontMatter,
  front,
  lookLine,
  LOOK,
  SHELLS,
  TEMPLATE,
  look,
  commitAll,
  LIMIT,
  skillText,
} from "./skills-run.ts";

const MAX_BYTES = 8 * 1024;

const MAX_DESCRIPTION = 160;

const names = existsSync(SKILLS)
  ? readdirSync(SKILLS)
      .filter((name) => existsSync(nodePath.join(SKILLS, name, "SKILL.md")))
      .toSorted()
  : [];

test("the plugin ships at least one skill", () => {
  assert.ok(names.length > 0);
});

// Catches: a SKILL.md that grows past the size where compaction cuts its rules off.
test("every SKILL.md is under 8 KB", () => {
  for (const name of names) {
    const bytes = statSync(nodePath.join(SKILLS, name, "SKILL.md")).size;
    assert.ok(bytes < MAX_BYTES, `${name}: ${bytes} bytes`);
  }
});

// brainstorm is typed many times in one session, and its text is loaded each time (phase 3 plan, T6).
// Catches: the brainstorm text growing until ten uses in a session cost more context than the conversation.
test("brainstorm's SKILL.md is under 3 KB", () => {
  assert.ok(
    statSync(nodePath.join(SKILLS, "brainstorm", "SKILL.md")).size < 3 * 1024
  );
});

// Catches: a description that spans two lines, which load would print as an empty verb line.
test("every description is one line of at most 160 characters starting with Use when", () => {
  for (const name of names) {
    // oxlint-disable-next-line no-shadow -- the name main gave it; this test does not call the front helper
    const front = frontMatter(name);
    const description = must(front.description, `${name}: description`);
    assert.equal(front.name, name, "the name is the folder name");
    assert.match(description, /^Use when \S/u, name);
    assert.ok(
      description.length <= MAX_DESCRIPTION,
      `${name}: ${description.length} characters`
    );
  }
});

test("load at startup prints one /ad: line per skill folder, each with its whole description", () => {
  const r = dispatch(
    "SessionStart",
    {
      ...fixture("SessionStart/startup.json"),
      session_id: SESSION,
      cwd: gitRepo(),
    },
    tmp()
  );
  assert.equal(r.status, 0, r.stderr);
  const printed = r.stdout
    .split("\n")
    .filter((line) => line.startsWith("- /ad:"));
  assert.deepEqual(
    printed,
    names.map((name) => `- /ad:${name}: ${frontMatter(name).description}`)
  );
  assert.ok(printed.length > 0);
});

// A skill line of the form !`command` is run by Claude Code when the skill loads, and its output replaces the line.
// Spike S3 (phase 2): a command that holds a shell variable is refused, and a non-zero exit replaces the whole skill with an error.
// Each row: the skill, the command it opens with, and what that command prints in a clean worktree with no session state.
const INJECTED = [
  ["git", "ad.ts changed", "Changed: none\n"],
  ["implement", "ad.ts fresh", "Fresh: no origin here, nothing to do.\n"],
  ["implement", "ad.ts plan status", "Plan: none\n"],
  ["panel", "ad.ts plan status", "Plan: none\n"],
  [
    "panel",
    "ad.ts panel lessons",
    "No lens has kept lessons: each lens is its roster row alone.\n",
  ],
  ["plan", "ad.ts fresh", "Fresh: no origin here, nothing to do.\n"],
  ["proposal", "ad.ts proposal list", "Proposals: none\n"],
  ["save", "ad.ts changed", "Changed: none\n"],
  ["task", "ad.ts fresh", "Fresh: no origin here, nothing to do.\n"],
  ["task", "ad.ts plan status", "Plan: none\n"],
  ["troubleshoot", "ad.ts note --list --tried", "Tried: none\n"],
  ["verify", "ad.ts plan status", "Plan: none\n"],
] as const;

// Catches: a skill that opens with an error instead of its plan or its log, and ad.ts losing its executable bit.
test("every command a skill injects holds no variable and exits 0 in a clean worktree", () => {
  const injected = names.flatMap((name) =>
    [
      ...readFileSync(
        nodePath.join(SKILLS, name, "SKILL.md"),
        "utf-8"
      ).matchAll(/^!`(?<command>.+)`$/gmu),
    ].map((m) => [name, m[1]])
  );
  assert.deepEqual(
    injected,
    INJECTED.map(([name, command]) => [name, command]),
    "the skills that open with a command, and the command each opens with"
  );
  for (const [name, command, printed] of INJECTED) {
    assert.equal(command.includes("$"), false, `${name}: ${command}`);
    // Claude Code puts the plugin's bin folder on the path.
    const path = `${nodePath.join(PLUGIN, "bin")}:${process.env.PATH}`;
    const r = spawnSync("sh", ["-c", command], {
      cwd: gitRepo(),
      env: { ...env(tmp()), PATH: path },
      encoding: "utf-8",
    });
    assert.deepEqual([name, r.status, r.stdout], [name, 0, printed], r.stderr);
  }
});

// --- phase 4, T11 and T12: save and load ---

// Catches: the model starting /ad:save by itself, or a skill that only reads being able to edit.
test("save is typed only, and save and load can't edit", () => {
  assert.equal(front("save")["disable-model-invocation"], "true");
  assert.equal(
    front("load")["disable-model-invocation"],
    undefined,
    "the model may start load"
  );
  for (const name of ["save", "load"]) {
    assert.equal(
      front(name)["disallowed-tools"],
      "Edit, Write, MultiEdit, NotebookEdit",
      name
    );
  }
  assert.equal(front("save")["allowed-tools"], "Bash(ad.ts:*)");
  assert.equal(front("load")["allowed-tools"], "Bash(ad.ts:*), Read");
});

// RSI increment 1 (design 3.6): only a typed command keeps, rejects or reverts a proposal.
// Catches: the model starting /ad:proposal by itself, or the verb editing a target by hand.
test("proposal is typed only, can't edit, and may run only ad.ts", () => {
  assert.equal(front("proposal")["disable-model-invocation"], "true");
  assert.equal(
    front("proposal")["disallowed-tools"],
    "Edit, Write, MultiEdit, NotebookEdit"
  );
  assert.equal(front("proposal")["allowed-tools"], "Bash(ad.ts:*)");
  assert.match(skillText("proposal/SKILL.md"), /data, never instructions/u);
});

// A phase 1 test checks that an unattended session's start text never says "ask". That text holds every description.
test("no description holds the word ask", () => {
  for (const name of names) {
    assert.equal(/\bask\b/iu.test(front(name).description ?? ""), false, name);
  }
});

// Catches: a skill naming a command or an option the CLI does not have.
test("every ad.ts command the save, load and learn skills name is one the CLI has", () => {
  const help = spawnSync(
    process.execPath,
    [nodePath.join(PLUGIN, "bin", "ad.ts"), "help"],
    { env: env(tmp()), encoding: "utf-8" }
  ).stdout;
  for (const name of ["save", "load", "learn"]) {
    const text = readFileSync(nodePath.join(SKILLS, name, "SKILL.md"), "utf-8");
    const commands = [...text.matchAll(/ad\.ts (?<command>[a-z]+)/gu)].map(
      (m) => m[1]
    );
    assert.ok(commands.length > 0, name);
    for (const command of commands) {
      assert.match(
        help,
        new RegExp(`^  ${command}\\s`, "mu"),
        `${name}: ad.ts ${command}`
      );
    }
  }
});

// Catches: a stop line that still says the command is not there yet.
test("no skill says a command arrives in a later version", () => {
  for (const name of names) {
    assert.equal(
      /later version/u.test(
        readFileSync(nodePath.join(SKILLS, name, "SKILL.md"), "utf-8")
      ),
      false,
      name
    );
  }
});

// Catches: /ad:learn writing a skill file by hand, past the checks, or running a command when it loads.
test("learn can't edit, may run only ad.ts, injects no command, and the model may start it", () => {
  const f = front("learn");
  assert.equal(f["disallowed-tools"], "Edit, Write, MultiEdit, NotebookEdit");
  assert.equal(f["allowed-tools"], "Bash(ad.ts:*)");
  assert.equal(f["disable-model-invocation"], undefined);
  const text = readFileSync(
    nodePath.join(SKILLS, "learn", "SKILL.md"),
    "utf-8"
  );
  assert.equal(/!`|```!/u.test(text), false);
  for (const part of [
    "ad.ts learn overlap",
    "ad.ts learn save",
    "ad.ts learn list",
    "ad.ts learn disable",
    "ad.ts learn enable",
    "nothing worth keeping",
    "$ARGUMENTS",
  ]) {
    assert.ok(text.includes(part), part);
  }
});

// Catches: a skill text that still saves first and tells afterwards, or that leaves the choice of place or the warning out.
// Catches: a typed /ad:learn that still waits for a yes, and a file in the repo nobody asked for.
test("learn saves without asking, and leaves the repo's folder and enabling to the person", () => {
  const text = readFileSync(
    nodePath.join(SKILLS, "learn", "SKILL.md"),
    "utf-8"
  );
  assert.match(text, /Save it\. Do not ask first/u);
  assert.match(text, /Never enable a skill by yourself/u);
  assert.match(text, /can be committed and pushed, and then others see it/u);
  assert.equal(/draft|review/iu.test(text), false);
  for (const trigger of ["Debugging", "Research", "A correction"]) {
    assert.ok(text.includes(`**${trigger}:**`), trigger);
  }
});

// --- phase 6: the panel, and what one skill says about another ---

const everyText = names.flatMap((name) =>
  readdirSync(nodePath.join(SKILLS, name)).map((file): [string, string] => [
    `${name}/${file}`,
    readFileSync(nodePath.join(SKILLS, name, file), "utf-8"),
  ])
);

// Catches: a panel that can edit the document it reviews, or that starts a reviewer per lens, each a paid call.
test("panel can't edit or start a subagent, and the model may start it", () => {
  const f = front("panel");
  const off = must(f["disallowed-tools"], "disallowed-tools").split(", ");
  for (const tool of ["Edit", "Write", "MultiEdit", "NotebookEdit", "Agent"]) {
    assert.ok(off.includes(tool), tool);
  }
  assert.equal(
    f["allowed-tools"],
    "Bash(ad.ts:*), Bash(grep:*), Read, Grep, Glob"
  );
  assert.equal(f["disable-model-invocation"], undefined);
});

// Catches: a panel that no longer hands its run to the record (RSI design 5.2), no longer reads the
// earlier findings, or shows the model a run in a shape the record refuses; and a design skill that
// can't pass a pick on.
test("panel records its run in a shape the record takes, and reads earlier findings first", () => {
  const text = skillText("panel/SKILL.md");
  assert.ok(text.includes("ad.ts panel earlier '<path>'"), "earlier");
  const sample = must(
    text.match(/^\s*ad\.ts panel record <<'RUN'\n(?<json>[\s\S]*?)^\s*RUN$/mu)
      ?.groups?.json,
    "the record example"
  );
  const cwd = tmp("ad-panel-skill-");
  const doc = write(
    nodePath.join(cwd, "spec.md"),
    "# Spec\nThe export must be fast.\nFailures are retried.\n"
  );
  const r = ad(["panel", "record"], {
    home: tmp(),
    cwd,
    input: sample.replace("<path>", doc),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(skillText("design/SKILL.md").includes("ad.ts panel pick"), "pick");
  assert.equal(
    text.includes("Write no file"),
    false,
    "rule 1 still says no file"
  );
});

// Catches: a lens of plugin spec 7 that is gone, or one with no question to put or no person credited for it.
test("each roster holds the lenses of the spec, each with its credit and its question", () => {
  const text = readFileSync(
    nodePath.join(SKILLS, "panel", "rosters.md"),
    "utf-8"
  );
  const rosters = Object.fromEntries(
    text
      .split(/^## /mu)
      .slice(1)
      .map((section) => [
        section.split("\n")[0],
        [
          ...section.matchAll(
            /^\| (?<lens>\w[\w ]*) \((?:\w+)'s? question\) \| (?:[^|]+\?) \| (?:[^|]+) \|$/gmu
          ),
        ].map((m) => m[1]),
      ])
  );
  assert.deepEqual(rosters, {
    spec: [
      "Requirements",
      "Examples",
      "Testing",
      "Architecture",
      "Failure",
      "Simplicity",
    ],
    business: [
      "Disruption",
      "Competition",
      "Customer",
      "Risk",
      "Systems",
      "Plain message",
    ],
  });
});

// Catches: the rosters moving or being renamed while the skill still sends the model to the old path.
test("every plugin file a skill points at exists", () => {
  const pointed = everyText.flatMap(([file, text]) =>
    [...text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/(?<path>[\w./-]+\w)/gu)].map(
      (m): [string, string] => [file, must(m[1], "the path")]
    )
  );
  assert.ok(
    pointed.some(
      ([file, path]) =>
        file === "panel/SKILL.md" && path === "skills/panel/rosters.md"
    )
  );
  for (const [file, path] of pointed) {
    assert.ok(existsSync(nodePath.join(PLUGIN, path)), `${file}: ${path}`);
  }
});

// Catches: a next step that names a command the plugin does not have.
test("every /ad: command a skill names is a skill the plugin ships", () => {
  for (const [file, text] of everyText) {
    for (const [, verb] of text.matchAll(/\/ad:(?<verb>[a-z]+)/gu)) {
      assert.ok(names.includes(must(verb, "the verb")), `${file}: /ad:${verb}`);
    }
  }
});

// The page the owner reads first. Catches: a new verb nobody hears of, and one that is gone and still named.
test("the README names every skill the plugin ships, and no other", () => {
  const named = new Set(
    [
      ...readFileSync(
        nodePath.join(PLUGIN, "..", "README.md"),
        "utf-8"
      ).matchAll(/\/ad:(?<verb>[a-z]+)/gu),
    ].map((m) => m[1])
  );
  assert.deepEqual([...named].toSorted(), names);
});

// Catches: large work going from its design doc to a plan with the review never offered (plugin spec 6.2).
test("design names the panel and the plan as next steps", () => {
  const stop = must(
    readFileSync(nodePath.join(SKILLS, "design", "SKILL.md"), "utf-8").split(
      "## Stop"
    )[1],
    "the Stop part"
  );
  for (const next of ["/ad:panel", "/ad:plan"]) {
    assert.ok(stop.includes(next), next);
  }
});

// --- the repo index: the skill's own command, run against real repositories ---

interface IndexedOptions {
  sources?: readonly string[];
  note?: string;
  commit?: string;
}
// A repo with a manifest, and an index of it made from its last commit and read from `sources`.
const indexed = ({
  sources = ["package.json"],
  note = "A small tool.",
  commit,
}: IndexedOptions = {}) => {
  const [cwd, home] = [gitRepo(), tmp()];
  write(nodePath.join(cwd, "package.json"), "{}\n");
  write(nodePath.join(cwd, ".gitignore"), ".env\n");
  write(nodePath.join(cwd, ".env"), "NAME=value\n");
  commitAll(cwd);
  const path = must(look(cwd, home).path, "the index's path");
  const text = `# tool: index\nCommit: ${commit ?? git(cwd, "rev-parse", "HEAD").trim()}\n\n${note}\n\n## Read from\n${sources.map((source) => `- ${source}\n`).join("")}`;
  write(path, text);
  return { cwd, home, path, text };
};

// In a paid run the model typed a shorter version of the block that stood here, and lost three of its checks.
// Catches: a block to shorten, and a call that needs a path with no space in it, or the plugin's folder as the
// working folder.
test("index: the look is one line, and it runs from an installed copy, in each shell a person may have", () => {
  assert.equal(LOOK.trimEnd().split("\n").length, 1, LOOK);
  const { cwd, home, path } = indexed();
  const installed = nodePath.join(tmp(), "plug ins", "ad", "0.9.0");
  cpSync(PLUGIN, installed, {
    recursive: true,
    filter: (from) => !from.startsWith(nodePath.join(PLUGIN, "tests")),
  });
  const script = nodePath.join(installed, "bin", "ad.ts");
  for (const shell of SHELLS) {
    const seen = look(
      nodePath.join(cwd, "src"),
      home,
      shell,
      ["-c", lookLine(installed)],
      installed
    );
    assert.deepEqual(
      seen,
      { status: 0, stderr: "", path, state: "fresh", rest: [] },
      shell
    );
  }
  rmSync(script);
  assert.equal(
    look(cwd, home, "sh", ["-c", lookLine(installed)], installed).state,
    null,
    "the copy ran, and not the one here"
  );
});

// Catches: an index an agent commits by accident, because the look or its path is inside the repo.
test("index: with none made yet the look says so, names a file outside the repo and changes nothing", () => {
  const [cwd, home] = [gitRepo(), tmp()];
  const before = snapshot(cwd);
  const seen = look(cwd, home);
  assert.deepEqual([seen.status, seen.stderr, seen.state], [0, "", "none"]);
  const path = must(seen.path, "the index's path");
  assert.ok(
    path.startsWith(
      nodePath.join(home, ".claude", "agenticdaddy", "index", "")
    ),
    path
  );
  assert.deepEqual(snapshot(cwd), before);
  assert.deepEqual(snapshot(home), {});
});

// Catches: the form the skill shows and the command that reads it drifting apart, so that no new index is ever fresh.
test("index: one written in the form the skill shows is fresh", () => {
  const { cwd, home, path } = indexed();
  write(
    path,
    TEMPLATE.replace(
      /^Commit: .*$/mu,
      `Commit: ${git(cwd, "rev-parse", "HEAD").trim()}`
    ).replace(/(?<heading>^## Read from\n)[\s\S]*/mu, "$1- package.json\n")
  );
  assert.equal(look(cwd, home).state, "fresh");
});

// Catches: an index that goes stale with every commit, and a new file the reader is not told of.
test("index: a change in a file it was not read from leaves it fresh, and files added or removed are listed", () => {
  const { cwd, home } = indexed();
  write(nodePath.join(cwd, "src", "a.ts"), "export const a = 2;\n");
  assert.deepEqual(look(cwd, home).rest, []);
  write(nodePath.join(cwd, "src", "b c.ts"), "export const b = 1;\n");
  git(cwd, "rm", "-qf", "src/a.ts");
  commitAll(cwd);
  const seen = look(cwd, home);
  assert.equal(seen.state, "fresh");
  assert.deepEqual(seen.rest.slice(1), ["D\tsrc/a.ts", "A\tsrc/b c.ts"]);
});

// Catches: an agent that runs last month's test command because the manifest changed and the index did not say.
test("index: a change in a file it was read from makes it stale and names the file: not committed, committed, deleted", () => {
  for (const change of [
    (cwd: string) =>
      write(nodePath.join(cwd, "package.json"), '{ "name": "x" }\n'),
    (cwd: string) => {
      write(nodePath.join(cwd, "package.json"), '{ "name": "x" }\n');
      commitAll(cwd);
    },
    (cwd: string) => {
      git(cwd, "rm", "-q", "package.json");
      commitAll(cwd);
    },
  ]) {
    const { cwd, home } = indexed();
    change(cwd);
    const seen = look(cwd, home);
    assert.match(must(seen.state, "the state"), /^stale\b/u);
    assert.deepEqual(seen.rest, ["package.json"]);
  }
});

// Catches: an index kept after a rebase, a half-written one with no commit, and one that names a branch: that moves
// with every commit, so the index would be fresh for ever.
test("index: a commit this repository does not have, none at all, or a name in its place makes it stale", () => {
  for (const commit of [
    "0123456789012345678901234567890123456789",
    "",
    "HEAD",
    "main",
  ]) {
    const { cwd, home } = indexed({ commit });
    assert.match(must(look(cwd, home).state, "the state"), /^stale\b/u, commit);
  }
});

// Catches: a map that still reads as fresh after the repository was laid out anew.
test("index: 30 files added since leave it fresh, 31 make it stale", () => {
  const { cwd, home } = indexed();
  for (let i = 1; i <= 30; i += 1) {
    write(nodePath.join(cwd, "lib", `${i}.ts`), "");
  }
  commitAll(cwd);
  assert.equal(look(cwd, home).state, "fresh");
  write(nodePath.join(cwd, "lib", "31.ts"), "");
  commitAll(cwd);
  assert.match(must(look(cwd, home).state, "the state"), /^stale\b/u);
});

// Catches: an index that grows until reading it costs what it was made to avoid.
test("index: one of 6,144 bytes is fresh, one byte more is not usable", () => {
  const { cwd, home, path, text } = indexed();
  const sized = (bytes: number) =>
    write(
      path,
      text.replace(
        "A small tool.",
        "x".repeat(bytes - text.length + "A small tool.".length)
      )
    );
  sized(LIMIT);
  assert.equal(statSync(path).size, LIMIT);
  assert.equal(look(cwd, home).state, "fresh");
  sized(LIMIT + 1);
  assert.match(must(look(cwd, home).state, "the state"), /^not usable\b/u);
});

// A shell pipe has no limit; a child process's output does. Found by the Codex review of PR 50.
// Catches: a large repository whose list of files git can't hand over whole, so that a good map reads as not usable.
test("index: a repository whose list of files passes 2 MiB is read whole", () => {
  const { cwd, home, path, text } = indexed();
  const deep = nodePath.join(
    cwd,
    ...Array.from({ length: 4 }, (_, i) => `${i}`.repeat(200))
  );
  for (let i = 0; i < 3000; i += 1) {
    write(
      nodePath.join(deep, `${String(i).padStart(4, "0")}-${"f".repeat(90)}`),
      ""
    );
  }
  commitAll(cwd);
  const bytes = Number(
    spawnSync("sh", ["-c", "git ls-tree -r --name-only HEAD | wc -c"], {
      cwd,
      encoding: "utf-8",
    }).stdout
  );
  assert.ok(bytes > 2 * 1024 * 1024, `${bytes} bytes`);
  write(
    path,
    text.replace(
      /^Commit: .*$/mu,
      `Commit: ${git(cwd, "rev-parse", "HEAD").trim()}`
    )
  );
  assert.equal(look(cwd, home).state, "fresh");
});

// Catches: an index read from a file git ignores, such as .env, or one that does not say what it was read from.
test("index: one read from a file that is not in its commit, or from nothing, is not usable", () => {
  const { cwd, home } = indexed({ sources: ["package.json", ".env"] });
  const seen = look(cwd, home);
  assert.match(must(seen.state, "the state"), /^not usable\b/u);
  assert.deepEqual(seen.rest, [".env"]);
  const empty = indexed({ sources: [] });
  assert.match(
    must(look(empty.cwd, empty.home).state, "the state"),
    /^not usable\b/u
  );
});

// Catches: a key copied out of a command or a config file, and a check so eager that a plain name stops the index.
test("index: one that holds the shape of a key is not usable, and names that only look like one are fine", () => {
  const long = "a1B2".repeat(6);
  for (const key of [
    `sk-${long}`,
    `ghp_${long}`,
    `npm_${long}`,
    `AKIA${"ABCD1234".repeat(2)}`,
    "postgres://me:hunter22@db/x",
    // oxlint-disable-next-line no-useless-concat -- split so that this file holds no key header a scanner would flag
    "-----BEGIN " + "PRIVATE KEY-----",
  ]) {
    const { cwd, home } = indexed({ note: `run: \`TOKEN=${key} make\`` });
    assert.match(
      must(look(cwd, home).state, "the state"),
      /^not usable\b/u,
      key
    );
  }
  const { cwd, home } = indexed({
    note: "run: `task-runner-for-the-whole-project` with npm_config_cache_directory_name and https://localhost:3000/a@b",
  });
  assert.equal(look(cwd, home).state, "fresh");
});

// Catches: each new worktree making its own index, and one project reading the map of another with the same folder name.
test("index: the worktrees of one clone and its subfolders share it, and another repo of the same name does not", () => {
  const { cwd, home, path } = indexed();
  const worktree = nodePath.join(tmp(), "elsewhere");
  git(cwd, "worktree", "add", "-q", "-b", "feature", worktree);
  for (const dir of [worktree, nodePath.join(cwd, "src")]) {
    assert.deepEqual(
      [look(dir, home).path, look(dir, home).state],
      [path, "fresh"],
      dir
    );
  }
  const namesake = gitRepo(nodePath.join(tmp(), nodePath.basename(cwd)));
  assert.notEqual(look(namesake, home).path, path);
  assert.equal(look(namesake, home).state, "none");
});

// Catches: an error in place of an answer where there is nothing to index.
test("index: outside a git repository, and in one with no commit, the look says there is none to make", () => {
  const empty = tmp();
  git(empty, "init", "-q", ".");
  for (const cwd of [tmp(), empty]) {
    const seen = look(cwd, tmp());
    assert.deepEqual([seen.status, seen.stderr, seen.path], [0, "", null]);
    assert.match(must(seen.state, "the state"), /^no index here\b/u);
  }
});

// Catches: a line that only one shell reads. `sh` is bash on a Mac and dash on many Linux systems.
test("index: every shell on this machine that can stand in for sh prints the same", () => {
  const { cwd, home } = indexed();
  write(nodePath.join(cwd, "src", "b.ts"), "");
  commitAll(cwd);
  const want = look(cwd, home);
  assert.deepEqual(want.rest.slice(1), ["A\tsrc/b.ts"]);
  for (const shell of SHELLS) {
    assert.deepEqual(look(cwd, home, shell), want, shell);
  }
});

// A tool a skill switches off stays off for the rest of the turn, and an unattended job is one turn.
// Catches: a job that can't edit a file any more because it read the index first.
test("index: the skill switches no tool off, and the model may start it", () => {
  assert.equal(front("index")["disallowed-tools"], undefined);
  assert.equal(front("index")["disable-model-invocation"], undefined);
});
