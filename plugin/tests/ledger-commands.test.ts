// The lines that ad.ts plan, red, done, note and threads write to the ledger (RSI design 3.3). Each
// test looks for its line, and that nothing of the text around it got in.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { project, repo } from "./ad-run-run.ts";
import { ad, body, plansDir, task, tmp } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import { eventsOf, idOf, ledgerText } from "./ledger-run.ts";

const BOT: Vars = { AGENTICDADDY_KIND: "bot" };

const newPlan = (
  home: string,
  tasks: readonly string[],
  size = "small",
  extra: Vars = {},
  title = "Add slugify"
): string => {
  const r = ad(["plan", "new", "--size", size], {
    home,
    cwd: repo,
    input: body(tasks, title),
    extra,
  });
  assert.equal(r.status, 0, r.stderr);
  const dir = plansDir(home, project);
  const [newest] = readdirSync(dir)
    .map((name) => path.join(dir, name))
    .filter((file) => !file.endsWith(".tmp"))
    .toSorted()
    .toReversed();
  return String(newest);
};

const run = (home: string, args: readonly string[], extra: Vars = {}) =>
  ad(args, { home, cwd: repo, extra });

// Catches: plan new that writes no line, or one that does not say who approved the plan.
test("plan new writes plan-written with who approved it, or draft", () => {
  const home = tmp();
  const small = newPlan(home, [task(1)]);
  const draft = newPlan(home, [task(1)], "standard", BOT, "Second");
  const attended = newPlan(home, [task(1)], "standard", {}, "Third");
  assert.deepEqual(eventsOf(home, "plan-written"), [
    {
      person: true,
      stage: 4,
      event: "plan-written",
      plan: idOf(small),
      reason: "size",
    },
    {
      person: false,
      stage: 4,
      event: "plan-written",
      plan: idOf(draft),
      reason: "unattended",
    },
    {
      person: true,
      stage: 4,
      event: "plan-written",
      plan: idOf(attended),
      reason: "draft",
    },
  ]);
});

// Catches: a refusal that is only printed, or a line that copies the problems or the title.
test("plan new that refuses writes plan-refused, and no text of the body", () => {
  const home = tmp();
  const r = ad(["plan", "new", "--size", "small"], {
    home,
    cwd: repo,
    input: body([task(1, { check: "" })], "MARKER-TITLE-7d1"),
  });
  assert.equal(r.status, 1);
  assert.deepEqual(eventsOf(home), [
    { person: true, stage: 4, event: "plan-refused" },
  ]);
  assert.doesNotMatch(ledgerText(home), /MARKER/u);
});

// Catches: a retired draft or an abandoned plan that leaves no line.
test("a draft retired by a new plan and plan abandon write plan-abandoned", () => {
  const home = tmp();
  const first = newPlan(home, [task(1)], "standard", {}, "First");
  const second = newPlan(home, [task(1)], "standard", {}, "Second");
  assert.equal(run(home, ["plan", "abandon"]).status, 0);
  assert.deepEqual(eventsOf(home, "plan-abandoned"), [
    {
      person: true,
      stage: 4,
      event: "plan-abandoned",
      plan: idOf(first),
      reason: "replaced",
    },
    {
      person: true,
      stage: 4,
      event: "plan-abandoned",
      plan: idOf(second),
      reason: "command",
    },
  ]);
});

// Catches: red that keeps a refusal only on the screen (design 4, stage 4: "the gap today").
test("red writes red-recorded, or red-refused with why", () => {
  const home = tmp();
  const plan = newPlan(
    home,
    [
      task(1, {
        test: "new",
        catches: "x",
        // the output says slug, and the command does not: only the command may reach the ledger
        check: "echo 'not ok 1 - sl'ug; exit 1",
      }),
      task(2, { test: "new", catches: "x", check: "true" }),
      task(3, { test: "new", catches: "x", check: "exit 127" }),
      task(4, { test: "new", catches: "x", check: "kill -9 $$" }),
    ],
    "standard",
    BOT
  );
  for (const id of ["T1", "T2", "T3", "T4"]) {
    run(home, ["red", id], BOT);
  }
  const p = idOf(plan);
  assert.deepEqual(
    eventsOf(home).filter((l) => String(l.event).startsWith("red")),
    [
      {
        person: false,
        stage: 4,
        event: "red-recorded",
        plan: p,
        task: "T1",
        check: "echo 'not ok 1 - sl'ug; exit 1",
        exit: 1,
      },
      {
        person: false,
        stage: 4,
        event: "red-refused",
        plan: p,
        task: "T2",
        check: "true",
        exit: 0,
        reason: "passes",
      },
      {
        person: false,
        stage: 4,
        event: "red-refused",
        plan: p,
        task: "T3",
        check: "exit 127",
        exit: 127,
        reason: "never-ran",
      },
      {
        person: false,
        stage: 4,
        event: "red-refused",
        plan: p,
        task: "T4",
        check: "kill -9 $$",
        exit: null,
        reason: "did-not-finish",
      },
    ]
  );
  assert.doesNotMatch(ledgerText(home), /slug/u);
});

