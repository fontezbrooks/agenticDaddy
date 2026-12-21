// Tests for `ad.ts plan new | status | abandon` (plugin spec 6.2, 6.4, 11). Phase 2 plan T2.
// Every test runs the real CLI in a temporary repo with its own HOME.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { parseHeader } from "../hooks/lib/record.ts";
import {
  TRANSCRIPT,
  newPlan,
  only,
  project,
  repo,
  status,
  files,
  frontOf,
} from "./ad-plan-run.ts";
import {
  ad,
  body,
  task,
  plansDir,
  dispatch,
  fixture,
  git,
  gitRepo,
  tmp,
  write,
  readState,
  writeState,
  SESSION,
  must,
} from "./helpers.ts";

// A plan whose tasks were all ticked `ageMs` ago, written by hand: no command back-dates a Done line.
const finished = (home: string, name: string, ageMs: number) => {
  const at = new Date(Date.now() - ageMs).toISOString();
  const tasks = [1, 2].map(
    (n) => `${task(n).replace("- [ ]", "- [x]")}  Done: ${at} exit 0 ok\n`
  );
  return write(
    path.join(plansDir(home, project), name),
    `---\nstatus: done\napproved: ${at}, by: size\nsize: small\nworktree: ${repo}\nbranch: main\ndesign: none\n---\n${body(tasks, "Finished work")}`
  );
};

// --- plan new ---

test("a valid small plan is written as approved, by: size", () => {
  const home = tmp();
  const r = newPlan(home, [task(1), task(2)], { size: "small" });
  assert.equal(r.status, 0, r.stderr);
  const file = only(home);
  const front = frontOf(file);
  assert.equal(front[1], "status: approved");
  assert.match(
    must(front[2], "front[2]"),
    /^approved: \d{4}-\d\d-\d\dT[\d:.]+Z, by: size$/u
  );
  assert.deepEqual(front.slice(3), [
    "size: small",
    `worktree: ${repo}`,
    "branch: main",
    "design: none",
    "---",
  ]);
  assert.ok(
    r.stdout.includes(file) && /approved, by: size/u.test(r.stdout),
    r.stdout
  );
  assert.match(readFileSync(file, "utf-8"), /\nRulings:\n$/u);
});

