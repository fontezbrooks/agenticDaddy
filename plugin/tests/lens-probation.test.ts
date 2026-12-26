// Probation and revert of a lens (RSI design 5.7, Keep or revert): after a keep, the next 20 findings
// with a known outcome against the 20 before. The lens goes back to the lessons before when the share
// picked or applied falls by a fifth or more (never by that alone for Architecture), or when the share
// of serious findings or the findings a run rise by a fifth or more. The revert writes the text before
// back, every byte, unless the person changed the lessons since. After it, no proposal for 60 days;
// after any proposal, none for 30.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { actOnLens } from "../bin/commands/lens-act.ts";
import { writeProposal } from "../bin/commands/proposal-file.ts";
import type { Proposal } from "../bin/commands/proposal-file.ts";
import { lensState, probation, revertReason } from "../hooks/lib/lens-loop.ts";
import type { Measures } from "../hooks/lib/lens-loop.ts";
import { tmp, write } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import {
  OBSERVE,
  WRITING,
  agenticdaddy,
  calls,
  findingLines,
  findingsPath,
  jsonLines,
  lensObserved,
  observeLines,
  stop,
  stubbed,
  withEnv,
} from "./lens-loop-run.ts";
import type { Spread } from "./lens-loop-run.ts";

const DAY_MS = 86_400_000;
const WORKER = path.join(import.meta.dirname, "..", "hooks", "lens-worker.ts");
const SPAWN_LOG = path.join(import.meta.dirname, "fixtures", "spawn-log.ts");
const BEFORE =
  "version: 1\n- Name the line a check can pass on while broken.\n";
const AFTER = `${BEFORE.replace("version: 1", "version: 2")}- Quote the number that can't be measured.\n`;

const measures = (picked: number, serious = 0, rows = 4): Measures => ({
  picked: { num: picked, den: 20 },
  serious: { num: serious, den: 20 },
  rows: { num: 20, den: 20 / rows },
});

// --- the rule, as counts ---

// Catches: a revert one finding early or late, or a pick-rate revert of Architecture.
test("the share picked or applied reverts at a fall of a fifth, never alone for architecture", () => {
  assert.match(
    revertReason("testing", measures(8), measures(10)),
    /picked or applied fell from 50% to 40%/u
  );
  assert.equal(revertReason("testing", measures(9), measures(10)), "");
  assert.equal(revertReason("architecture", measures(0), measures(10)), "");
  assert.equal(revertReason("testing", measures(0), measures(0)), "");
});

// Catches: the gaming checks of 5.4 that never go off, or go off for Architecture not at all.
test("a rise of serious findings or of findings a run reverts any lens", () => {
  assert.match(
    revertReason("architecture", measures(10, 6), measures(10, 5)),
    /serious findings rose from 25% to 30%/u
  );
  assert.equal(revertReason("testing", measures(10, 5), measures(10, 5)), "");
  assert.match(
    revertReason("testing", measures(10, 0, 5), measures(10, 0, 4)),
    /findings a run rose from 4\.0 to 5\.0/u
  );
  assert.equal(
    revertReason("testing", measures(10, 0, 4), measures(10, 0, 4)),
    ""
  );
});

// --- a home with a kept proposal ---

interface Home {
  home: string;
  callsFile: string;
  env: Vars;
  lessons: string;
  proposal: Proposal;
}

// Findings of a second batch get other run names, so their outcome lines stay theirs.
const batch = (lens: string, spread: Spread, mark: string): string[] =>
  findingLines(lens, spread).map((l) =>
    l.replaceAll("2026-12-01-", `2026-12-${mark}-`)
  );

