// The lens worker (RSI design 5.7): the rule triggers starts it, detached, only when both switches of
// design 3.8 let the lens loop write, at most once a lens and day while it is due. It drafts and gates one proposal for
// a due lens, closed with no rewrite on a fail, or reverts a kept one whose probation failed. With a
// switch off the observe line is all. A stand-in answers for the model; whether a worker started is
// read from what the dispatcher spawned (fixtures/spawn-log.ts).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { actOnLens } from "../bin/commands/lens-act.ts";
import { tmp } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import {
  DUE,
  OBSERVE,
  WRITING,
  agenticdaddy,
  answer,
  calls,
  jsonLines,
  lensObserved,
  observeLines,
  stop,
  stubbed,
  withEnv,
  writeBaseline,
  writeEvidence,
  writeFindings,
} from "./lens-loop-run.ts";

const LENS = "testing";
const WORKER = path.join(import.meta.dirname, "..", "hooks", "lens-worker.ts");
const SPAWN_LOG = path.join(import.meta.dirname, "fixtures", "spawn-log.ts");
const DRAFT = answer({
  change: "add",
  lesson: 0,
  text: "Quote the line whose check can pass while the thing is broken.",
  findings: ["F1", "F2", "F3"],
});

interface Due {
  home: string;
  callsFile: string;
  spawns: string;
  env: Vars;
}

// A home where the lens is due, with its evidence in the ledger, and a stand-in for `claude`.
const due = (extra: Vars = {}): Due => {
  const { home, calls: callsFile, vars } = stubbed();
  writeFindings(home, LENS, DUE);
  writeEvidence(home, LENS, DUE);
  writeBaseline(home, LENS);
  const spawns = path.join(tmp("ad-spawns-"), "spawns.jsonl");
  return {
    home,
    callsFile,
    spawns,
    env: {
      HOME: home,
      PATH: process.env.PATH,
      ...vars,
      STUB_STDOUT: DRAFT,
      ...extra,
    },
  };
};

const workers = (d: Due): unknown[][] =>
  jsonLines(d.spawns)
    .map((l) => l.args)
    .filter(
      (args): args is unknown[] => Array.isArray(args) && args[0] === WORKER
    );

const proposals = (home: string): string[] => {
  const dir = path.join(agenticdaddy(home), "proposals");
  return existsSync(dir)
    ? readdirSync(dir).filter((name) => name.endsWith(".md"))
    : [];
};

const proposalText = (home: string): string =>
  readFileSync(
    path.join(agenticdaddy(home), "proposals", String(proposals(home)[0])),
    "utf-8"
  );

const spawnLogged = (d: Due): Vars => ({
  NODE_OPTIONS: `--import=${pathToFileURL(SPAWN_LOG).href}`,
  SPAWN_LOG: d.spawns,
  // a worker that still starts fails at its first paid call
  STUB_EXIT: "1",
});

// --- the rule ---

// Catches: a worker, and so a paid call, with a switch off.
test("with a switch off the rule writes its observe line and starts no worker", () => {
  for (const off of [OBSERVE, { ...WRITING, AGENTICDADDY_LOOPS: "skill" }]) {
    const d = due(off);
    stop(d.home, tmp("ad-cwd-"), { ...d.env, ...spawnLogged(d) });
    const lines = lensObserved(d.home);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]?.would, "propose");
    assert.equal(lines[0]?.started, false);
    assert.deepEqual(workers(d), []);
  }
});

// Catches: no worker with both switches on, or one at every end of a turn.
test("with both switches on the rule starts one worker a due key", () => {
  const d = due(WRITING);
  const cwd = tmp("ad-cwd-");
  stop(d.home, cwd, { ...d.env, ...spawnLogged(d) });
  stop(d.home, cwd, { ...d.env, ...spawnLogged(d) });
  const started = workers(d);
  assert.equal(started.length, 1);
  const job = JSON.parse(String(started[0]?.[1]));
  assert.deepEqual(job.lenses, [LENS]);
  assert.equal(lensObserved(d.home)[0]?.started, true);
});

