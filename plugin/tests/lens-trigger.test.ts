// The trigger of a lens loop (RSI design 5.7, 3.8): 20 findings of a spec lens with a known outcome
// since its version, from five runs on three documents. With the profile observe or the option
// loops not naming lens, it writes one observe line a lens and month, and nothing else: no model is
// called and no proposal is written. The lenses of the business roster have no trigger.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { lensState } from "../hooks/lib/lens-loop.ts";
import { PLUGIN, ad, snapshot, tmp, write } from "./helpers.ts";
import {
  DUE,
  OBSERVE,
  agenticdaddy,
  lensObserved,
  stop,
  stubbed,
  writeFindings,
} from "./lens-loop-run.ts";

const OFF_BY_OPTION = {
  AGENTICDADDY_PROFILE: "standard",
  AGENTICDADDY_LOOPS: "skill",
};

const noProposal = (home: string): void => {
  assert.ok(!existsSync(path.join(agenticdaddy(home), "proposals")));
};

// Catches: a trigger that calls a model, writes a proposal or logs nothing in observe.
test("observe: a due spec lens writes one observe line with its counts, and nothing runs", () => {
  const { home, calls, vars } = stubbed();
  writeFindings(home, "requirements", DUE);
  stop(home, tmp("ad-cwd-"), { ...vars, ...OBSERVE });
  const lines = lensObserved(home);
  assert.equal(lines.length, 1, JSON.stringify(lines));
  const [line] = lines;
  assert.equal(line?.unit, "lens:requirements");
  assert.equal(line?.would, "propose");
  assert.equal(line?.trigger, "findings");
  assert.deepEqual(line?.counts, { findings: 20, runs: 5, documents: 3 });
  assert.match(String(line?.key), /^lens:requirements:0:\d{4}-\d{2}$/u);
  assert.ok(!existsSync(calls), "a model was called");
  noProposal(home);
});

// Catches: the option loops ignored, so that profile standard alone turns the loop on.
test("standard with loops not naming lens: the observe line only", () => {
  const { home, calls, vars } = stubbed();
  writeFindings(home, "failure", DUE);
  stop(home, tmp("ad-cwd-"), { ...vars, ...OFF_BY_OPTION });
  assert.deepEqual(
    lensObserved(home).map((l) => l.unit),
    ["lens:failure"]
  );
  assert.ok(!existsSync(calls), "a model was called");
  noProposal(home);
});

// Catches: the same evidence logged at every end of a turn.
test("a second end of a turn writes no second line for the same lens and month", () => {
  const { home, vars } = stubbed();
  writeFindings(home, "testing", DUE);
  const cwd = tmp("ad-cwd-");
  stop(home, cwd, { ...vars, ...OBSERVE });
  stop(home, cwd, { ...vars, ...OBSERVE });
  assert.equal(lensObserved(home).length, 1);
});

// Catches: a trigger for a lens of the business roster (decision 10).
test("a business lens with as many findings gets no trigger", () => {
  const { home, vars } = stubbed();
  writeFindings(home, "risk", DUE);
  writeFindings(home, "plain-message", DUE);
  stop(home, tmp("ad-cwd-"), { ...vars, ...OBSERVE });
  assert.deepEqual(lensObserved(home), []);
});

// Catches: a rule that counts findings with no known outcome, or too few runs or documents.
test("the rule: 20 findings with a known outcome, five runs, three documents", () => {
  const cases: [string, Parameters<typeof writeFindings>[2], boolean][] = [
    ["twenty", DUE, true],
    ["nineteen", { ...DUE, findings: 19 }, false],
    ["four runs", { ...DUE, runs: 4 }, false],
    ["two documents", { ...DUE, documents: 2 }, false],
    ["passed on only", { ...DUE, outcome: "passed-on" }, false],
    ["not picked", { ...DUE, outcome: "not-picked" }, true],
    ["applied", { ...DUE, outcome: "applied" }, true],
    ["left", { ...DUE, outcome: "left" }, true],
    ["no outcome", { ...DUE, outcome: () => null }, false],
  ];
  for (const [name, spread, isDue] of cases) {
    const home = tmp("ad-home-");
    writeFindings(home, "simplicity", spread);
    const state = lensState("simplicity", { HOME: home });
    assert.equal(state.isDue, isDue, `${name}: ${state.why}`);
  }
});

// Catches: ad.ts panel loops writing to the record, or not showing the counts it rests on.
test("ad.ts panel loops prints the counts of each spec lens and writes nothing", () => {
  const home = tmp("ad-home-");
  writeFindings(home, "requirements", DUE);
  writeFindings(home, "examples", { findings: 3, runs: 1, documents: 1 });
  const before = snapshot(agenticdaddy(home));
  const r = ad(["panel", "loops"], { home, cwd: tmp("ad-cwd-") });
  assert.equal(r.status, 0, r.stderr);
  assert.match(
    r.stdout,
    /requirements: version 0, 20 findings with a known outcome from 5 runs on 3 documents\. Due\./u
  );
  assert.match(
    r.stdout,
    /examples: version 0, 3 findings with a known outcome from 1 run on 1 document\. Not due: it needs 20/u
  );
  assert.match(r.stdout, /architecture: version 0, 0 findings/u);
  assert.match(r.stdout, /Loop: off/u);
  assert.match(r.stdout, /business roster keeps the record only/u);
  assert.deepEqual(snapshot(agenticdaddy(home)), before);
});

// Catches: a kept lesson that no panel run reads (design 3.11), a broken lessons file that stops
// the skill, or a non-zero exit that would replace the text of /ad:panel with an error.
test("ad.ts panel lessons prints the kept lessons for /ad:panel and always exits 0", () => {
  const home = tmp("ad-home-");
  const cwd = tmp("ad-cwd-");
  const none = ad(["panel", "lessons"], { home, cwd });
  assert.deepEqual(
    [none.status, none.stdout.trim()],
    [0, "No lens has kept lessons: each lens is its roster row alone."]
  );
  const panelDir = path.join(agenticdaddy(home), "panel");
  write(
    path.join(panelDir, "testing", "lessons.md"),
    "version: 2\n- Quote the check that can pass while broken.\n"
  );
  write(path.join(panelDir, "failure", "lessons.md"), "no version line\n");
  write(
    path.join(panelDir, "risk", "lessons.md"),
    "version: 1\n- Not a spec lens.\n"
  );
  const r = ad(["panel", "lessons"], { home, cwd });
  assert.equal(r.status, 0, r.stderr);
  assert.match(
    r.stdout,
    /^- testing, version 2:\n {2}- Quote the check that can pass while broken\.$/mu
  );
  assert.match(r.stdout, /^- failure: its lessons\.md is not a lessons file/mu);
  assert.equal(r.stdout.includes("Not a spec lens"), false);
  assert.equal(ad(["panel", "lessons", "extra"], { home, cwd }).status, 0);
  const skill = readFileSync(
    path.join(PLUGIN, "skills", "panel", "SKILL.md"),
    "utf-8"
  );
  assert.ok(skill.includes("!`ad.ts panel lessons`"));
});
