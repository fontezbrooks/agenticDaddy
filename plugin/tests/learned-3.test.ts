// Tests for a learned skill on disk, part 3: from switching a skill off and on again on. Moved out
// of learned.test.ts, whole, to keep each file under 800 lines.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  mkdirSync,
  rmSync,
  renameSync,
  utimesSync,
  symlinkSync,
  appendFileSync,
} from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import {
  writeLearn,
  noticesDir,
  readLog,
  spentThisMonth,
  logPath,
} from "../hooks/lib/learn-state.ts";
import { retireUnused } from "../hooks/lib/learned-retire.ts";
import {
  saveLearned,
  switchLine,
  switchedOff,
  listLearned,
  skillsDir,
  reasonNotToRun,
  startRun,
  switchSkill,
} from "../hooks/lib/learned.ts";
import type { SwitchResult } from "../hooks/lib/learned.ts";
import { tmp, write, snapshot, must, nameOf, pathOf } from "./helpers.ts";
import type { Home, SwitchOptions } from "./learned-skills.ts";
import {
  FIELDS,
  SESSION,
  handWritten,
  home,
  save,
  LEARNED,
  agentRoot,
  daysAgo,
  learnedOn,
  projectDir,
  saveInProcess,
} from "./learned-skills.ts";

// --- switching a skill off and on again ---

// switchSkill takes a string name. The tests also hand it what a JavaScript caller could
// (undefined), so off() goes through Reflect.apply, which checks no argument.
const off = (
  env: Home,
  name: string | undefined,
  options: SwitchOptions = {}
): SwitchResult =>
  Reflect.apply(switchSkill, undefined, [name, { on: false, env, ...options }]);

const on = (env: Home, name: string, options: SwitchOptions = {}) =>
  switchSkill(name, { on: true, env, ...options });

test("disable renames SKILL.md in the skill's own folder, and enable brings back the same bytes", () => {
  const env = home();
  const path = pathOf(save(env));
  const text = readFileSync(path, "utf-8");
  assert.deepEqual(off(env, "learned-date-in-utc"), {
    result: "disabled",
    name: "learned-date-in-utc",
    path: `${path}.disabled`,
    place: "personal",
  });
  assert.deepEqual(
    readdirSync(nodePath.join(skillsDir(env), "learned-date-in-utc")),
    ["SKILL.md.disabled"]
  );
  assert.deepEqual(listLearned(env), []);
  assert.deepEqual(
    listLearned(env, undefined, ["on", "disabled", "unused"]).map((skill) => [
      skill.name,
      skill.state,
      skill.description,
    ]),
    [["learned-date-in-utc", "disabled", FIELDS.description]]
  );
  assert.equal(off(env, "learned-date-in-utc").result, "same");
  assert.deepEqual(on(env, "learned-date-in-utc"), {
    result: "enabled",
    name: "learned-date-in-utc",
    path,
    place: "personal",
  });
  assert.equal(readFileSync(path, "utf-8"), text);
  assert.equal(on(env, "learned-date-in-utc").result, "same");
});

test("a skill the 90-day rule switched off can be enabled, and can be disabled for good", () => {
  const env = home();
  learnedOn(env, "learned-old", { learned: daysAgo(91) });
  retireUnused([], env);
  assert.equal(off(env, "learned-old").result, "disabled");
  assert.deepEqual(readdirSync(nodePath.join(skillsDir(env), "learned-old")), [
    "SKILL.md.disabled",
  ]);
  assert.equal(on(env, "learned-old").result, "enabled");
  assert.equal(listLearned(env).length, 1);
});