// Catches: a standard plan created as approved while a person is there, which lets the model run its own plan.
test("a valid standard plan in an attended session is written as draft with an empty approved line", () => {
  const home = tmp();
  const r = newPlan(home, [task(1), task(2), task(3), task(4)]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(frontOf(only(home)).slice(1, 4), [
    "status: draft",
    "approved:",
    "size: standard",
  ]);
  assert.match(r.stdout, /draft/u);
  assert.match(r.stdout, /\/ad:implement/u);
});

test("a large plan in an attended session is a draft too, with the design path it was given", () => {
  const home = tmp();
  newPlan(home, [task(1)], {
    size: "large",
    more: ["--design", "docs/design/x.md"],
  });
  const front = frontOf(only(home));
  assert.deepEqual(
    [front[1], front[3], front[6]],
    ["status: draft", "size: large", "design: docs/design/x.md"]
  );
});

test("a standard plan in a bot or headless session is approved, by: unattended", () => {
  const bot = tmp();
  writeState(bot, { kind: "bot" });
  newPlan(bot, [task(1)]);
  assert.match(
    must(frontOf(only(bot))[2], "frontOf(only(bot))[2]"),
    /^approved: \S+, by: unattended$/u
  );
  assert.equal(frontOf(only(bot))[1], "status: approved");
  // No state yet: the kind comes from the environment the command runs in.
  const headless = tmp();
  newPlan(headless, [task(1)], {
    extra: { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" },
  });
  assert.match(
    must(frontOf(only(headless))[2], "frontOf(only(headless))[2]"),
    /by: unattended$/u
  );
});

// Catches: the model approving its own plan by putting a variable in front of the command.
test("the kind the load rule recorded wins over the command's environment", () => {
  const home = tmp();
  writeState(home, { kind: "attended" });
  newPlan(home, [task(1)], { extra: { AGENTICDADDY_KIND: "bot" } });
  assert.deepEqual(frontOf(only(home)).slice(1, 3), [
    "status: draft",
    "approved:",
  ]);
});

// Catches: a plan the format check rejected being written anyway.
test("an invalid plan writes no file and exits 1 with the problem on standard error", () => {
  const home = tmp();
  const r = newPlan(home, [task(1), task(2, { test: "new", catches: "" })]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^T2\b.*Catches/mu);
  assert.equal(r.stdout, "");
  assert.deepEqual(files(home), []);
  assert.equal(readState(home), null);
});

test("--size small with 4 tasks exits 1 and writes nothing", () => {
  const home = tmp();
  const r = newPlan(home, [task(1), task(2), task(3), task(4)], {
    size: "small",
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /small.*3 tasks/u);
  assert.deepEqual(files(home), []);
});

// Phase 7. Catches: a person approving a plan whose check is refused only when the work is under way.
test("a plan whose check guard would deny is not written, and every such task is named", () => {
  const home = tmp();
  const r = newPlan(home, [
    task(1, { check: "git reset --hard" }),
    task(2),
    task(3, { check: "npm test && rm -rf /" }),
  ]);
  assert.equal(r.status, 1);
  assert.match(
    r.stderr,
    /^T1: agenticDaddy guard: git reset would delete uncommitted changes/mu
  );
  assert.match(
    r.stderr,
    /^T3: agenticDaddy guard: rm -rf on \/ would delete/mu
  );
  assert.equal(/^T2\b/mu.test(r.stderr), false);
  assert.deepEqual(files(home), []);
});

// Catches: a rule that refuses the checks plans are made of.
test("checks that only look are written: a test run, a reset without --hard, a scratch folder removed", () => {
  const checks = [
    "node --test test/a.test.js",
    "test -s reports/run.png",
    "git diff --exit-code",
    "rm -rf /tmp/ad-out && mkdir /tmp/ad-out",
  ];
  for (const check of checks) {
    assert.equal(newPlan(tmp(), [task(1, { check })]).status, 0, check);
  }
});

// Catches: front matter sent by the model (status: approved) being kept.
test("a body that brings its own front matter is refused", () => {
  const home = tmp();
  const r = ad(["plan", "new", "--size", "standard"], {
    home,
    cwd: repo,
    input: `---\nstatus: approved\napproved: now, by: typed\n---\n${body([task(1)])}`,
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /front matter/u);
  assert.deepEqual(files(home), []);
});

// Catches: evidence that only red and done may write (a tick, a Red: or Done: line) arriving in a new plan's body.
test("a body with a ticked task, a Red line or a Done line is refused", () => {
  const home = tmp();
  const bodies = {
    ticked: body([task(1).replace("- [ ]", "- [x]")]),
    red: body([
      `${task(1, {
        test: "new",
        catches: "an empty slug",
      })}  Red: supplied in body\n`,
    ]),
    done: body([`${task(1)}  Done: 2026-12-14T10:00:00.000Z exit 0 ok\n`]),
  };
  for (const [name, input] of Object.entries(bodies)) {
    const r = ad(["plan", "new", "--size", "small"], {
      home,
      cwd: repo,
      input,
    });
    assert.equal(r.status, 1, name);
    assert.match(r.stderr, /^T1\b.*(?:ticked|Red:|Done:)/mu, name);
  }
  assert.deepEqual(files(home), []);
});

test("a missing or unknown --size, or a missing subcommand, is a usage error", () => {
  const home = tmp();
  for (const args of [
    ["plan", "new"],
    ["plan", "new", "--size", "tiny"],
    ["plan"],
    ["plan", "approve"],
    ["plan", "new", "--size", "small", "--approve"],
  ]) {
    const r = ad(args, { home, cwd: repo, input: body([task(1)]) });
    assert.equal(r.status, 2, args.join(" "));
  }
  assert.deepEqual(files(home), []);
});

// Catches: a plan showing up as an untracked file in someone's repo.
test("the file lands in plans/<project>/ under HOME and nothing appears in the repo", () => {
  const home = tmp();
  const own = gitRepo();
  newPlan(home, [task(1)], { cwd: path.join(own, "src") });
  const names = files(home, path.basename(own));
  assert.equal(names.length, 1);
  assert.match(
    must(names[0], "names[0]"),
    /^\d{4}-\d\d-\d\d-add-slugify\.md$/u
  );
  assert.equal(git(own, "status", "--porcelain"), "");
  assert.equal(
    readFileSync(
      path.join(plansDir(home, path.basename(own)), must(names[0], "names[0]")),
      "utf-8"
    ).split("\n")[4],
    `worktree: ${own}`
  );
});

// Catches: two plans with the same title overwriting each other.
test("a second plan with the same title gets a different file name", () => {
  const home = tmp();
  newPlan(home, [task(1, { title: "first version" })], { size: "small" });
  newPlan(home, [task(1, { title: "second version" })], { size: "small" });
  const names = files(home);
  assert.equal(names.length, 2);
  const text = (suffix: string) =>
    readFileSync(
      path.join(
        plansDir(home, project),
        must(
          names.find((name) => name.endsWith(suffix)),
          "names.find((name) => name.endsWith(suffix))"
        )
      ),
      "utf-8"
    );
  assert.ok(text("-add-slugify.md").includes("first version"));
  assert.ok(text("-add-slugify-2.md").includes("second version"));
});

// Catches: a bare /ad:implement approving a draft the person has forgotten (plan decision 6).
test("an older draft for this worktree becomes abandoned, and a draft for another worktree does not", () => {
  const home = tmp();
  // same project name, another worktree path
  const other = gitRepo(path.join(tmp(), project));
  newPlan(home, [task(1)], { title: "Old idea" });
  newPlan(home, [task(1)], { title: "Elsewhere", cwd: other });
  newPlan(home, [task(1)], { title: "New idea" });
  // oxlint-disable-next-line no-shadow -- the name main gave it; this test does not call the status helper
  const status = Object.fromEntries(
    files(home).map((name) => [
      name.replaceAll(/^\d{4}-\d\d-\d\d-|\.md$/gu, ""),
      readFileSync(path.join(plansDir(home, project), name), "utf-8").split(
        "\n"
      )[1],
    ])
  );
  assert.deepEqual(status, {
    "old-idea": "status: abandoned",
    elsewhere: "status: draft",
    "new-idea": "status: draft",
  });
});

test("plan new sets activePlan in the state", () => {
  const home = tmp();
  newPlan(home, [task(1)]);
  assert.equal(readState(home).activePlan, only(home));
});

test("plan status on a plan with T1 ticked names T2 as next, in full", () => {
  const home = tmp();
  newPlan(home, [
    task(1),
    task(2, {
      title: "wire it up",
      change: "call slugify from the router.",
      check: "node --test test/router.test.js",
    }),
    task(3),
    task(4),
  ]);
  const file = only(home);
  write(file, readFileSync(file, "utf-8").replace("- [ ] T1", "- [x] T1"));
  const r = status(home);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split("\n");
  assert.equal(
    lines[0],
    `Plan: ${file} (status: draft, 1/4 tasks done, next: T2 wire it up)`
  );
  assert.ok(
    r.stdout.includes("# Add slugify\nGoal: a goal.\nConstraints: none.")
  );
  assert.ok(
    r.stdout.includes(
      "- [x] T1 task 1\n- [ ] T2 wire it up\n- [ ] T3 task 3\n- [ ] T4 task 4"
    )
  );
  assert.ok(
    r.stdout.includes(
      "Next task:\n- [ ] T2 wire it up\n  Files: src/f2.js\n  Change: call slugify from the router.\n  Test: none   Catches: n/a\n  Check: node --test test/router.test.js   Expected: exit 0\n  Review focus: nothing\n"
    )
  );
  assert.equal(
    r.stdout.includes("Change: do the thing."),
    false,
    "only the next task is printed in full"
  );
});

// The implement skill opens with this command's output. A non-zero exit would replace the skill's text with an error (spike S3).
test("plan status with no plan prints Plan: none and exits 0", () => {
  const r = status(tmp());
  assert.deepEqual([r.status, r.stdout], [0, "Plan: none\n"]);
});

test("plan status on a draft, attended, ends with the waiting line", () => {
  const home = tmp();
  newPlan(home, [task(1)]);
  assert.ok(
    status(home).stdout.endsWith(
      "\nWaiting for approval: the person types /ad:implement.\n"
    )
  );
  // An approved plan has no waiting line.
  const small = tmp();
  newPlan(small, [task(1)], { size: "small" });
  assert.equal(/Waiting for approval/u.test(status(small).stdout), false);
  assert.match(status(small).stdout, /^Approved: \S+, by: size$/mu);
});

// Open question 2: a draft that waited more than 7 days is shown as stale.
test("plan status on a draft more than 7 days old says it is stale and names /ad:plan", () => {
  const home = tmp();
  const old = new Date(Date.now() - 9 * 86_400_000).toISOString().slice(0, 10);
  write(
    path.join(plansDir(home, project), `${old}-old.md`),
    `---\nstatus: draft\napproved:\nsize: standard\nworktree: ${repo}\nbranch: main\ndesign: none\n---\n${body([task(1)])}`
  );
  const out = status(home).stdout;
  assert.match(out, /more than 7 days old/u);
  assert.match(out, /\/ad:plan/u);
  assert.equal(/Waiting for approval/u.test(out), false);
});

test("plan status shows the rulings, and stays under 4,000 characters with the waiting line kept", () => {
  const home = tmp();
  newPlan(
    home,
    Array.from({ length: 30 }, (_, i) =>
      task(i + 1, { title: `task ${i + 1} ${"t".repeat(150)}` })
    )
  );
  const file = only(home);
  write(
    file,
    `${readFileSync(
      file,
      "utf-8"
    )}- 2026-12-14T10:00:00.000Z keep the old flag\n`
  );
  const out = status(home).stdout;
  assert.ok(out.length <= 4000, `${out.length}`);
  assert.ok(
    out.endsWith("\nWaiting for approval: the person types /ad:implement.\n")
  );
  const short = tmp();
  newPlan(short, [task(1)]);
  write(
    only(short),
    `${readFileSync(
      only(short),
      "utf-8"
    )}- 2026-12-14T10:00:00.000Z keep the old flag\n`
  );
  assert.ok(
    status(short).stdout.includes(
      "Rulings:\n- 2026-12-14T10:00:00.000Z keep the old flag\n"
    )
  );
});

test("plan status sets activePlan when the state has none, and leaves one that is set", () => {
  const home = tmp();
  newPlan(home, [task(1)], { extra: { CLAUDE_CODE_SESSION_ID: "writer" } });
  assert.equal(readState(home), null);
  status(home);
  assert.equal(readState(home).activePlan, only(home));
  writeState(home, { activePlan: "/somewhere/else.md" });
  status(home, { more: ["--plan", only(home)] });
  assert.equal(readState(home).activePlan, "/somewhere/else.md");
});

// /ad:verify often runs in a fresh session right after the last task was ticked.
test("plan status in a fresh session finds a plan finished an hour ago, prints it as done and sets activePlan", () => {
  const home = tmp();
  finished(home, "2026-12-01-older.md", 3 * 3_600_000);
  const file = finished(home, "2026-12-02-newer.md", 3_600_000);
  const r = status(home);
  assert.equal(
    r.stdout.split("\n")[0],
    `Plan: ${file} (status: done, 2/2 tasks done)`
  );
  assert.equal(readState(home).activePlan, file);
});

test("plan status does not pick a plan finished two days ago", () => {
  const home = tmp();
  finished(home, "2026-12-01-old.md", 2 * 86_400_000);
  assert.equal(status(home).stdout, "Plan: none\n");
  assert.equal(readState(home), null);
});

test("after that plan status, a Stop event writes a record whose header names the plan and its N/N progress", () => {
  const home = tmp();
  const file = finished(home, "2026-12-02-newer.md", 3_600_000);
  status(home);
  const r = dispatch(
    ["Stop", "save"],
    {
      ...fixture("Stop/stop.json"),
      session_id: SESSION,
      cwd: repo,
      transcript_path: TRANSCRIPT,
    },
    home
  );
  assert.deepEqual([r.status, r.stdout], [0, ""]);
  const dir = path.join(home, ".claude", "agenticdaddy", "sessions", project);
  const header = must(
    parseHeader(
      readFileSync(
        path.join(
          dir,
          must(
            readdirSync(dir).find((n) => n.endsWith(".md")),
            "readdirSync(dir).find((n) => n.endsWith('.md'))"
          )
        ),
        "utf-8"
      )
    ),
    "the record header"
  );
  assert.deepEqual([header.plan, header.progress], [file, "2/2"]);
});

// --- plan abandon ---

test("plan abandon sets status: abandoned, and the plan is no longer the open one", () => {
  const home = tmp();
  newPlan(home, [task(1)]);
  const file = only(home);
  const r = ad(["plan", "abandon"], { home, cwd: repo });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(file, "utf-8").split("\n")[1], "status: abandoned");
  assert.equal(readState(home).activePlan, null);
  assert.equal(status(home).stdout, "Plan: none\n");
});

test("plan abandon on a done plan exits 1 and changes nothing", () => {
  const home = tmp();
  const file = finished(home, "2026-12-02-x.md", 60_000);
  const before = readFileSync(file, "utf-8");
  const r = ad(["plan", "abandon", "--plan", file], { home, cwd: repo });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /done/u);
  assert.equal(readFileSync(file, "utf-8"), before);
});

test("plan abandon with no plan exits 1", () => {
  assert.equal(ad(["plan", "abandon"], { home: tmp(), cwd: repo }).status, 1);
});
