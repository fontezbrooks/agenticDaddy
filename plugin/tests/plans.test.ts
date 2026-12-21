import assert from "node:assert/strict";
import path from "node:path";
// Tests for the plan parser and format check (plugin spec 6.4, 6.2, 6.7). Phase 2 plan T1.
import test from "node:test";

import { parsePlan, validatePlan, readPlan } from "../hooks/lib/plans.ts";
import { must, task, body, tmp, write } from "./helpers.ts";

const front = (worktree = "/w"): string =>
  `---\nstatus: draft\napproved:\nsize: standard\nworktree: ${worktree}\nbranch: main\ndesign: none\n---\n`;
const problems = (text: string, size = "standard"): string[] =>
  validatePlan(parsePlan(text), size);

test("a well-formed plan has no problems, and its fields are read", () => {
  const text =
    front() +
    body([
      task(1, { test: "new", catches: "an empty slug being returned" }),
      task(2, { files: "`src/a.js`, src/b.js (new)" }),
    ]);
  assert.deepEqual(problems(text), []);
  const plan = parsePlan(text);
  assert.deepEqual(
    [plan.title, plan.goal, plan.constraints],
    ["Add slugify", "a goal.", "none."]
  );
  assert.deepEqual(
    [
      plan.front.status,
      plan.front.size,
      plan.front.worktree,
      plan.front.branch,
      plan.front.design,
    ],
    ["draft", "standard", "/w", "main", "none"]
  );
  const t1 = must(plan.tasks[0], "task T1");
  const t2 = must(plan.tasks[1], "task T2");
  assert.deepEqual(
    [
      t1.id,
      t1.title,
      t1.done,
      t1.test,
      t1.catches,
      t1.check,
      t1.expected,
      t1.reviewFocus,
      t1.change,
    ],
    [
      "T1",
      "task 1",
      false,
      "new",
      "an empty slug being returned",
      "true",
      "exit 0",
      "nothing",
      "do the thing.",
    ]
  );
  assert.deepEqual(t2.files, ["src/a.js", "src/b.js"]);
  assert.deepEqual([t1.red, t1.doneLine], ["", ""]);
});

// Catches: a new test that names no break being accepted (plugin spec 6.7).
test("Test: new with an empty Catches is a problem that names the task", () => {
  for (const catches of ["", "n/a", "none"]) {
    const found = problems(
      front() + body([task(1), task(2, { test: "new", catches })])
    );
    assert.equal(found.length, 1, catches);
    assert.match(must(found[0], "a problem"), /^T2\b.*Catches/u);
  }
});

test("Test: changed with an empty Catches is a problem", () => {
  assert.match(
    must(
      problems(front() + body([task(1, { test: "changed", catches: "" })]))[0],
      "a problem"
    ),
    /^T1\b.*Catches/u
  );
});

test("Test: none needs no Catches", () => {
  assert.deepEqual(
    problems(front() + body([task(1, { test: "none", catches: "" })])),
    []
  );
});

test("a Test value other than new, changed or none is a problem", () => {
  assert.match(
    must(
      problems(front() + body([task(1, { test: "maybe" })]))[0],
      "a problem"
    ),
    /^T1\b.*Test/u
  );
});

// Catches: a task that no script can prove done (open question 3: always a command).
test("a task with no Check is a problem", () => {
  const noCheck = task(1).replace(/ {2}Check: true {3}Expected: exit 0\n/u, "");
  assert.match(
    problems(front() + body([noCheck])).join("\n"),
    /^T1\b.*Check/mu
  );
  const emptyCheck = task(1, { check: "" });
  assert.match(
    problems(front() + body([emptyCheck])).join("\n"),
    /^T1\b.*Check/mu
  );
});

test("a task with no Files, Change, Expected or Review focus is a problem for each", () => {
  const bare = "- [ ] T1 bare\n  Test: none\n  Check: true\n";
  const found = problems(front() + body([bare])).join("\n");
  for (const field of ["Files", "Change", "Expected", "Review focus"]) {
    assert.match(found, new RegExp(`^T1\\b.*${field}`, "mu"));
  }
});

test("two tasks named T2 is a problem", () => {
  assert.match(
    problems(front() + body([task(1), task(2), task(2)])).join("\n"),
    /T2.*more than once/u
  );
});

test("a plan with no title, goal, constraints or tasks is a problem for each", () => {
  const found = problems(`${front()}just some words\n`).join("\n");
  for (const want of [/title/iu, /Goal/u, /Constraints/u, /no tasks/iu]) {
    assert.match(found, want);
  }
});

// Catches: a 4-task plan labelled small, which would then skip approval (plugin spec 6.2).
test("small with 4 tasks is a problem, and the same plan as standard is not", () => {
  const text = front() + body([task(1), task(2), task(3), task(4)]);
  assert.match(problems(text, "small").join("\n"), /small.*3 tasks/u);
  assert.deepEqual(problems(text, "standard"), []);
});