// Catches: a skill the person brought back, switched off again by the next day's check (review).
test("a skill the person enables gets 90 days before the rule can switch it off again", () => {
  const env = home();
  const nextDay = () =>
    utimesSync(
      nodePath.join(agentRoot(env), "learned-unused.checked"),
      new Date(0),
      new Date(0)
    );
  // switched off by the rule
  learnedOn(env, "learned-old", { learned: daysAgo(200) });
  // switched off by the person
  learnedOn(env, "learned-by-hand", { learned: daysAgo(200) });
  assert.equal(off(env, "learned-by-hand").result, "disabled");
  assert.deepEqual(retireUnused([], env), ["learned-old"]);
  for (const name of ["learned-old", "learned-by-hand"]) {
    assert.equal(on(env, name).result, "enabled");
  }
  nextDay();
  assert.deepEqual(retireUnused([], env), []);
  const enabledOn = (days: number) => {
    for (const name of ["learned-old", "learned-by-hand"]) {
      utimesSync(
        nodePath.join(skillsDir(env), name, ".enabled"),
        new Date(),
        new Date(Date.now() - days * 86_400_000)
      );
    }
    nextDay();
  };
  enabledOn(90);
  assert.deepEqual(retireUnused([], env), []);
  enabledOn(91);
  assert.deepEqual(retireUnused([], env), ["learned-by-hand", "learned-old"]);
});

// A file in a repo can be committed, and the 90-day rule leaves those skills alone.
test("enabling a skill in a repo leaves no other file there", () => {
  const env = home();
  const folder = nodePath.join(tmp("ad-repo-"), ".claude", "skills");
  save(env, {}, { projectDir: folder, toProject: true });
  const before = snapshot(folder);
  assert.equal(
    off(env, "learned-date-in-utc", { projectDir: folder, toProject: true })
      .result,
    "disabled"
  );
  assert.equal(
    on(env, "learned-date-in-utc", { projectDir: folder, toProject: true })
      .result,
    "enabled"
  );
  assert.deepEqual(snapshot(folder), before);
});

test("only a learned skill is switched: not one a person wrote, not a name that is not there, not a path, and no file is overwritten", () => {
  const env = home();
  handWritten(env, "learned-mine");
  handWritten(env, "dates");
  const before = snapshot(env.HOME);
  for (const name of [
    "learned-mine",
    "dates",
    "learned-nope",
    "../skills/learned-mine",
    "",
    undefined,
  ]) {
    assert.equal(off(env, name).result, "refused", String(name));
  }
  assert.deepEqual(snapshot(env.HOME), before);
  const path = pathOf(save(env));
  write(`${path}.disabled`, "a copy somebody kept");
  assert.equal(off(env, "learned-date-in-utc").result, "refused");
  assert.equal(
    readFileSync(`${path}.disabled`, "utf-8"),
    "a copy somebody kept"
  );
});

// Catches: a skill the person disabled, back on because a run that had read it wrote it a moment later (review).
test("a skill that a run is writing is not switched, and one that was switched off is not written", () => {
  const env = home();
  const path = pathOf(save(env));
  const lock = write(
    nodePath.join(skillsDir(env), "learned-date-in-utc", ".lock"),
    "{}"
  );
  assert.equal(off(env, "learned-date-in-utc").result, "busy");
  learnedOn(env, "learned-old", { learned: daysAgo(91) });
  write(nodePath.join(skillsDir(env), "learned-old", ".lock"), "{}");
  assert.deepEqual(retireUnused([], env), []);
  assert.ok(existsSync(path));
  rmSync(lock);
  assert.equal(off(env, "learned-date-in-utc").result, "disabled");
  assert.deepEqual(
    readdirSync(nodePath.join(skillsDir(env), "learned-date-in-utc")),
    [
      "SKILL.md.disabled",
      // its own lock is gone
    ]
  );
});