// Catches: done that keeps a failed run only in the session state, and a finished plan with no mark.
test("done writes its exit each time, and plan-done when the last box is ticked", () => {
  const home = tmp();
  const marker = path.join(tmp(), "ready");
  const plan = newPlan(home, [
    task(1, { check: `test -e ${marker}` }),
    task(2, { check: "kill -9 $$" }),
  ]);
  run(home, ["done", "T1"]);
  run(home, ["done", "T2"]);
  const p = idOf(plan);
  // T2's check can't finish, so the plan is finished by a second plan below.
  assert.deepEqual(eventsOf(home, "done"), [
    {
      person: true,
      stage: 5,
      event: "done",
      plan: p,
      task: "T1",
      exit: 1,
      check: `test -e ${marker}`,
    },
    {
      person: true,
      stage: 5,
      event: "done",
      plan: p,
      task: "T2",
      exit: null,
      reason: "did-not-finish",
      check: "kill -9 $$",
    },
  ]);
  const home2 = tmp();
  const plan2 = newPlan(home2, [task(1), task(2)]);
  run(home2, ["done", "T1"]);
  assert.deepEqual(eventsOf(home2, "plan-done"), []);
  run(home2, ["done", "T2"]);
  assert.deepEqual(
    eventsOf(home2).map(
      (l) =>
        `${String(l.event)} ${String(l.task ?? "")} ${String(l.exit ?? "")}`
    ),
    ["plan-written  ", "done T1 0", "done T2 0", "plan-done T2 "]
  );
  assert.equal(eventsOf(home2, "plan-done")[0]?.plan, idOf(plan2));
});

// Catches: a ruling or a failed fix whose words get into the ledger, or that leave no line.
test("note --ruling writes ruling, and note --tried writes fix-failed only for a failed fix", () => {
  const home = tmp();
  const plan = newPlan(home, [task(1)]);
  assert.equal(
    ad(["note", "--ruling", "MARKER-RULING use slugs"], { home, cwd: repo })
      .status,
    0
  );
  for (const text of [
    "fix: MARKER-FIX bump the cache -> failed",
    "fix: MARKER-FIX clear it -> worked",
    "read MARKER-FIX the log",
  ]) {
    assert.equal(ad(["note", "--tried", text], { home, cwd: repo }).status, 0);
  }
  assert.equal(
    ad(["note", "fix: plain -> failed"], { home, cwd: repo }).status,
    0
  );
  assert.deepEqual(eventsOf(home).slice(1), [
    { person: true, stage: 4, event: "ruling", plan: idOf(plan) },
    { person: true, stage: 6, event: "fix-failed", plan: idOf(plan) },
  ]);
  assert.doesNotMatch(ledgerText(home), /MARKER/u);
});

// Catches: a ruling with no plan that writes nothing, though the session keeps it.
test("a ruling with no plan writes ruling with no plan", () => {
  const home = tmp();
  assert.equal(ad(["note", "--ruling", "a"], { home, cwd: repo }).status, 0);
  assert.deepEqual(eventsOf(home), [
    { person: true, stage: 4, event: "ruling" },
  ]);
});

// The id of a reviewer in the ledger, worked out here by hand: sha256 of the login, 12 characters.
const reviewerId = (login: string): string =>
  createHash("sha256").update(login).digest("hex").slice(0, 12);

