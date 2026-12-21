// Tests for the learning worker (phase 5 plan T4 and T6, the learning review, and learning by
// itself). A run saves what passes its second look. Each test runs the worker as a normal
// child process and waits for it, with a stub in place of `claude`. No test here starts a
// detached process, and none can reach the real `claude`: helpers.ts points
// AGENTICDADDY_CLAUDE at a stub that exits 97 unless the test names its own.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import nodePath from "node:path";
import test from "node:test";

import { saveLearned } from "../hooks/lib/learned.ts";
import { tmp, env, snapshot, pathOf } from "./helpers.ts";
import {
  PATTERN,
  SESSION,
  calls,
  event,
  failedRun,
  learnedNames,
  lock,
  log,
  marker,
  more,
  outcome,
  reply,
  root,
  run,
  stub,
  text,
  transcript,
} from "./learn-worker-run.ts";

const notices = (home: string) =>
  existsSync(nodePath.join(root(home), "learned-new"))
    ? readdirSync(nodePath.join(root(home), "learned-new"))
    : [];

// Catches: a run that finds a pattern and leaves it for somebody to save.
test("a pattern that passes the second look is saved as a skill with nothing typed, and waits to be told", () => {
  const home = tmp();
  const s = stub();
  const path = transcript();
  const r = run(home, event("PreCompact", path), s.extra);
  assert.deepEqual([r.status, r.stdout], [0, ""]);
  assert.deepEqual(learnedNames(home), ["learned-date-in-utc"]);
  for (const part of [
    `# ${PATTERN.title}\n`,
    `**Context:** ${PATTERN.context}\n`,
    PATTERN.solution,
    `\n  session: ${SESSION}\n`,
    "\n  scope: global\n",
  ]) {
    assert.ok(text(home).includes(part), part);
  }
  assert.deepEqual(notices(home), ["personal-learned-date-in-utc.json"]);
  const [line] = log(home);
  assert.deepEqual(
    [
      line.session,
      line.event,
      line.trigger,
      line.result,
      line.name,
      line.detail,
      line.signals,
    ],
    [
      SESSION,
      "PreCompact",
      "manual",
      "new",
      "learned-date-in-utc",
      "verdict save",
      ["debugging"],
    ]
  );
  // both calls
  assert.equal(line.cost, 0.1312);
  assert.deepEqual(line.left_out, {
    step: 0,
    fields: 0,
    characters: 0,
    entries: 0,
  });
  assert.equal(typeof line.seconds, "number");
  assert.equal(marker(home), statSync(path).size);
  assert.equal(existsSync(lock(home)), false);
  assert.equal(calls(s.calls).length, 2);
});

// Catches: a second skill, and a second paid call, from a stretch that was already read.
test("the same event run twice leaves one skill, and the second run makes no call", () => {
  const home = tmp();
  const s = stub();
  const ev = event("PreCompact", transcript());
  run(home, ev, s.extra);
  run(home, ev, s.extra);
  assert.deepEqual(learnedNames(home), ["learned-date-in-utc"]);
  assert.equal(calls(s.calls).length, 2);
  assert.deepEqual(
    log(home).map((line) => line.result),
    ["new", "quiet"]
  );
});

test("a stretch added after the first run is read by the second, and only that stretch is sent", () => {
  const home = tmp();
  const s = stub({ stdout: reply({ skip: true, reason: "nothing" }) });
  const path = transcript();
  run(home, event("PreCompact", path), s.extra);
  more(path);
  run(home, event("PreCompact", path), s.extra);
  const sent = calls(s.calls);
  assert.equal(sent.length, 2);
  assert.ok(
    sent[0].stdin.includes("Prompt 0:") && !sent[0].stdin.includes("Later 0:")
  );
  assert.ok(
    sent[1].stdin.includes("Later 0:") && !sent[1].stdin.includes("Prompt 0:")
  );
  assert.equal(marker(home), statSync(path).size);
});

test("a stub that returns skip writes no skill, logs skip, and moves the marker", () => {
  const home = tmp();
  const s = stub({
    stdout: reply({ skip: true, reason: "REASONWORD nothing reusable" }),
  });
  const path = transcript();
  assert.equal(run(home, event("PreCompact", path), s.extra).status, 0);
  assert.deepEqual(learnedNames(home), []);
  assert.deepEqual(
    log(home).map((line) => [line.result, line.cost]),
    [["skip", 0.1112]]
  );
  assert.equal(marker(home), statSync(path).size);
});

