import assert from "node:assert/strict";
import path from "node:path";
// Tests for the overlap search of the second look (learning review, point 4): which skills
// and memories a draft is compared with. Made with no model. Every path is under a temporary
// HOME, and memory uses the files backend.
import test from "node:test";

import { saveLearned, switchSkill, skillsDir } from "../hooks/lib/learned.ts";
import { overlap } from "../hooks/lib/overlap.ts";
import type { OverlapOptions } from "../hooks/lib/overlap.ts";
import { must, tmp, write, snapshot } from "./helpers.ts";

const FIELDS = {
  title: "Dates built in local time shift by a day",
  context:
    "Tests that compare calendar dates on machines in different time zones.",
  name: "date-in-utc",
  description:
    "Use when a date test fails only near midnight. Build the date in UTC.",
  scope: "global",
  problem:
    "A test that builds a date in local time fails for a few hours a day.",
  solution: "Build the date with Date.UTC and compare ISO strings.",
  example: "",
  when_to_use: "A date assertion is off by one day on some machines.",
  updates: "",
};
const skill = (name: string, description: string, body = "# Body\n"): string =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;
const SAME = "Use when a date test fails near midnight, build the date in UTC";

const setup = () => {
  const env = { HOME: tmp("ad-overlap-"), AGENTICDADDY_MEMORY: "files" };
  const repo = tmp("ad-repo-");
  const projectDir = path.join(repo, ".claude", "skills");
  const pluginRoot = tmp("ad-plugin-");
  const installed = path.join(
    env.HOME,
    ".claude",
    "plugins",
    "cache",
    "market",
    "other",
    "1.0.0"
  );
  write(
    path.join(env.HOME, ".claude", "plugins", "installed_plugins.json"),
    JSON.stringify({
      version: 2,
      plugins: {
        "other@market": [{ scope: "user", installPath: installed }],
        "gone@market": [{ installPath: path.join(env.HOME, "nowhere") }],
      },
    })
  );
  return {
    env,
    repo,
    projectDir,
    pluginRoot,
    installed,
    options: { env, cwd: repo, projectDir, pluginRoot },
  };
};

// Catches: a draft that repeats what a skill already says, because the second look never saw that skill.
test("it finds a learned skill with its body, a hand-written one, one in the project, a plugin's and this plugin's own", async () => {
  const s = setup();
  saveLearned(
    { ...FIELDS, solution: "LEARNEDBODYWORD is in the body." },
    { session: "session-a", project: "proj", env: s.env }
  );
  write(
    path.join(skillsDir(s.env), "dates", "SKILL.md"),
    skill("dates", SAME, "# Mine\nHANDWORD\n")
  );
  write(
    path.join(s.projectDir, "repo-dates", "SKILL.md"),
    skill("repo-dates", SAME, "# Repo\nREPOWORD\n")
  );
  write(
    path.join(s.installed, "skills", "tz", "SKILL.md"),
    skill("tz", `"${SAME}"`, "# Theirs\nPLUGINWORD\n")
  );
  write(
    path.join(s.pluginRoot, "skills", "verify", "SKILL.md"),
    skill("verify", SAME, "# Ours\nOWNWORD\n")
  );
  write(
    path.join(skillsDir(s.env), "unrelated", "SKILL.md"),
    skill("unrelated", "Use when a webpack build runs out of memory")
  );
  const found = await overlap(FIELDS, s.options);
  const byName = Object.fromEntries(
    found.skills.map((entry) => [entry.name, entry])
  );
  assert.deepEqual(Object.keys(byName).toSorted(), [
    "dates",
    "learned-date-in-utc",
    "repo-dates",
    "tz",
    "verify",
  ]);
  assert.deepEqual(
    found.skills.map((entry) => entry.label),
    ["S1", "S2", "S3", "S4", "S5"]
  );
  assert.deepEqual(
    [
      must(byName["learned-date-in-utc"], "learned-date-in-utc").kind,
      must(byName.dates, "dates").kind,
      must(byName["repo-dates"], "repo-dates").kind,
      must(byName.tz, "tz").kind,
      must(byName.verify, "verify").kind,
    ],
    ["learned", "yours", "yours", "plugin", "plugin"]
  );
  assert.ok(
    must(byName["learned-date-in-utc"], "learned-date-in-utc").body.includes(
      "LEARNEDBODYWORD"
    )
  );
  assert.ok(
    must(byName.dates, "dates").body.includes("HANDWORD") &&
      must(byName["repo-dates"], "repo-dates").body.includes("REPOWORD") &&
      must(byName.tz, "tz").body.includes("PLUGINWORD") &&
      must(byName.verify, "verify").body.includes("OWNWORD")
  );
  assert.equal(
    must(byName.dates, "dates").path,
    path.join(skillsDir(s.env), "dates", "SKILL.md")
  );
});