// Catches: the 90-day rule, or a disable without --project, renaming a file in a repo through a link (review).
test("a learned skill that is a link to somewhere else is not switched, by a person or by the 90-day rule", () => {
  const env = home();
  const repo = tmp("ad-repo-");
  write(
    nodePath.join(repo, "learned-linked", "SKILL.md"),
    readFileSync(
      learnedOn(home(), "learned-linked", { learned: daysAgo(200) }),
      "utf-8"
    )
  );
  mkdirSync(skillsDir(env), { recursive: true });
  symlinkSync(
    nodePath.join(repo, "learned-linked"),
    nodePath.join(skillsDir(env), "learned-linked")
  );
  const before = snapshot(repo);
  const r = off(env, "learned-linked");
  assert.equal(r.result, "refused");
  assert.match(r.reason, /a link/u);
  assert.deepEqual(retireUnused([], env), []);
  assert.deepEqual(snapshot(repo), before);
});

test("a disable and an update started together never leave the skill on and off at once", async () => {
  const code = `import { switchSkill } from ${JSON.stringify(LEARNED)}; let r; do { r = switchSkill('learned-date-in-utc', { on: false }); } while (r.result === 'busy'); console.log(r.result);`;
  for (let round = 0; round < 5; round += 1) {
    const env = home();
    save(env);
    // oxlint-disable-next-line promise/avoid-new -- waits for a child process to end, as before
    const disabled = new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        ["--input-type=module", "-e", code],
        { env: { HOME: env.HOME, PATH: process.env.PATH } }
      );
      child.on("exit", resolve);
    });
    // oxlint-disable-next-line no-await-in-loop -- each round starts when the one before has ended
    await Promise.all([
      disabled,
      saveInProcess(
        env,
        { updates: "learned-date-in-utc", solution: "TEXT-OF-A" },
        "session-a"
      ),
    ]);
    const files = readdirSync(
      nodePath.join(skillsDir(env), "learned-date-in-utc")
    );
    assert.ok(
      files.includes("SKILL.md.disabled") && !files.includes("SKILL.md"),
      files.join(",")
    );
  }
});

// The open review comment on this pull request: a line built from a flag named the wrong one of the two.
test("with one name in both places, each is switched by its own line, and the other stays as it is", () => {
  const env = home();
  const dir = projectDir();
  const personal = save(env);
  const inRepo = save(env, {}, { projectDir: dir, toProject: true });
  const [repoSkill, mine] = listLearned(env, dir);
  assert.equal(
    switchLine("disable", must(repoSkill, "the skill in the repo")),
    "/ad:learn disable learned-date-in-utc --project"
  );
  assert.equal(
    switchLine("disable", must(mine, "the personal skill")),
    "/ad:learn disable learned-date-in-utc"
  );
  assert.equal(
    pathOf(off(env, "learned-date-in-utc", { projectDir: dir })),
    `${pathOf(personal)}.disabled`
  );
  assert.ok(existsSync(pathOf(inRepo)));
  assert.equal(
    on(env, "learned-date-in-utc", { projectDir: dir }).result,
    "enabled"
  );
  assert.equal(
    pathOf(
      off(env, "learned-date-in-utc", { projectDir: dir, toProject: true })
    ),
    `${pathOf(inRepo)}.disabled`
  );
  assert.ok(existsSync(pathOf(personal)));
});

// Catches: the person switches a skill off, and the next session like it brings it back.
test("a pattern the person switched off is not saved again, by its name or by what it says, and one nobody switched off is", () => {
  const env = home();
  save(env);
  off(env, "learned-date-in-utc");
  const before = snapshot(skillsDir(env));
  for (const fields of [
    {},
    { name: "midnight-dates" },
    { description: "Use when a build is slow on cold caches." },
    {
      name: "x-y-z",
      description: "Use when nothing is alike here.",
      updates: "learned-date-in-utc",
    },
  ]) {
    const r = save(env, fields, { session: "a-later-session" });
    assert.deepEqual(
      [r.result, nameOf(r)],
      ["disabled", "learned-date-in-utc"],
      JSON.stringify(fields)
    );
  }
  assert.deepEqual(snapshot(skillsDir(env)), before);
  assert.equal(
    switchedOff({ ...FIELDS, slug: "date-in-utc" }, { project: "proj", env })
      ?.name,
    "learned-date-in-utc"
  );
  assert.equal(
    save(env, {
      name: "slow-builds",
      description: "Use when a build is slow on cold caches.",
    }).result,
    "new"
  );
  on(env, "learned-date-in-utc");
  assert.equal(save(env, { solution: "Better." }).result, "updated");
});

