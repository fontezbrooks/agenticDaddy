// Tests for `ad.ts red` and `ad.ts done` (plugin spec 6.5, 6.7). Phase 2 plan T3.
// Each check is a real command, run by the real CLI in a temporary repo.
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { plan, read, run, repo } from "./ad-run-run.ts";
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

const TIME = "\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z";

const FAIL = "node -e \"console.log('not ok 1'); process.exit(1)\"";

const PASS = "echo all good";

// --- done ---

test("done ticks the box when the check exits 0, and writes a Done line under the task", () => {
  const home = tmp();
  const file = plan(home, [task(1, { check: PASS }), task(2)]);
  const r = run(home, ["done", "T1"]);
  assert.equal(r.status, 0, r.stderr);
  const text = read(file);
  assert.match(
    text,
    new RegExp(
      `^- \\[x\\] T1 task 1\\n(  .*\\n)*  Review focus: nothing\\n  Done: ${TIME} exit 0 all good\\n\\n- \\[ \\] T2 task 2\\n`,
      "mu"
    )
  );
  assert.equal(
    text.split("\n")[1],
    "status: approved",
    "one task is still open"
  );
});

// Catches: a box ticked when the check failed.
test("done leaves the plan byte-for-byte unchanged when the check exits 1, and exits 1", () => {
  const home = tmp();
  const file = plan(home, [task(1, { check: FAIL })]);
  const before = read(file);
  const r = run(home, ["done", "T1"]);
  assert.equal(r.status, 1);
  assert.equal(read(file), before);
  assert.match(r.stdout, /not ok 1/u);
});