// Catches: an automatic run told it may add to a file in a repo, and a switched-off skill that nobody compares with.
test("a learned skill in the repo is fixed unless the save is for the repo, and one the person switched off is shown as off", async () => {
  const s = setup();
  const project = must(s.repo.split("/").at(-1), "the name of the repo");
  saveLearned(FIELDS, {
    session: "session-a",
    project,
    env: s.env,
    projectDir: s.projectDir,
    toProject: true,
  });
  const kinds = async (options: OverlapOptions = {}) => {
    const { skills } = await overlap(FIELDS, { ...s.options, ...options });
    return skills.map((entry) => [entry.name, entry.kind]);
  };
  assert.deepEqual(await kinds(), [["learned-date-in-utc", "fixed"]]);
  assert.deepEqual(await kinds({ toProject: true }), [
    ["learned-date-in-utc", "learned"],
  ]);
  switchSkill("learned-date-in-utc", {
    on: false,
    toProject: true,
    env: s.env,
    projectDir: s.projectDir,
  });
  const {
    skills: [first],
  } = await overlap(FIELDS, s.options);
  const off = must(first, "the switched-off skill");
  assert.deepEqual([off.name, off.kind], ["learned-date-in-utc", "off"]);
  assert.ok(off.body.includes(FIELDS.solution));
});

// Catches: a password in a skill's description sent to the second call (review, round 1).
test("a secret in a description is masked before the description is cut", async () => {
  const s = setup();
  const secret = "postgres://dbuser:hunter2Winter@db.internal/main";
  write(
    path.join(skillsDir(s.env), "near", "SKILL.md"),
    skill("near", `${FIELDS.description} ${secret}`)
  );
  write(
    path.join(skillsDir(s.env), "at-the-cut", "SKILL.md"),
    skill("at-the-cut", `${FIELDS.description.padEnd(368, " x")} ${secret}`)
  );
  const { skills: found } = await overlap(FIELDS, s.options);
  assert.equal(found.length, 2);
  for (const entry of found) {
    assert.equal(entry.description.includes("hunter2"), false, entry.name);
  }
});

// Catches: one project's rule added to another project's learned skill, or dropped because the other project has it.
test("a learned skill scoped to another project is not shown, switched on or off", async () => {
  const s = setup();
  saveLearned(
    { ...FIELDS, scope: "project" },
    { session: "session-a", project: "some-other-repo", env: s.env }
  );
  const { skills: elsewhere } = await overlap(FIELDS, s.options);
  assert.deepEqual(elsewhere, []);
  switchSkill("learned-date-in-utc", { on: false, env: s.env });
  const { skills: switchedOff } = await overlap(FIELDS, s.options);
  assert.deepEqual(switchedOff, []);
});

test("it reads nothing from the old learned folder, and changes no file", async () => {
  const s = setup();
  write(
    path.join(skillsDir(s.env), "learned", "SKILL.md"),
    skill("learned", SAME)
  );
  write(
    path.join(skillsDir(s.env), "learned", "date-in-utc.md"),
    `# ${SAME}\n`
  );
  write(
    path.join(skillsDir(s.env), "learned", "dates", "SKILL.md"),
    skill("dates", SAME)
  );
  const before = snapshot(s.env.HOME);
  const { skills } = await overlap(FIELDS, s.options);
  assert.deepEqual(skills, []);
  assert.deepEqual(snapshot(s.env.HOME), before);
});