// A lens whose proposal was kept two days ago: 20 known findings before it and `after` since.
const kept = (
  lens: string,
  after: Spread,
  before: string | null = BEFORE,
  extra: Vars = {}
): Home => {
  const { home, calls: callsFile, vars } = stubbed();
  const env: Vars = {
    HOME: home,
    PATH: process.env.PATH,
    ...vars,
    ...WRITING,
    ...extra,
  };
  const old = batch(
    lens,
    { findings: 20, runs: 5, documents: 3, daysAgo: 5 },
    "01"
  );
  const fresh = batch(lens, { ...after, daysAgo: 1 }, "02");
  write(findingsPath(home, lens), `${[...old, ...fresh].join("\n")}\n`);
  const lessons = path.join(agenticdaddy(home), "panel", lens, "lessons.md");
  write(lessons, AFTER);
  const keptAt = new Date(Date.now() - 2 * DAY_MS).toISOString();
  const proposal: Proposal = {
    id: `${keptAt.slice(0, 10)}-lens-1`,
    unit: "lens",
    target: lens,
    status: "kept",
    tries: 1,
    created: new Date(Date.now() - 3 * DAY_MS).toISOString(),
    worktree: tmp("ad-cwd-"),
    gate: "pass x",
    approved: keptAt,
    kept: keptAt,
    reverted: "",
    version: 1,
    before,
    after: AFTER,
    evidence: [],
  };
  writeProposal(proposal, { HOME: home });
  return { home, callsFile, env, lessons, proposal };
};

const act = (h: Home, lens: string) =>
  withEnv(h.env, () =>
    actOnLens(lens, {
      env: h.env,
      session: "test-session-1",
      worktree: h.proposal.worktree,
    })
  );

const statusOf = (h: Home): string =>
  String(
    readFileSync(
      path.join(agenticdaddy(h.home), "proposals", `${h.proposal.id}.md`),
      "utf-8"
    ).match(/^status: (?<s>\S+)$/mu)?.groups?.s
  );

const NOT_PICKED: Spread = {
  findings: 20,
  runs: 5,
  documents: 3,
  outcome: "not-picked",
};

// Catches: a probation that decides before its 20 findings, or never.
test("probation waits for 20 known findings after the keep", () => {
  const h = kept("testing", { ...NOT_PICKED, findings: 19 });
  const found = probation("testing", h.env);
  assert.equal(found.kind, "waiting");
  assert.equal(found.kind === "waiting" ? found.count : -1, 19);
  const full = kept("testing", NOT_PICKED);
  assert.equal(probation("testing", full.env).kind, "revert");
  const fine = kept("testing", { ...NOT_PICKED, outcome: "picked" });
  assert.equal(probation("testing", fine.env).kind, "kept");
});

// Catches: a revert that does not restore the bytes, or leaves no ledger or observe line.
test("a revert writes the lessons before back, every byte, and says so", async () => {
  const h = kept("testing", NOT_PICKED);
  const acted = await act(h, "testing");
  assert.equal(acted.did, "revert");
  assert.equal(readFileSync(h.lessons, "utf-8"), BEFORE);
  assert.equal(statusOf(h), "reverted");
  const month = new Date().toISOString().slice(0, 7);
  const ledger = jsonLines(
    path.join(agenticdaddy(h.home), "outcomes", `${month}.jsonl`)
  );
  assert.ok(
    ledger.some(
      (l) => l.event === "proposal-reverted" && l.proposal === h.proposal.id
    )
  );
  const line = observeLines(h.home).find((l) => l.rule === "lens-loop");
  assert.equal(line?.did, "revert");
  assert.match(String(line?.why), /fell from 100% to 0%/u);
  assert.deepEqual(calls(h.callsFile), []);
});

// Catches: a revert to the baseline that leaves the kept lessons in place.
test("a revert of the first lessons removes the file: the baseline again", async () => {
  const h = kept("testing", NOT_PICKED, null);
  const acted = await act(h, "testing");
  assert.equal(acted.did, "revert");
  assert.equal(existsSync(h.lessons), false);
});

// Catches: a revert that throws away what the person wrote into the lessons since the keep.
test("lessons the person changed since the keep are left as they are", async () => {
  const h = kept("testing", NOT_PICKED);
  const mine = `${AFTER}- My own lesson.\n`;
  write(h.lessons, mine);
  assert.equal(probation("testing", h.env).kind, "left");
  const acted = await act(h, "testing");
  assert.notEqual(acted.did, "revert");
  assert.equal(readFileSync(h.lessons, "utf-8"), mine);
  assert.equal(statusOf(h), "kept");
});

