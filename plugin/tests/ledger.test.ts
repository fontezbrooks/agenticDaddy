// The ledger writer (RSI design 3.3): one masked JSON line per signal, in a month file, and a write
// that fails is dropped. Every test runs with a temporary HOME (AGENTS.md).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import type { Signal } from "../hooks/lib/ledger.ts";
import { gitRepo, tmp, write } from "./helpers.ts";
import { WRITING, factsFile, proposal } from "./proposal-run.ts";

const home = tmp();
process.env.HOME = home;
const { readLedger, writeSignal } = await import("../hooks/lib/ledger.ts");

const outcomes = (h: string): string =>
  path.join(h, ".claude", "agenticdaddy", "outcomes");
const monthFile = (h: string): string =>
  path.join(outcomes(h), `${new Date().toISOString().slice(0, 7)}.jsonl`);
const linesOf = (h: string): Record<string, unknown>[] =>
  existsSync(monthFile(h))
    ? readFileSync(monthFile(h), "utf-8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];

// Catches: a writer that drops a field of design 3.3, keeps a plan's path or title, or puts the
// event in the wrong stage.
test("a signal becomes one line with its time, session, project, person, stage and fields", () => {
  const h = tmp();
  const repo = gitRepo();
  const plan = path.join(h, "plans", "2026-12-22-add-slugify.md");
  const ok = writeSignal(
    "s-one",
    repo,
    { event: "done", plan, task: "T3", exit: 2 },
    { HOME: h, AGENTICDADDY_KIND: "attended" }
  );
  assert.equal(ok, true);
  const [line, ...rest] = linesOf(h);
  assert.deepEqual(rest, []);
  assert.match(String(line?.at), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u);
  assert.deepEqual(
    { ...line, at: "" },
    {
      at: "",
      session: "s-one",
      project: path.basename(repo),
      person: true,
      stage: 5,
      event: "done",
      plan: createHash("sha256")
        .update(path.resolve(plan))
        .digest("hex")
        .slice(0, 12),
      task: "T3",
      exit: 2,
    }
  );
  assert.doesNotMatch(readFileSync(monthFile(h), "utf-8"), /slugify/u);
});

// Catches: a person flag that reads true in a worker or a headless run.
test("a session nobody types in is written with person false", () => {
  const h = tmp();
  writeSignal(
    "s-bot",
    h,
    { event: "check", exit: 0, check: "npm test" },
    { HOME: h, AGENTICDADDY_KIND: "bot" }
  );
  assert.equal(linesOf(h)[0]?.person, false);
  assert.equal(linesOf(h)[0]?.stage, 6);
});

// Catches: a check kept with its secret, the way the session state never keeps one (SECURITY.md).
test("a check is kept after the masker, and cut", () => {
  const h = tmp();
  const secret = "ghp_0123456789abcdefghijABCDEFGHIJ012345";
  writeSignal(
    "s-mask",
    h,
    {
      event: "check",
      exit: 1,
      check: `GITHUB_TOKEN=${secret} npm test -- ${"x".repeat(900)}`,
    },
    { HOME: h }
  );
  assert.doesNotMatch(readFileSync(monthFile(h), "utf-8"), /ghp_0123/u);
  const check = String(linesOf(h)[0]?.check);
  assert.match(check, /^GITHUB_TOKEN=\[masked\] npm test/u);
  assert.equal(check.length, 300);
});

// Catches: a writer that writes a line no score can read, or one with free text in a fixed field.
test("a signal with a field out of its fixed form writes nothing", () => {
  const h = tmp();
  const env = { HOME: h };
  const bad: [unknown, unknown][] = [
    ["s1", { event: "something-else" }],
    ["s1", null],
    ["../s1", { event: "done", exit: 0 }],
    [null, { event: "done", exit: 0 }],
    ["s1", { event: "red-refused", reason: "the model said so" }],
    ["s1", { event: "done", task: "T1 and more" }],
    ["s1", { event: "done", exit: 1.5 }],
    ["s1", { event: "done", plan: 7 }],
    ["s1", { event: "check", check: 7 }],
    ["s1", { event: "review-threads", commit: "not a commit", threads: 1 }],
    ["s1", { event: "review-threads", commit: "abc1234", reviewer: "a b" }],
    ["s1", { event: "review-threads", commit: "abc1234", threads: -1 }],
  ];
  for (const [session, signal] of bad) {
    // A caller with untyped input is what this test is about.
    assert.equal(
      Reflect.apply(writeSignal, undefined, [session, h, signal, env]),
      false
    );
  }
  assert.equal(existsSync(monthFile(h)), false);
});

// Catches: a write that throws into the hook or command that called it (design 3.3, AGENTS.md).
test("a write that fails is dropped and throws nothing", () => {
  const h = tmp();
  write(outcomes(h), "a file where the folder should be\n");
  assert.equal(
    writeSignal("s1", h, { event: "done", exit: 0 }, { HOME: h }),
    false
  );
  assert.equal(
    writeSignal("s1", h, { event: "done", exit: 0 }, { HOME: undefined }),
    false
  );
});

// Catches: a reader that stops at a broken line, or reads a file that is no month file.
const line = (at: string, event: string): string =>
  JSON.stringify({ at, session: "s1", project: "p", event, stage: 5 });

test("readLedger reads every month file in order and skips what is no ledger line", () => {
  const h = tmp();
  write(
    path.join(outcomes(h), "2026-11.jsonl"),
    `${line("2026-11-30T10:00:00.000Z", "done")}\nnot json\n[1]\n{"at":"x","session":"s1","event":"done"}\n`
  );
  write(
    path.join(outcomes(h), "2026-12.jsonl"),
    `${line("2026-12-01T10:00:00.000Z", "check")}\n${line("2026-12-01T11:00:00.000Z", "invented")}\n`
  );
  write(
    path.join(outcomes(h), "notes.txt"),
    `${line("2026-12-02T00:00:00.000Z", "done")}\n`
  );
  assert.deepEqual(
    readLedger({ HOME: h }).map((l) => `${l.at} ${l.event}`),
    ["2026-11-30T10:00:00.000Z done", "2026-12-01T10:00:00.000Z check"]
  );
  assert.deepEqual(readLedger({ HOME: tmp() }), []);
  assert.deepEqual(readLedger({ HOME: undefined }), []);
});

// Catches: a line format the gate of increment 1 can't count (R5): it needs at and session.
test("lines the writer wrote are evidence the gate counts", () => {
  const repo = gitRepo();
  // The add rule of stage 4: a fail, an edit and a pass in one session, passes in three.
  const signals: [string, Signal][] = [
    ["s-a", { event: "check", exit: 1, check: "npm test" }],
    ["s-a", { event: "edit" }],
    ["s-a", { event: "check", exit: 0, check: "npm test" }],
    ["s-b", { event: "check", exit: 0, check: "npm test" }],
    ["s-c", { event: "check", exit: 0, check: "npm test" }],
  ];
  for (const [session, signal] of signals) {
    writeSignal(session, repo, signal, { HOME: home });
  }
  const evidence = readFileSync(monthFile(home), "utf-8")
    .split("\n")
    .filter(Boolean);
  assert.equal(evidence.length, 5);
  const at = { home, cwd: repo };
  const made = proposal(
    ["new"],
    at,
    JSON.stringify({
      unit: "facts",
      target: "ad/facts/checks",
      after: "- `npm test` passed 3 times\n",
      evidence,
    }),
    WRITING
  );
  assert.equal(made.status, 0, made.stderr);
  const id = String(
    made.stdout.match(/Proposal written: (?<id>\S+)/u)?.groups?.id
  );
  const r = proposal(["gate", id], at);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Gate passed/u);
  assert.equal(existsSync(factsFile(at)), false);
});