// Catches: a skill on the same subject that is never shown, because its description is worded
// differently and only its body holds the telling words (live check).
test("a hand-written skill on the same subject is found by the rare words in its body, among many that share only common ones", async () => {
  const s = setup();
  for (let i = 0; i < 40; i += 1) {
    write(
      path.join(s.installed, "skills", `plugin-${i}`, "SKILL.md"),
      skill(
        `plugin-${i}`,
        `Use when a test run fails and you must find the cause in project ${i}`,
        "# Steps\nRun the test, read the error, pass the fix on.\n"
      )
    );
  }
  write(
    path.join(skillsDir(s.env), "node-runner", "SKILL.md"),
    skill(
      "node-runner",
      "Use when running the Node runner",
      "# Node\nRun one file with node --test. A quoted glob works too. A folder does not.\n"
    )
  );
  const draft = {
    ...FIELDS,
    name: "node-test-folder-glob",
    title: "node --test fails on a folder; pass a quoted glob",
    description:
      "Use when node --test fails with Cannot find module on a folder. Pass a quoted glob instead.",
  };
  const found = await overlap(draft, s.options);
  assert.equal(found.skills[0]?.name, "node-runner");
});

test("at most five skills, the closest first, each body masked whole and then cut", async () => {
  const s = setup();
  for (let i = 0; i < 8; i += 1) {
    write(
      path.join(skillsDir(s.env), `dates-${i}`, "SKILL.md"),
      skill(`dates-${i}`, SAME)
    );
  }
  write(
    path.join(skillsDir(s.env), "closest", "SKILL.md"),
    skill(
      "closest",
      `${FIELDS.description} ${FIELDS.title}`,
      `${"x".repeat(1480)} postgres://dbuser:hunter2Winter@db.internal/main ${"y".repeat(4000)}`
    )
  );
  write(
    path.join(skillsDir(s.env), "far", "SKILL.md"),
    skill("far", "Use when a date looks odd")
  );
  const found = await overlap(FIELDS, s.options);
  assert.equal(found.skills.length, 5);
  assert.equal(must(found.skills[0], "the closest skill").name, "closest");
  assert.equal(
    found.skills.some((entry) => entry.name === "far"),
    false
  );
  assert.ok(must(found.skills[0], "the closest skill").body.length <= 1600);
  assert.equal(
    must(found.skills[0], "the closest skill").body.includes("hunter2"),
    false
  );
});

test("it finds a memory of the project and a global one that hold most of the draft's words, with their text", async () => {
  const s = setup();
  const memory = path.join(s.env.HOME, ".claude", "agenticdaddy", "memory");
  const project = must(s.repo.split("/").at(-1), "the name of the repo");
  write(
    path.join(memory, "projects", project, "ad", "notes", "dates.md"),
    "A date test fails near midnight on some machines: build the date in UTC. PROJECTMEMORYWORD\n"
  );
  write(
    path.join(memory, "global", "ad", "notes", "utc.md"),
    "Remember: date test fails midnight, build in UTC everywhere, machines differ by a day. GLOBALMEMORYWORD\n"
  );
  write(
    path.join(memory, "global", "ad", "notes", "lunch.md"),
    "The date of the team lunch.\n"
  );
  const found = await overlap(FIELDS, s.options);
  assert.deepEqual(
    found.memories
      .map((entry) => [entry.label, entry.scope, entry.key])
      .toSorted(),
    [
      ["M1", "project", "ad/notes/dates"],
      ["M2", "global", "ad/notes/utc"],
    ]
  );
  assert.ok(
    must(found.memories[0], "a memory").text.includes("PROJECTMEMORYWORD")
  );
});

test("with no skills folder, no plugins file and no memory it finds nothing and does not throw", async () => {
  const env = { HOME: tmp("ad-overlap-"), AGENTICDADDY_MEMORY: "files" };
  assert.deepEqual(
    await overlap(FIELDS, { env, cwd: tmp(), pluginRoot: tmp() }),
    { skills: [], memories: [] }
  );
});