// Catches: threads that writes no line for a "found on" line of /ad:pr, keeps the login or the
// text around it, or takes a line of review text for a count.
test("threads writes one review-threads line per found-on line, and skips every other line", () => {
  const home = tmp();
  const input = [
    "page: 3 of 3 threads, 1 resolved",
    "found on abc1234def by chatgpt-codex-connector: 2",
    "found on 0123456789 by MARKER-login[bot]: 1",
    "found on abc1234def by codex: 1 MARKER-after",
    "found on not-a-sha by codex: 1",
    "OPEN PRRT_x src/a.ts:3 by codex, comments 1, MARKER-body",
    "",
  ].join("\n");
  const r = ad(["threads"], { home, cwd: repo, input });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Ledger: 2 line\(s\) written, 4 skipped\.$/mu);
  assert.deepEqual(eventsOf(home), [
    {
      person: true,
      stage: 7,
      event: "review-threads",
      commit: "abc1234def",
      reviewer: reviewerId("chatgpt-codex-connector"),
      threads: 2,
    },
    {
      person: true,
      stage: 7,
      event: "review-threads",
      commit: "0123456789",
      reviewer: reviewerId("MARKER-login[bot]"),
      threads: 1,
    },
  ]);
  assert.doesNotMatch(ledgerText(home), /MARKER|codex/u);
});

// Catches: threads that takes arguments it ignores, or exits 0 for a wrong call.
test("threads with an argument is a wrong call, and with nothing on standard input writes nothing", () => {
  const home = tmp();
  assert.equal(ad(["threads", "abc1234"], { home, cwd: repo }).status, 2);
  const r = ad(["threads"], { home, cwd: repo });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /0 line\(s\) written, 0 skipped/u);
  assert.equal(ledgerText(home), "");
});

// Catches: threads that writes one line per page, so that score, which keeps the highest count of
// a commit and reviewer, drops the other pages of a pull request with more than 100 threads.
test("threads adds up the pages of one look before it writes, and score counts them all", () => {
  const home = tmp();
  const input = [
    "page: 100 of 120 threads, 0 resolved",
    "found on abc1234def by chatgpt-codex-connector: 100",
    "page: 20 of 120 threads, 0 resolved",
    "found on abc1234def by chatgpt-codex-connector: 20",
  ].join("\n");
  const r = ad(["threads"], { home, cwd: repo, input });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Ledger: 1 line\(s\) written, 2 skipped\.$/mu);
  assert.deepEqual(eventsOf(home), [
    {
      person: true,
      stage: 7,
      event: "review-threads",
      commit: "abc1234def",
      reviewer: reviewerId("chatgpt-codex-connector"),
      threads: 120,
    },
  ]);
  const s = ad(["score"], { home, cwd: repo });
  assert.equal(s.status, 0, s.stderr);
  assert.match(
    s.stdout,
    /1 of 1 reported commits got review threads \(100%\), 120 threads in all\./u
  );
});

// Catches: threads that knows a commit only from its threads, so that a commit a reviewer looked at
// and found nothing on never counts, and every score of stage 7 reads 100%. Also: text of a review
// or a comment that reaches the ledger, and a comment that is no Codex receipt counted as a review.
test("threads counts a reviewed commit with no thread as 0, from the review and comment lines of /ad:pr", () => {
  const home = tmp();
  const input = [
    "found on abc1234def by chatgpt-codex-connector: 2",
    '2026-12-22T23:36:12Z review by chatgpt-codex-connector: COMMENTED on abc1234def "MARKER-review"',
    '2026-12-22T18:00:00Z review by MARKER-person: APPROVED on 0123456789 "MARKER-approved"',
    '2026-12-22T19:42:02Z comment by chatgpt-codex-connector: https://github.com/o/r/pull/7#issuecomment-1 "<!-- codex-review-receipt:v1 -->\\n\\nCodex Review: Didn\'t find any major issues. MARKER-text\\n\\n**Reviewed commit:** `9f0a0540b4`\\n\\n"',
    '2026-12-22T19:43:00Z comment by someone: https://github.com/o/r/pull/7#issuecomment-2 "**Reviewed commit:** `5555555555`"',
  ].join("\n");
  const r = ad(["threads"], { home, cwd: repo, input });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Ledger: 3 line\(s\) written, 1 skipped\.$/mu);
  assert.deepEqual(
    eventsOf(home).map(({ commit, reviewer, threads }) => ({
      commit,
      reviewer,
      threads,
    })),
    [
      {
        commit: "abc1234def",
        reviewer: reviewerId("chatgpt-codex-connector"),
        threads: 2,
      },
      {
        commit: "0123456789",
        reviewer: reviewerId("MARKER-person"),
        threads: 0,
      },
      {
        commit: "9f0a0540b4",
        reviewer: reviewerId("chatgpt-codex-connector"),
        threads: 0,
      },
    ]
  );
  assert.doesNotMatch(ledgerText(home), /MARKER|codex|5555555555/u);
  const s = ad(["score"], { home, cwd: repo });
  assert.match(
    s.stdout,
    /1 of 3 reported commits got review threads \(33%\), 2 threads in all\./u
  );
});