test("a skill switched off in the repo counts too, one of another project does not, and neither does one that was only unused", () => {
  const env = home();
  const dir = projectDir();
  save(env, {}, { projectDir: dir, toProject: true });
  off(env, "learned-date-in-utc", { projectDir: dir, toProject: true });
  assert.equal(save(env, {}, { projectDir: dir }).result, "disabled");
  const other = home();
  saveLearned(
    { ...FIELDS, scope: "project" },
    { session: "session-a", project: "alpha", env: other }
  );
  off(other, "learned-date-in-utc");
  assert.equal(
    saveLearned(FIELDS, { session: "session-b", project: "beta", env: other })
      .result,
    "new"
  );
  const unused = home();
  const file = pathOf(save(unused));
  renameSync(file, `${file}.unused`);
  assert.deepEqual(
    [save(unused)].map((r) => [r.result, nameOf(r)]),
    [["new", "learned-date-in-utc-2"]]
  );
});

// Catches: a skill nobody is told about, because another repo has one of the same name (review).
test("two repos that save a skill of one name leave a notice each, and an update adds none", () => {
  const env = home();
  const dirs = [projectDir(), projectDir()];
  for (const dir of dirs) {
    save(env, {}, { projectDir: dir, toProject: true });
  }
  save(env, { solution: "Better." }, { projectDir: dirs[0], toProject: true });
  const paths = readdirSync(noticesDir(env)).map(
    (file) =>
      JSON.parse(readFileSync(nodePath.join(noticesDir(env), file), "utf-8"))
        .path
  );
  assert.deepEqual(
    paths.toSorted(),
    dirs.map((dir) => nodePath.join(dir, "learned-date-in-utc")).toSorted()
  );
});

// --- what a run keeps to ---