// Catches: a worker refused before it paid, as the baseline was missing, never started again that
// month once the person recorded the baseline.
test("a worker refused before it paid starts again a day later, not the same day", () => {
  const d = due(WRITING);
  const numbers = path.join(
    agenticdaddy(d.home),
    "panel",
    LENS,
    "numbers.json"
  );
  rmSync(numbers);
  const cwd = tmp("ad-cwd-");
  stop(d.home, cwd, { ...d.env, ...spawnLogged(d) });
  const job = JSON.parse(String(workers(d)[0]?.[1]));
  run(d, job);
  const refused = observeLines(d.home).find((l) => l.rule === "lens-loop");
  assert.equal(refused?.did, "refused");
  assert.match(String(refused?.why), /check 4 can't pass yet/u);
  assert.deepEqual(calls(d.callsFile), []);
  writeBaseline(d.home, LENS);
  stop(d.home, cwd, { ...d.env, ...spawnLogged(d) });
  assert.equal(workers(d).length, 1);
  // the next day: the observe log as a day ago left it
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86_400_000)
    .toISOString()
    .slice(0, 10);
  const log = path.join(agenticdaddy(d.home), "observe.jsonl");
  writeFileSync(
    log,
    readFileSync(log, "utf-8").replaceAll(
      `:start:${today}`,
      `:start:${yesterday}`
    )
  );
  stop(d.home, cwd, { ...d.env, ...spawnLogged(d) });
  assert.equal(workers(d).length, 2);
});

// --- the worker ---

const run = (d: Due, job: unknown) =>
  spawnSync(process.execPath, [WORKER, JSON.stringify(job)], {
    env: d.env,
    encoding: "utf-8",
  });

// Catches: a worker that acts with a switch off, prints, or fails on a broken job.
test("the worker exits 0 and prints nothing, and acts only behind both switches", () => {
  const job = {
    session: "test-session-1",
    worktree: tmp("ad-cwd-"),
    lenses: [LENS],
  };
  const off = due(OBSERVE);
  const r = run(off, job);
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
  assert.deepEqual(proposals(off.home), []);
  assert.deepEqual(calls(off.callsFile), []);
  const broken = due(WRITING);
  const b = spawnSync(process.execPath, [WORKER, "{not json"], {
    env: broken.env,
    encoding: "utf-8",
  });
  assert.deepEqual([b.status, b.stdout, b.stderr], [0, "", ""]);
  assert.deepEqual(proposals(broken.home), []);
});

// Catches: a due lens with no proposal, a failed one left a rewrite, or a lock left behind.
test("the worker drafts and gates one proposal, closed with no rewrite on a fail", () => {
  const d = due(WRITING);
  const r = run(d, {
    session: "test-session-1",
    worktree: tmp("ad-cwd-"),
    lenses: [LENS, "risk"],
  });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
  assert.equal(proposals(d.home).length, 1);
  const text = proposalText(d.home);
  assert.match(text, /^target: testing$/mu);
  assert.match(text, /^status: failed$/mu);
  assert.match(text, /^tries: 2$/mu);
  // the stand-in answers the lens run of check 4 with the draft's shape: no findings, so it fails
  assert.match(text, /^gate: baseline: a lens run failed on learning\.md/mu);
  assert.equal(calls(d.callsFile).length, 2);
  const line = observeLines(d.home).find((l) => l.rule === "lens-loop");
  assert.equal(line?.did, "propose");
  assert.equal(line?.passed, false);
  assert.equal(
    existsSync(path.join(agenticdaddy(d.home), "panel", LENS, "loop.lock")),
    false
  );
});

// Catches: a lens that is not due drafted anyway, or a second proposal while one is closed this month.
test("a lens that is not due gets no draft", async () => {
  const d = due(WRITING);
  const ctx = {
    env: d.env,
    session: "test-session-1",
    worktree: tmp("ad-cwd-"),
  };
  const first = await withEnv(d.env, () => actOnLens(LENS, ctx));
  assert.equal(first.did, "propose");
  const second = await withEnv(d.env, () => actOnLens(LENS, ctx));
  assert.equal(second.did, "nothing");
  assert.match(String(second.why), /proposal in the last 30 days/u);
  // the draft and the one lens run of check 4 that failed: nothing more
  assert.equal(calls(d.callsFile).length, 2);
});