// K7 of the port spec's F17. Catches: exit 1 read as a pass on the last task, so the plan is
// called done while its check fails.
test("done on the last task whose check exits 1 says it is not ticked and leaves the plan open", () => {
  const home = tmp();
  const file = plan(home, [task(1, { check: "test -f no-such-file" })]);
  const r = run(home, ["done", "T1"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /T1 is not ticked: its check exited 1\./u);
  assert.doesNotMatch(read(file), /^status: done$/mu);
  assert.doesNotMatch(read(file), /- \[x\] T1/u);
});

test("done exits with the check's own exit code", () => {
  const home = tmp();
  plan(home, [task(1, { check: "exit 7" })]);
  assert.equal(run(home, ["done", "T1"]).status, 7);
});

// Catches: a box ticked on a plan nobody approved.
test("done and red on a draft plan exit 1 and do not run the check", () => {
  const home = tmp();
  const marker = path.join(tmp(), "ran");
  const file = plan(home, [task(1, { check: `touch ${marker}` })], "standard");
  const before = read(file);
  for (const command of ["done", "red"]) {
    const r = run(home, [command, "T1"]);
    assert.equal(r.status, 1, command);
    assert.match(r.stderr, /draft.*\/ad:implement/u);
  }
  assert.equal(existsSync(marker), false);
  assert.equal(read(file), before);
});

// Catches: a new test ticked with no failing run on record (plugin spec 6.7).
test("done on a Test: new task with no Red line exits 1 and does not run the check", () => {
  const home = tmp();
  const marker = path.join(tmp(), "ran");
  const file = plan(home, [
    task(1, {
      test: "new",
      catches: "an empty slug",
      check: `touch ${marker}`,
    }),
  ]);
  const before = read(file);
  const r = run(home, ["done", "T1"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ad\.ts red T1/u);
  assert.equal(existsSync(marker), false);
  assert.equal(read(file), before);
});

test("done on an already ticked task exits 1 and does not run the check again", () => {
  const home = tmp();
  const counter = path.join(tmp(), "runs");
  const file = plan(home, [
    task(1, { check: `echo run >> ${counter}` }),
    task(2),
  ]);
  assert.equal(run(home, ["done", "T1"]).status, 0);
  const before = read(file);
  assert.equal(run(home, ["done", "T1"]).status, 1);
  assert.equal(readFileSync(counter, "utf-8"), "run\n");
  assert.equal(read(file), before);
});

test("done on the last task sets status: done, in any order", () => {
  const home = tmp();
  const file = plan(home, [task(1), task(2)]);
  assert.equal(run(home, ["done", "T2"]).status, 0);
  assert.match(
    read(file),
    /^- \[ \] T1 task 1$/mu,
    "T1 is not ticked by ticking T2"
  );
  assert.equal(read(file).split("\n")[1], "status: approved");
  assert.equal(run(home, ["done", "T1"]).status, 0);
  assert.equal(read(file).split("\n")[1], "status: done");
});

test("done with exit 0 clears unverified in the state and stores the check", () => {
  const home = tmp();
  plan(home, [task(1, { check: PASS })]);
  writeState(home, {
    ...readState(home),
    changed: [path.join(repo, "src", "a.ts")],
    unverified: true,
  });
  run(home, ["done", "T1"]);
  const s = readState(home);
  assert.deepEqual(
    [s.unverified, s.lastCheck, s.checks],
    [false, { command: PASS, exit: 0 }, [{ command: PASS, exit: 0 }]]
  );
});

test("done with exit 1 stores the failed check, so the verify hook blocks the stop", () => {
  const home = tmp();
  plan(home, [task(1, { check: FAIL })]);
  writeState(home, {
    ...readState(home),
    changed: [path.join(repo, "src", "a.ts")],
    unverified: false,
  });
  run(home, ["done", "T1"]);
  assert.deepEqual(readState(home).lastCheck, { command: FAIL, exit: 1 });
  const stop = dispatch(
    ["Stop", "verify"],
    { ...fixture("Stop/stop.json"), session_id: SESSION, cwd: repo },
    home
  );
  assert.match(JSON.parse(stop.stdout).reason, /The last check failed/u);
});

test("the check runs in the plan's worktree, not in the folder ad.ts was called from", () => {
  const home = tmp();
  const file = plan(home, [task(1, { check: "pwd" })]);
  const r = run(home, ["done", "T1", "--plan", file], tmp());
  assert.equal(r.status, 0, r.stderr);
  assert.match(
    read(file),
    new RegExp(`^  Done: ${TIME} exit 0 ${repo}$`, "mu")
  );
});

test("a token in the check's last line is masked in the plan, and the line is cut at 200 characters", () => {
  const home = tmp();
  // The token comes from a file, so the only place it could reach the plan is the check's output.
  const secret = write(
    path.join(tmp(), "out.txt"),
    "token ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789\n"
  );
  const file = plan(home, [
    task(1, { check: `cat ${secret}` }),
    task(2, { check: `node -e "console.log('z'.repeat(500))"` }),
  ]);
  run(home, ["done", "T1"]);
  run(home, ["done", "T2"]);
  const text = read(file);
  assert.equal(text.includes("ghp_"), false);
  assert.match(text, /exit 0 token \[masked\]$/mu);
  assert.match(text, /exit 0 z{200}$/mu);
});

// P4 of the port spec: the u flag of D8 changes how a class reads a character beyond U+FFFF.
// Catches: a value class that stops at an emoji, so the rest of the password reaches the plan.
test("a password that holds a character beyond U+FFFF in the check's last line is masked in the plan", () => {
  const home = tmp();
  const secret = write(
    path.join(tmp(), "out.txt"),
    "PASSWORD=hunter\u{1F984}2secret\n"
  );
  const file = plan(home, [task(1, { check: `cat ${secret}` })]);
  run(home, ["done", "T1"]);
  const text = read(file);
  assert.equal(text.includes("2secret"), false);
  assert.equal(text.includes("hunter"), false);
  assert.match(text, /exit 0 PASSWORD=\[masked\]$/mu);
});

test("the check's standard output and standard error are both printed", () => {
  const home = tmp();
  plan(home, [task(1, { check: "echo to-out; echo to-err >&2" })]);
  const r = run(home, ["done", "T1"]);
  assert.match(r.stdout + r.stderr, /to-out[\s\S]*to-err/u);
});

// --- red ---

test("red records a Red line when the check exits 1, and leaves the box unticked", () => {
  const home = tmp();
  const file = plan(home, [
    task(1, { test: "new", catches: "an empty slug", check: FAIL }),
  ]);
  const r = run(home, ["red", "T1"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(
    read(file),
    new RegExp(
      `^- \\[ \\] T1 task 1\\n(  .*\\n)*  Review focus: nothing\\n  Red: ${TIME} exit 1 not ok 1\\n`,
      "mu"
    )
  );
  assert.equal(
    readState(home).lastCheck,
    null,
    "a failing run that was asked for is not a failed check"
  );
});

// Catches: red accepting a test that already passes, so it proves nothing.
test("red exits 1 and records nothing when the check exits 0", () => {
  const home = tmp();
  const file = plan(home, [
    task(1, { test: "new", catches: "an empty slug", check: PASS }),
  ]);
  const before = read(file);
  const r = run(home, ["red", "T1"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /passes before the change/u);
  assert.equal(read(file), before);
});

test("red then done on a Test: new task ticks it", () => {
  const home = tmp();
  const flag = path.join(tmp(), "fixed");
  const file = plan(home, [
    task(1, {
      test: "new",
      catches: "an empty slug",
      check: `test -f ${flag}`,
    }),
  ]);
  assert.equal(run(home, ["red", "T1"]).status, 0);
  write(flag, "");
  assert.equal(run(home, ["done", "T1"]).status, 0);
  const text = read(file);
  assert.match(
    text,
    new RegExp(
      `^- \\[x\\] T1 task 1\\n(  .*\\n)*  Red: ${TIME} exit 1\\n  Done: ${TIME} exit 0\\n`,
      "mu"
    )
  );
  assert.equal(text.split("\n")[1], "status: done");
});

test("a second red replaces the first Red line", () => {
  const home = tmp();
  const message = path.join(tmp(), "message");
  const file = plan(home, [
    task(1, {
      test: "new",
      catches: "an empty slug",
      check: `cat ${message}; exit 1`,
    }),
  ]);
  write(message, "first failure\n");
  run(home, ["red", "T1"]);
  write(message, "second failure\n");
  run(home, ["red", "T1"]);
  const reds = read(file)
    .split("\n")
    .filter((line) => line.startsWith("  Red:"));
  assert.equal(reds.length, 1);
  assert.match(must(reds[0], "reds[0]"), /exit 1 second failure$/u);
});

// --- both ---

test("an unknown task or no plan exits 1, and a missing task id exits 2", () => {
  const home = tmp();
  assert.equal(run(home, ["done", "T1"]).status, 1, "no plan");
  plan(home, [task(1)]);
  for (const command of ["done", "red"]) {
    const r = run(home, [command, "T9"]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /T9/u);
    assert.equal(run(home, [command]).status, 2);
  }
});

// --- phase 7: a check passes guard's rules ---

// A repo with one uncommitted change, and a plan whose file got this check after plan new wrote it:
// plan new refuses such a check, so a hand-made file stands for one that came in another way.
const dirtyRepoWithCheck = (home: string, check: string) => {
  const own = gitRepo();
  const change = write(
    path.join(own, "src", "a.ts"),
    "export const a = 2; // not committed\n"
  );
  const file = write(
    path.join(plansDir(home, path.basename(own)), "2026-12-15-x.md"),
    `---\nstatus: approved\napproved: x, by: typed\nsize: small\nworktree: ${own}\nbranch: main\ndesign: none\n---\n${body([task(1, { check, test: "new", catches: "x" })])}`
  );
  return { own, change, file };
};

// Catches: a plan's check doing what guard stops everywhere else. On main this lost the change.
test("red and done refuse a check guard would deny, with guard's reason, and the uncommitted change survives", () => {
  for (const [check, reason] of [
    ["git reset --hard", /git reset would delete uncommitted changes/u],
    [
      "node --test && git checkout -- .",
      /git checkout would delete uncommitted changes/u,
    ],
    ["git clean -fd; true", /git clean would delete uncommitted changes/u],
    ["rm -rf ~/", /rm -rf on ~\/ would delete far more/u],
    ["git push --force origin main", /forced push to main/u],
    ["git commit --no-verify -m x", /--no-verify/u],
  ] as const) {
    const home = tmp();
    const { own, change, file } = dirtyRepoWithCheck(home, check);
    write(
      file,
      readFileSync(file, "utf-8").replace(
        "  Review focus: nothing\n",
        "  Review focus: nothing\n  Red: 2026-12-15T10:00:00.000Z exit 1 x\n"
      )
    );
    const before = read(file);
    for (const command of ["red", "done"]) {
      const r = run(home, [command, "T1"], own);
      assert.equal(r.status, 1, `${command}: ${check}`);
      assert.match(r.stderr, reason);
      assert.match(r.stderr, /^T1: agenticDaddy guard: /mu);
      assert.equal(r.stdout, "", "nothing ran");
    }
    assert.equal(read(change), "export const a = 2; // not committed\n");
    assert.equal(read(file), before);
  }
});

// Catches: a check let through because the work tree is clean right now, and then run after an edit in the same line.
test("a check that resets is refused in a clean work tree too", () => {
  const home = tmp();
  const { own } = dirtyRepoWithCheck(
    home,
    "echo lost > src/a.ts && git reset --hard"
  );
  git(own, "checkout", "--", ".");
  const r = run(home, ["red", "T1"], own);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /guard: git reset/u);
});

// Catches: a variable in front of the command switching the rule off. The model writes that command.
test("AGENTICDADDY_DISABLED=guard in front of ad.ts does not let the check through", () => {
  const home = tmp();
  const { own, change } = dirtyRepoWithCheck(home, "git reset --hard");
  for (const extra of [
    { AGENTICDADDY_DISABLED: "guard" },
    { AGENTICDADDY: "off" },
    { AGENTICDADDY_PROFILE: "observe" },
  ]) {
    assert.equal(ad(["red", "T1"], { home, cwd: own, extra }).status, 1);
  }
  assert.match(read(change), /not committed/u);
});