test("a reply that names a learned skill in updates replaces it, and the old version is kept beside it", () => {
  const home = tmp();
  const saved = saveLearned(PATTERN, {
    session: "earlier-session",
    project: "proj",
    env: { HOME: home },
  });
  const before = readFileSync(pathOf(saved), "utf-8");
  run(
    home,
    event("PreCompact", transcript()),
    stub({
      stdout: reply({
        ...PATTERN,
        name: "another-name",
        solution: "The second version.",
        updates: "learned-date-in-utc",
      }),
    }).extra
  );
  assert.deepEqual(learnedNames(home), ["learned-date-in-utc"]);
  assert.ok(
    text(home).includes("The second version.") &&
      text(home).includes("\n  revised: 1\n")
  );
  assert.equal(readFileSync(`${pathOf(saved)}.prev`, "utf-8"), before);
  assert.deepEqual(outcome(home), [
    ["updated", "learned-date-in-utc", "verdict save"],
  ]);
});

// Catches: a failing `claude` leaving a lock that stops every later run.
test("a stub that exits 1 leaves the skills folder unchanged, logs it, removes the lock, and leaves the marker", () => {
  const home = tmp();
  const s = stub({
    exit: 1,
    stdout: JSON.stringify({
      type: "result",
      subtype: "error_max_budget_usd",
      is_error: true,
      total_cost_usd: 0.107,
    }),
  });
  assert.equal(run(home, event("PreCompact", transcript()), s.extra).status, 0);
  failedRun(home, s, /^claude exited 1 \(error_max_budget_usd\)$/u);
  // a run over the cap is still paid for (plan, spike S3)
  assert.equal(log(home)[0].cost, 0.107);
});

test("a stub that sleeps past the timer is killed, and the same four things hold", () => {
  const home = tmp();
  const s = stub({ sleep: 30_000 });
  const started = Date.now();
  // Long enough for the stub to start and write down its call on a busy machine: 300 ms was not.
  assert.equal(
    run(home, event("PreCompact", transcript()), {
      ...s.extra,
      AGENTICDADDY_LEARN_TIMEOUT_MS: "3000",
    }).status,
    0
  );
  assert.ok(Date.now() - started < 20_000, "the worker waited for the stub");
  failedRun(home, s, /^timed out$/u);
  // nobody can say what it cost, so the month's limit counts its cap
  assert.equal(log(home)[0].cost, 0.5);
});

test("a program that does not exist is logged, and the marker stays", () => {
  const home = tmp();
  assert.equal(
    run(home, event("PreCompact", transcript()), {
      AGENTICDADDY_CLAUDE: nodePath.join(home, "no-such-program"),
    }).status,
    0
  );
  assert.deepEqual(
    log(home).map((line) => [line.result, line.detail]),
    [["failed", "claude could not be started: ENOENT"]]
  );
  assert.equal(marker(home), 0);
  assert.equal(existsSync(lock(home)), false);
});

// Catches: a stretch that fails for ever because its marker never moves.
test("a stub that returns a name with ../ leaves the skills folder unchanged, and the marker moves", () => {
  const home = tmp();
  const path = transcript();
  assert.equal(
    run(
      home,
      event("PreCompact", path),
      stub({ stdout: reply({ ...PATTERN, name: "../../../x" }) }).extra
    ).status,
    0
  );
  assert.deepEqual(learnedNames(home), []);
  assert.deepEqual(
    Object.keys(snapshot(home)).filter((name) => !name.startsWith(root(home))),
    [nodePath.join(home, ".claude")]
  );
  assert.deepEqual(
    log(home).map((line) => line.result),
    ["refused"]
  );
  assert.equal(marker(home), statSync(path).size);
});

test("a stub that returns text that is not JSON writes nothing and the marker moves", () => {
  const home = tmp();
  const path = transcript();
  assert.equal(
    run(
      home,
      event("PreCompact", path),
      stub({ stdout: "Sure! Here is a skill for you." }).extra
    ).status,
    0
  );
  assert.deepEqual(learnedNames(home), []);
  assert.deepEqual(
    log(home).map((line) => [line.result, line.detail]),
    [["refused", "the reply is not JSON"]]
  );
  assert.equal(marker(home), statSync(path).size);
});

test("a reply with no structured_output is a failure and the marker stays", () => {
  const home = tmp();
  const s = stub({ stdout: reply(null) });
  assert.equal(run(home, event("PreCompact", transcript()), s.extra).status, 0);
  failedRun(home, s, /^the reply has no structured_output \(success\)$/u);
});

// The guard against a paid call: a test that names no stub gets this one.
test("with the helper's default environment the log says claude exited 97", () => {
  const home = tmp();
  assert.equal(run(home, event("PreCompact", transcript())).status, 0);
  assert.deepEqual(
    log(home).map((line) => [line.result, line.detail]),
    [["failed", "claude exited 97"]]
  );
  assert.equal(
    env(home).AGENTICDADDY_CLAUDE,
    nodePath.join(
      import.meta.dirname,
      "fixtures",
      "claude-stubs",
      "exit-97.mjs"
    )
  );
});