// Catches: a revert that stopped after it saved `reverting` and is never finished, as its time moved
// the version past the keep; or one finished over lessons the person wrote since.
test("a revert that stopped half way is finished at the next act, and lessons changed since are left", async () => {
  for (const lessons of [AFTER, BEFORE]) {
    const h = kept("testing", NOT_PICKED);
    write(h.lessons, lessons);
    writeProposal(
      {
        ...h.proposal,
        status: "reverting",
        reverted: new Date().toISOString(),
      },
      { HOME: h.home }
    );
    const found = probation("testing", h.env);
    assert.equal(found.kind, "revert");
    assert.match(
      found.kind === "revert" ? found.why : "",
      /stopped before it ended/u
    );
    // oxlint-disable-next-line no-await-in-loop -- one at a time: each sets process.env
    const acted = await act(h, "testing");
    assert.equal(acted.did, "revert");
    assert.equal(readFileSync(h.lessons, "utf-8"), BEFORE);
    assert.equal(statusOf(h), "reverted");
  }
  const mine = kept("testing", NOT_PICKED);
  write(mine.lessons, `${AFTER}- My own lesson.\n`);
  writeProposal(
    {
      ...mine.proposal,
      status: "reverting",
      reverted: new Date().toISOString(),
    },
    { HOME: mine.home }
  );
  assert.equal(probation("testing", mine.env).kind, "left");
  const left = await act(mine, "testing");
  assert.notEqual(left.did, "revert");
  assert.equal(
    readFileSync(mine.lessons, "utf-8"),
    `${AFTER}- My own lesson.\n`
  );
  assert.equal(statusOf(mine), "reverting");
});

// Catches: Architecture reverted because its findings are not welcome.
test("architecture is not reverted by its pick rate alone", async () => {
  const h = kept("architecture", NOT_PICKED);
  assert.equal(probation("architecture", h.env).kind, "kept");
  const acted = await act(h, "architecture");
  assert.notEqual(acted.did, "revert");
  assert.equal(readFileSync(h.lessons, "utf-8"), AFTER);
});

// Catches: a proposal within 60 days of a revert, or within 30 days of another.
test("no proposal within 60 days of a revert, or 30 days of another proposal", async () => {
  const h = kept("testing", NOT_PICKED);
  await act(h, "testing");
  // 20 more known findings after the revert, from a minute on, would make the lens due
  const more = batch(
    "testing",
    { findings: 20, runs: 5, documents: 3, daysAgo: -0.001 },
    "03"
  );
  const file = findingsPath(h.home, "testing");
  write(file, `${readFileSync(file, "utf-8")}${more.join("\n")}\n`);
  const later = Date.now() + 30 * 60_000;
  assert.equal(
    lensState("testing", h.env, later).why,
    "it had a proposal in the last 30 days"
  );
  assert.equal(
    lensState("testing", h.env, later + 31 * DAY_MS).why,
    "it was reverted in the last 60 days"
  );
  const acted = await withEnv(h.env, () =>
    actOnLens("testing", {
      env: h.env,
      session: "test-session-1",
      worktree: h.proposal.worktree,
      now: later,
    })
  );
  assert.equal(acted.did, "nothing");
  assert.deepEqual(calls(h.callsFile), []);
});

// Catches: a revert with a switch off, one with no line in the observe log, or one never started
// after the switches go on because its key was logged while they were off.
test("with a switch off a failed probation is one observe line; switched on, a worker starts", () => {
  const h = kept("testing", NOT_PICKED, BEFORE, OBSERVE);
  const cwd = tmp("ad-cwd-");
  const spawns = path.join(tmp("ad-spawns-"), "spawns.jsonl");
  const logged = {
    NODE_OPTIONS: `--import=${pathToFileURL(SPAWN_LOG).href}`,
    SPAWN_LOG: spawns,
  };
  stop(h.home, cwd, { ...h.env, ...logged });
  stop(h.home, cwd, { ...h.env, ...logged });
  const lines = lensObserved(h.home).filter((l) => l.would === "revert");
  const month = new Date().toISOString().slice(0, 7);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.key, `lens-revert:${h.proposal.id}:${month}`);
  assert.equal(lines[0]?.started, false);
  assert.equal(readFileSync(h.lessons, "utf-8"), AFTER);
  assert.equal(statusOf(h), "kept");
  assert.deepEqual(jsonLines(spawns), []);
  // the worker would revert for real: its start is what counts here, so the stand-in fails
  stop(h.home, cwd, { ...h.env, ...logged, ...WRITING, STUB_EXIT: "1" });
  const started = jsonLines(spawns).filter(
    (l) => Array.isArray(l.args) && l.args[0] === WORKER
  );
  assert.equal(started.length, 1);
});