test("small with 3 tasks and 6 different files is a problem", () => {
  const text =
    front() +
    body([
      task(1, { files: "a.js, b.js" }),
      task(2, { files: "c.js, d.js" }),
      task(3, { files: "e.js, f.js" }),
    ]);
  assert.match(problems(text, "small").join("\n"), /small.*5 files/u);
});

test("the same file in two tasks counts once", () => {
  const text =
    front() +
    body([
      task(1, { files: "a.js, b.js, c.js" }),
      task(2, { files: "a.js, `b.js`, d.js" }),
      task(3, { files: "e.js, a.js (new)" }),
    ]);
  // a b c d e: five files
  assert.deepEqual(problems(text, "small"), []);
});

// Catches: a checklist inside a task's text counted as a task, which makes the progress wrong.
test("a `- [ ]` line inside a task's Change text is not counted as a task", () => {
  const withList = task(1, {
    change:
      "update the checklist:\n  - [ ] first box\n  - [x] second box\n- [ ] an unindented box with no task id",
  });
  const text = front() + body([withList, task(2)]);
  assert.deepEqual(
    parsePlan(text).tasks.map((t) => t.id),
    ["T1", "T2"]
  );
  const file = write(
    path.join(tmp(), "p.md"),
    text.replace("- [ ] T2", "- [x] T2")
  );
  const plan = must(readPlan(file), "the plan");
  assert.deepEqual([plan.done, plan.total], [1, 2]);
});

test("a worktree path with a space is read whole", () => {
  const file = write(
    path.join(tmp(), "p.md"),
    front("/Users/dev/My Projects/app") + body([task(1)])
  );
  assert.equal(
    must(readPlan(file), "the plan").worktree,
    "/Users/dev/My Projects/app"
  );
  assert.equal(
    parsePlan(front("/Users/dev/My Projects/app") + body([task(1)])).front
      .worktree,
    "/Users/dev/My Projects/app"
  );
});

test("the old one-line worktree, branch, design form is still read", () => {
  const old = `---\nstatus: approved\napproved: x\nsize: standard\nworktree: /Users/dev/app   branch: feat/x   design: docs/d.md\n---\n${body(
    [task(1)]
  )}`;
  assert.equal(
    must(readPlan(write(path.join(tmp(), "p.md"), old)), "the plan").worktree,
    "/Users/dev/app"
  );
  const f = parsePlan(old).front;
  assert.deepEqual(
    [f.worktree, f.branch, f.design],
    ["/Users/dev/app", "feat/x", "docs/d.md"]
  );
});

test("readPlan names the next unticked task, and none when all are ticked", () => {
  const text = front() + body([task(1), task(2, { title: "second thing" })]);
  const dir = tmp();
  assert.deepEqual(
    must(
      readPlan(
        write(path.join(dir, "a.md"), text.replace("- [ ] T1", "- [x] T1"))
      ),
      "the plan"
    ).next,
    { id: "T2", title: "second thing" }
  );
  assert.equal(
    must(
      readPlan(
        write(path.join(dir, "b.md"), text.replaceAll("- [ ] T", "- [x] T"))
      ),
      "the plan"
    ).next,
    null
  );
});

test("Red and Done lines and the rulings are read", () => {
  const text = `${
    front() +
    body([
      `${task(
        1
      )}  Red: 2026-12-14T10:00:00.000Z exit 1 not ok\n  Done: 2026-12-14T10:05:00.000Z exit 0 ok\n`,
    ])
  }- 2026-12-14T10:06:00.000Z keep the old flag\n`;
  const plan = parsePlan(text);
  assert.deepEqual(
    [
      must(plan.tasks[0], "task T1").red,
      must(plan.tasks[0], "task T1").doneLine,
    ],
    [
      "2026-12-14T10:00:00.000Z exit 1 not ok",
      "2026-12-14T10:05:00.000Z exit 0 ok",
    ]
  );
  assert.deepEqual(plan.rulings, [
    "2026-12-14T10:06:00.000Z keep the old flag",
  ]);
});

// A plan's constraints are often a list. Without this, a list under "Constraints:" reads as empty and the plan is rejected.
test("a Goal or Constraints that runs over several lines is read whole", () => {
  const text = `${front()}# Title\nGoal: first line\n  second line\nConstraints:\n- Node 24 only\n- no new hook\n\n${task(
    1
  )}\nRulings:\n`;
  const plan = parsePlan(text);
  assert.deepEqual(
    [plan.goal, plan.constraints],
    ["first line\nsecond line", "- Node 24 only\n- no new hook"]
  );
  assert.deepEqual(validatePlan(plan, "standard"), []);
});
