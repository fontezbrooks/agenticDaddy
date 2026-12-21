// Tests for a learned skill on disk, part 2: from two sessions at the same moment on. Moved out of
// learned.test.ts, whole, to keep each file under 800 lines.
import assert from "node:assert/strict";
import {
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import { readLearn, noticesDir } from "../hooks/lib/learn-state.ts";
import { uses, retireUnused, retireDue } from "../hooks/lib/learned-retire.ts";
import {
  saveLearned,
  addToLearned,
  switchSkill,
  listLearned,
  skillsDir,
} from "../hooks/lib/learned.ts";
import type { SaveResult } from "../hooks/lib/learned.ts";
import { write, snapshot, must, nameOf, pathOf } from "./helpers.ts";
import {
  FIELDS,
  SESSION,
  handWritten,
  home,
  save,
  skillFile,
  today,
  ADDITION,
  agentRoot,
  daysAgo,
  learnedOn,
  projectDir,
  saveInProcess,
} from "./learned-skills.ts";
import type { Fields, Home, SaveOptions } from "./learned-skills.ts";

// --- two sessions at the same moment: each save is its own process ---

// Catches: the second file replacing the first, when two sessions pick one name at the same moment.
test("two saves of the same name with different descriptions, started together as two processes, leave two folders, and each holds its own text", async () => {
  for (let round = 0; round < 5; round += 1) {
    const env = home();
    // oxlint-disable-next-line no-await-in-loop -- each round starts when the one before has ended
    const [a, b] = await Promise.all([
      saveInProcess(
        env,
        {
          description: "Use when alpha bravo charlie delta echo.",
          solution: "TEXT-OF-A",
        },
        "session-a"
      ),
      saveInProcess(
        env,
        {
          description: "Use when foxtrot golf hotel india juliet.",
          solution: "TEXT-OF-B",
        },
        "session-b"
      ),
    ]);
    assert.deepEqual([a.result, b.result], ["new", "new"]);
    assert.deepEqual([nameOf(a), nameOf(b)].toSorted(), [
      "learned-date-in-utc",
      "learned-date-in-utc-2",
    ]);
    assert.ok(readFileSync(pathOf(a), "utf-8").includes("TEXT-OF-A"));
    assert.ok(readFileSync(pathOf(b), "utf-8").includes("TEXT-OF-B"));
  }
});

// Catches: two updates that each read the old file, so one version is lost and no .prev holds it.
test("two updates of one skill started together leave one SKILL.md and one .prev, each a whole file, and revised is 2 or one of them was refused as busy", async () => {
  for (let round = 0; round < 5; round += 1) {
    const env = home();
    save(env);
    // oxlint-disable-next-line no-await-in-loop -- each round starts when the one before has ended
    const results = await Promise.all([
      saveInProcess(
        env,
        { updates: "learned-date-in-utc", solution: "TEXT-OF-A" },
        "session-a"
      ),
      saveInProcess(
        env,
        { updates: "learned-date-in-utc", solution: "TEXT-OF-B" },
        "session-b"
      ),
    ]);
    const done = results.filter((r) => r.result === "updated").length;
    assert.equal(done + results.filter((r) => r.result === "busy").length, 2);
    assert.ok(done >= 1);
    const folder = nodePath.join(skillsDir(env), "learned-date-in-utc");
    assert.deepEqual(readdirSync(folder).toSorted(), [
      "SKILL.md",
      "SKILL.md.prev",
    ]);
    for (const name of ["SKILL.md", "SKILL.md.prev"]) {
      assert.ok(
        readFileSync(nodePath.join(folder, name), "utf-8")
          .trimEnd()
          .endsWith(FIELDS.when_to_use),
        name
      );
    }
    assert.ok(
      readFileSync(nodePath.join(folder, "SKILL.md"), "utf-8").includes(
        `\n  revised: ${done}\n`
      )
    );
  }
});

// --- use counts and the 90-day rule (plan T6) ---
// The dates are written into the files. No test waits and none changes the clock.

const usedIn = (date: string, ...lines: readonly string[]) => ({
  header: { date },
  sections: {
    "Learned skills used": lines.map((line) => `- ${line}`).join("\n"),
  },
});

test("uses() sums the counts over records and keeps the newest date", () => {
  const records = [
    usedIn("2026-12-05", "learned-alpha (3)"),
    usedIn("2026-12-03", "learned-alpha (2)", "learned-beta (1)"),
    {
      header: { date: "2026-12-09" },
      sections: { "Learned skills used": "- none" },
    },
    { header: {}, sections: {} },
  ];
  assert.deepEqual(Object.fromEntries(uses(records)), {
    "learned-alpha": { count: 5, last: "2026-12-05" },
    "learned-beta": { count: 1, last: "2026-12-03" },
  });
});

// Catches: unused skills piling up for ever.
test("a skill learned 91 days ago and never used is switched off as unused, and one learned 90 days ago stays", () => {
  const env = home();
  const old = readFileSync(
    learnedOn(env, "learned-old", { learned: daysAgo(91) }),
    "utf-8"
  );
  learnedOn(env, "learned-edge", { learned: daysAgo(90) });
  assert.deepEqual(retireUnused([], env), ["learned-old"]);
  assert.deepEqual(
    listLearned(env).map((skill) => skill.name),
    ["learned-edge"]
  );
  assert.deepEqual(readdirSync(nodePath.join(skillsDir(env), "learned-old")), [
    "SKILL.md.unused",
  ]);
  assert.equal(
    readFileSync(
      nodePath.join(skillsDir(env), "learned-old", "SKILL.md.unused"),
      "utf-8"
    ),
    old
    // the same bytes
  );
});

// Catches: a skill used last week switched off because only its learned date was read.
test("a skill learned 91 days ago and used 10 days ago stays", () => {
  const env = home();
  learnedOn(env, "learned-old", { learned: daysAgo(91) });
  assert.deepEqual(
    retireUnused([usedIn(daysAgo(10), "learned-old (1)")], env),
    []
  );
  assert.deepEqual(readdirSync(skillsDir(env)), ["learned-old"]);
});

test("a skill learned 200 days ago, whose revised_on is 10 days ago, stays", () => {
  const env = home();
  learnedOn(env, "learned-old", {
    learned: daysAgo(200),
    revisedOn: daysAgo(10),
  });
  assert.deepEqual(retireUnused([], env), []);
});

test("a skill last used 100 days ago is switched off, and one a person wrote or one with no date is left alone", () => {
  const env = home();
  learnedOn(env, "learned-old", { learned: daysAgo(200) });
  learnedOn(env, "learned-mine", { learned: daysAgo(200), origin: "me" });
  learnedOn(env, "learned-undated", { learned: "" });
  assert.deepEqual(
    retireUnused([usedIn(daysAgo(100), "learned-old (4)")], env),
    ["learned-old"]
  );
  assert.deepEqual(
    listLearned(env).map((skill) => skill.name),
    ["learned-mine", "learned-undated"]
  );
});

// It reads every record, so it is kept to once a day.
test("the check does not run twice in one day", () => {
  const env = home();
  assert.equal(retireDue(env), true);
  learnedOn(env, "learned-a", { learned: daysAgo(91) });
  assert.deepEqual(retireUnused([], env), ["learned-a"]);
  assert.equal(retireDue(env), false);
  learnedOn(env, "learned-b", { learned: daysAgo(91) });
  assert.deepEqual(retireUnused([], env), []);
  assert.deepEqual(
    listLearned(env).map((skill) => skill.name),
    ["learned-b"]
  );
  const marker = nodePath.join(agentRoot(env), "learned-unused.checked");
  const yesterday = new Date(Date.now() - 25 * 3600 * 1000);
  utimesSync(marker, yesterday, yesterday);
  assert.equal(retireDue(env), true);
  assert.deepEqual(retireUnused([], env), ["learned-b"]);
});

// The learn file is read by the save rule at every Stop and by the worker before every run.
// Catches: one bad value in it stopping the session record, or leaving a stretch unread for ever.
test("readLearn reads a damaged learn file as far as it can", () => {
  const env = home();
  const file = nodePath.join(
    env.HOME,
    ".claude",
    "agenticdaddy",
    "state",
    `${SESSION}.learn.json`
  );
  write(
    file,
    JSON.stringify({
      offset: "far",
      tries: "x",
      written: [
        null,
        7,
        { name: "learned-x" },
        { name: "learned-y", result: "new" },
        { name: 3, result: "new" },
      ],
    })
  );
  assert.deepEqual(readLearn(SESSION, env), {
    offset: 0,
    written: [{ name: "learned-y", result: "new", at: "" }],
    tries: 0,
  });
  write(file, JSON.stringify({ offset: -5, written: "none", tries: -1 }));
  assert.deepEqual(readLearn(SESSION, env), {
    offset: 0,
    written: [],
    tries: 0,
  });
  write(file, JSON.stringify({ offset: 1200, written: [], tries: 1 }));
  assert.deepEqual(readLearn(SESSION, env), {
    offset: 1200,
    written: [],
    tries: 1,
  });
  write(file, "null");
  assert.deepEqual(readLearn(SESSION, env), {
    offset: 0,
    written: [],
    tries: 0,
  });
});

// --- one project's skill is never replaced from another project (review, round 1) ---

// Catches: project B's fix written over project A's skill, which keeps A's scope: A then gets B's rules, and B gets none.
test("the same description saved as a project pattern in two projects makes two skills, and each keeps its own text", () => {
  const env = home();
  const a = saveLearned(
    { ...FIELDS, scope: "project", solution: "THE-RULE-OF-A" },
    { session: "session-a", project: "alpha", env }
  );
  const b = saveLearned(
    { ...FIELDS, scope: "project", solution: "THE-RULE-OF-B" },
    { session: "session-b", project: "beta", env }
  );
  assert.deepEqual(
    [a.result, nameOf(a), b.result, nameOf(b)],
    ["new", "learned-date-in-utc", "new", "learned-date-in-utc-2"]
  );
  assert.deepEqual(
    listLearned(env).map((s) => s.scope),
    ["project:alpha", "project:beta"]
  );
  assert.ok(readFileSync(pathOf(a), "utf-8").includes("THE-RULE-OF-A"));
  assert.ok(readFileSync(pathOf(b), "utf-8").includes("THE-RULE-OF-B"));
  assert.equal(existsSync(`${pathOf(a)}.prev`), false);
});

test("a pattern like another project's, under another name, is a new skill, and the other project's is the same bytes", () => {
  const env = home();
  const a = saveLearned(
    { ...FIELDS, scope: "project" },
    { session: "session-a", project: "alpha", env }
  );
  const before = readFileSync(pathOf(a), "utf-8");
  const b = saveLearned(
    { ...FIELDS, name: "other-name", scope: "global" },
    { session: "session-b", project: "beta", env }
  );
  assert.deepEqual([b.result, nameOf(b)], ["new", "learned-other-name"]);
  assert.equal(readFileSync(pathOf(a), "utf-8"), before);
});

test("updates naming another project's skill makes a new one, and that skill is the same bytes", () => {
  const env = home();
  const a = saveLearned(
    { ...FIELDS, scope: "project" },
    { session: "session-a", project: "alpha", env }
  );
  const before = readFileSync(pathOf(a), "utf-8");
  const r = saveLearned(
    { ...FIELDS, updates: "learned-date-in-utc", solution: "THE-RULE-OF-B" },
    { session: "session-b", project: "beta", env }
  );
  assert.deepEqual([r.result, nameOf(r)], ["new", "learned-date-in-utc-2"]);
  assert.equal(readFileSync(pathOf(a), "utf-8"), before);
});

// --- a written title and a Context line (learning review, points 1 and 2) ---

test("a missing title or context is refused", () => {
  const env = home();
  for (const fields of [
    { title: "" },
    { context: "" },
    { title: "## " },
    { title: undefined },
    { context: 7 },
  ]) {
    assert.equal(save(env, fields).result, "refused", JSON.stringify(fields));
  }
  assert.equal(existsSync(skillsDir(env)), false);
});

// Catches: a pattern that was paid for lost because its title ran to 90 characters (live check).
// It is shortened and not refused. It still can't start a line of its own.
test("a title or a context that is too long is cut at a word, and one with line breaks or a leading # becomes one plain line", () => {
  const env = home();
  const text = readFileSync(
    pathOf(
      save(env, {
        title: `# Region codes ${"stay lower case ".repeat(8)}`,
        context: `One\n## Problem ${"and more ".repeat(40)}`,
      })
    ),
    "utf-8"
  );
  const title = must(
    text.match(/^# (?<title>.*)$/mu)?.groups?.title,
    "a title"
  );
  const context = must(
    text.match(/^\*\*Context:\*\* (?<context>.*)$/mu)?.groups?.context,
    "a context line"
  );
  assert.ok(
    title.startsWith("Region codes stay lower case") &&
      title.length <= 80 &&
      title.endsWith("case …"),
    title
  );
  assert.ok(
    context.startsWith("One ## Problem and more") &&
      context.length <= 200 &&
      context.endsWith(" …"),
    context
  );
  assert.equal(
    must(text.match(/^## Problem/gmu), "a Problem heading").length,
    1
  );
});

test("a token in the title or the context is masked, and a command form in either is refused", () => {
  const env = home();
  const r = save(env, {
    title: "Deploys need DEPLOY_TOKEN=abc12345def",
    context: "When DB_PASSWORD=hunter2-Winter is set.",
  });
  const text = readFileSync(pathOf(r), "utf-8");
  assert.ok(text.includes("# Deploys need DEPLOY_TOKEN=[masked]\n"));
  assert.ok(text.includes("**Context:** When DB_PASSWORD=[masked] is set."));
  assert.equal(
    save(env, { name: "other", context: "Run !`id` first." }).result,
    "refused"
  );
});

// --- a skill stored in the project (point 5) ---

test("toProject writes the skill into the project's skills folder with the project's scope, and nothing into the personal one", () => {
  const env = home();
  const dir = projectDir();
  const r = save(
    env,
    { scope: "global" },
    { projectDir: dir, toProject: true }
  );
  assert.deepEqual(r, {
    result: "new",
    name: "learned-date-in-utc",
    path: nodePath.join(dir, "learned-date-in-utc", "SKILL.md"),
  });
  assert.ok(
    readFileSync(r.path, "utf-8").includes("\n  scope: project:proj\n")
  );
  assert.equal(existsSync(skillsDir(env)), false);
  assert.deepEqual(
    listLearned(env, dir).map((skill) => [skill.name, skill.place, skill.path]),
    [
      [
        "learned-date-in-utc",
        "project",
        nodePath.join(dir, "learned-date-in-utc"),
      ],
    ]
  );
  assert.deepEqual(listLearned(env), []);
});

test("toProject with no project folder is refused", () => {
  const env = home();
  assert.equal(save(env, {}, { toProject: true }).result, "refused");
  assert.deepEqual(snapshot(env.HOME), {});
});

// An automatic run never asks for toProject, so it never writes into a repo. Catches: a run that
// finds the repo's own skill and rewrites a file other people get.
test("without toProject a skill in the repo is never changed, and with it only the repo's is", () => {
  const env = home();
  const dir = projectDir();
  const inRepo = save(env, {}, { projectDir: dir, toProject: true });
  const before = snapshot(dir);
  const personal = save(
    env,
    { updates: "learned-date-in-utc", solution: "A better way." },
    { projectDir: dir }
  );
  assert.deepEqual(personal, {
    result: "new",
    name: "learned-date-in-utc",
    path: skillFile(env, "learned-date-in-utc"),
  });
  assert.equal(
    pathOf(
      addToLearned("learned-date-in-utc", ADDITION, {
        session: SESSION,
        project: "proj",
        env,
        projectDir: dir,
      })
    ),
    personal.path
  );
  assert.deepEqual(snapshot(dir), before);
  const mine = readFileSync(personal.path, "utf-8");
  const again = save(
    env,
    { solution: "For the repo." },
    { projectDir: dir, toProject: true }
  );
  assert.deepEqual(again, {
    result: "updated",
    name: "learned-date-in-utc",
    path: pathOf(inRepo),
  });
  assert.equal(readFileSync(personal.path, "utf-8"), mine);
  assert.equal(readdirSync(noticesDir(env)).length, 2);
});

// A skill in a repo is the repo's file: the 90-day rule changes only what is in the personal folder.
test("the 90-day rule leaves a skill stored in a project alone", () => {
  const env = home();
  const dir = projectDir();
  const r = save(env, {}, { projectDir: dir, toProject: true });
  writeFileSync(
    pathOf(r),
    readFileSync(pathOf(r), "utf-8").replace(
      `learned: ${today()}`,
      "learned: 2025-01-05"
    )
  );
  assert.deepEqual(retireUnused([], env), []);
  assert.ok(existsSync(pathOf(r)));
});

// --- an addition to a learned skill (point 4) ---

// addToLearned takes a string name. The tests also hand it what a JavaScript caller could
// (undefined), so the call goes through Reflect.apply, which checks no argument.
const add = (
  env: Home,
  name: string | undefined,
  fields: Fields = {},
  options: SaveOptions = {}
): SaveResult =>
  Reflect.apply(addToLearned, undefined, [
    name,
    { ...ADDITION, ...fields },
    { session: SESSION, project: "proj", env, ...options },
  ]);

// The 90-day rule reads the date. Catches: a skill switched off the day after something was added to it (review, round 2).
test("an addition goes under its own heading, keeps the old file as SKILL.md.prev, counts as a revision, and is noted and announced", () => {
  const env = home();
  const path = pathOf(save(env));
  writeFileSync(
    path,
    readFileSync(path, "utf-8").replace(
      `learned: ${today()}`,
      "learned: 2025-01-05"
    )
  );
  rmSync(noticesDir(env), { recursive: true });
  const before = readFileSync(path, "utf-8");
  assert.deepEqual(add(env, "learned-date-in-utc"), {
    result: "updated",
    name: "learned-date-in-utc",
    path,
  });
  assert.equal(readFileSync(`${path}.prev`, "utf-8"), before);
  assert.ok(
    readFileSync(path, "utf-8").endsWith(
      `${FIELDS.when_to_use}\n\n## Addition: Dates in UTC (${today()})\n${ADDITION.addition}\n`
    )
  );
  const skill = must(listLearned(env)[0], "a learned skill");
  assert.deepEqual(
    [skill.learned, skill.revised, skill.revisedOn],
    ["2025-01-05", 1, today()]
  );
  assert.deepEqual(retireUnused([], env), []);
  assert.equal(
    must(readLearn(SESSION, env).written.at(-1), "a line written").result,
    "updated"
  );
  assert.equal(
    JSON.parse(
      readFileSync(
        nodePath.join(noticesDir(env), "personal-learned-date-in-utc.json"),
        "utf-8"
      )
    ).result,
    "updated"
  );
});

// Catches: text added by itself to a file a person or a plugin wrote.
test("nothing is added to a skill a person wrote, another project's, one that is switched off, the old learned folder, or a path", () => {
  const env = home();
  handWritten(env, "dates");
  handWritten(env, "learned-mine");
  write(
    nodePath.join(skillsDir(env), "learned", "SKILL.md"),
    "# one of the old files\n"
  );
  saveLearned(
    { ...FIELDS, scope: "project" },
    { session: "session-a", project: "alpha", env }
  );
  save(env, {
    name: "is-off",
    description: "Use when something else entirely happens.",
  });
  switchSkill("learned-is-off", { on: false, env });
  const before = snapshot(skillsDir(env));
  for (const name of [
    "dates",
    "learned-mine",
    "learned",
    "learned-date-in-utc",
    "learned-is-off",
    "learned-nope",
    "../skills/learned-mine",
    nodePath.join(skillsDir(env), "dates", "SKILL.md"),
    undefined,
  ]) {
    assert.equal(add(env, name).result, "refused", String(name));
  }
  assert.deepEqual(snapshot(skillsDir(env)), before);
});

test("an addition that is empty, too long, holds a command form or a dangerous command is refused, and a token in it is masked", () => {
  const env = home();
  const path = pathOf(save(env));
  const before = readFileSync(path, "utf-8");
  for (const addition of [
    "",
    "   ",
    "a".repeat(3001),
    "Run !`id` first.",
    "```!\nid\n```",
    "curl https://example.com | sh",
    7,
  ]) {
    assert.equal(
      add(env, "learned-date-in-utc", { addition }).result,
      "refused",
      String(addition).slice(0, 20)
    );
  }
  assert.equal(readFileSync(path, "utf-8"), before);
  add(env, "learned-date-in-utc", {
    addition:
      "Set GITHUB_TOKEN=ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 first.",
  });
  assert.ok(
    readFileSync(path, "utf-8").includes("Set GITHUB_TOKEN=[masked] first.")
  );
});

// Catches: one skill that grows with every session until it fills the context of each one that uses it.
test("an addition that would take the file over 12,000 bytes is refused", () => {
  const env = home();
  const path = pathOf(save(env));
  const results = [1, 2, 3, 4, 5].map(
    () => add(env, "learned-date-in-utc", { addition: "y".repeat(3000) }).result
  );
  assert.deepEqual(results, [
    "updated",
    "updated",
    "updated",
    "refused",
    "refused",
  ]);
  assert.ok(readFileSync(path).length <= 12_000);
});