const logged = (env: Home, ...lines: readonly unknown[]) =>
  write(
    logPath(env),
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`
  );
const now = () => new Date().toISOString();

const hoursAgo = (n: number) =>
  new Date(Date.now() - n * 3600 * 1000).toISOString();

test("two skills in one session in 24 hours is the limit, and older ones do not count", () => {
  const env = home();
  assert.equal(reasonNotToRun(SESSION, env), "");
  writeLearn(
    SESSION,
    {
      offset: 0,
      tries: 0,
      written: [
        { name: "learned-a", result: "new", at: hoursAgo(30) },
        { name: "learned-b", result: "new", at: hoursAgo(1) },
      ],
    },
    env
  );
  assert.equal(reasonNotToRun(SESSION, env), "");
  writeLearn(
    SESSION,
    {
      offset: 0,
      tries: 0,
      written: [
        { name: "learned-a", result: "updated", at: hoursAgo(23) },
        { name: "learned-b", result: "new", at: hoursAgo(1) },
      ],
    },
    env
  );
  assert.match(reasonNotToRun(SESSION, env), /2 skills/u);
});

// Catches: a busy month that costs more than the owner was told.
test("no run starts when the next one could take the month over its limit, and last month does not count", () => {
  const env = home();
  const lastMonth = new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1) - 1000
  ).toISOString();
  logged(
    env,
    { at: lastMonth, cost: 500 },
    { at: now(), cost: 12.25 },
    { at: now(), cost: 7.25 },
    { at: now(), cost: "much" }
  );
  assert.equal(spentThisMonth(env), 19.5);
  // 19.50 and a run of at most 0.50 is 20
  assert.equal(reasonNotToRun(SESSION, env), "");
  logged(env, { at: now(), cost: 19.51 });
  assert.match(reasonNotToRun(SESSION, env), /\$20\.00 a month/u);
  assert.equal(
    reasonNotToRun(SESSION, { ...env, AGENTICDADDY_LEARN_MONTH: "40" }),
    ""
  );
  assert.equal(
    reasonNotToRun(SESSION, { ...env, CLAUDE_PLUGIN_OPTION_LEARN_MONTH: "40" }),
    ""
  );
  for (const value of ["much", "-3", ""]) {
    assert.match(
      reasonNotToRun(SESSION, { ...env, AGENTICDADDY_LEARN_MONTH: value }),
      /\$20\.00/u,
      value
    );
  }
  assert.match(
    reasonNotToRun(SESSION, { ...home(), AGENTICDADDY_LEARN_MONTH: "0" }),
    /\$0\.00/u
  );
});

test("a log that is missing or has broken lines counts what can be read", () => {
  const env = home();
  assert.equal(spentThisMonth(env), 0);
  write(
    logPath(env),
    `{broken\n\nnull\n${JSON.stringify({ at: now(), cost: 1.5 })}\n`
  );
  assert.equal(spentThisMonth(env), 1.5);
});

// Catches: two sessions that learn at the same moment and both spend the last 50 cents (review).
test("a run that is still going holds its 50 cents, and gives back what it did not spend", () => {
  const env = home();
  logged(env, { at: now(), cost: 19.2 });
  assert.equal(startRun("run-a", SESSION, env), "");
  assert.match(reasonNotToRun("learn-session-2", env), /\$20\.00 a month/u);
  assert.match(startRun("run-b", "learn-session-2", env), /\$20\.00 a month/u);
  // nothing is spent until a run says what it cost
  assert.equal(spentThisMonth(env), 19.2);
  // a run that only started has no result to read
  assert.equal(readLog(env).length, 1);
  const ended = (run: string, cost: number) =>
    appendFileSync(
      logPath(env),
      `${JSON.stringify({ at: now(), run, result: "skip", cost })}\n`
    );
  ended("run-b", 0);
  ended("run-a", 0.1);
  // 19.30 and 0.50
  assert.equal(startRun("run-c", "learn-session-2", env), "");
  assert.equal(spentThisMonth(env).toFixed(2), "19.30");
});

// Two that wrote their lines before either read them: the one whose line is first goes on.
test("of two runs that start together only the first in the log goes on", () => {
  const env = home();
  logged(env, { at: now(), cost: 19.5 });
  const start = `import { startRun } from ${JSON.stringify(LEARNED)}; console.log(startRun(process.argv[1], process.argv[1]) === '' ? 'goes on' : 'stops');`;
  const all = ["a", "b", "c", "d"].map(
    (name) =>
      // oxlint-disable-next-line promise/avoid-new -- waits for a child process to end, as before
      new Promise((resolve) => {
        const child = spawn(
          process.execPath,
          ["--input-type=module", "-e", start, `run-${name}`],
          { env: { ...process.env, ...env } }
        );
        let out = "";
        child.stdout.on("data", (chunk) => {
          out += chunk;
        });
        child.on("close", () => resolve(out.trim()));
      })
  );
  return Promise.all(all).then((results) =>
    assert.deepEqual(results.toSorted(), ["goes on", "stops", "stops", "stops"])
  );
});

const started = (minutes: number) => ({
  at: new Date(Date.now() - minutes * 60_000).toISOString(),
  run: "run-dead",
  result: "started",
});

// Catches: a worker that was killed, and 50 cents less for the rest of the month.
test("a run that died holds its 50 cents for ten minutes and no longer", () => {
  const env = home();
  logged(env, { at: now(), cost: 19.2 }, started(9));
  assert.match(reasonNotToRun(SESSION, env), /a month/u);
  logged(env, { at: now(), cost: 19.2 }, started(11));
  assert.equal(reasonNotToRun(SESSION, env), "");
  assert.equal(startRun("run-a", SESSION, env), "");
});
