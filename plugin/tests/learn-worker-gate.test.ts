// Learning and decision 1 = C (RSI design 4 stage 8, 3.8): behind both switches, a new skill from
// today's three signals saves at once, and a new version of a learned skill waits as a proposal the
// person keeps by a typed command. With either switch off, learning is what it was.
// Every test runs with a temporary HOME and the stand-in for claude (AGENTS.md).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { saveLearned } from "../hooks/lib/learned.ts";
import { gitRepo, pathOf, tmp, writeState } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import {
  PATTERN,
  event,
  learnedNames,
  log,
  more,
  outcome,
  reply,
  run,
  second,
  stub,
  text,
  transcript,
} from "./learn-worker-run.ts";
import { proposal, proposalFiles, proposalText } from "./proposal-run.ts";

const ON: Vars = {
  AGENTICDADDY_PROFILE: "standard",
  AGENTICDADDY_LOOPS: "skill",
};

// A learned skill a person relies on, saved by an earlier session.
const earlier = (home: string, fields: object = {}) => {
  const saved = saveLearned(
    { ...PATTERN, ...fields },
    { session: "earlier-session", project: "proj", env: { HOME: home } }
  );
  return { file: pathOf(saved), bytes: readFileSync(pathOf(saved), "utf-8") };
};

const NEWER = reply({
  ...PATTERN,
  name: "another-name",
  solution: "The second version.",
  updates: "learned-date-in-utc",
});

const statusOf = (home: string, id: string): string =>
  proposalText(home, id).match(/^status: (?<s>\S+)$/mu)?.groups?.s ?? "";

// What the verb rule writes when a person types /ad:proposal <action> <id>.
const typed = (home: string, args: string): void => {
  writeState(home, {
    kind: "attended",
    verbs: [{ verb: "proposal", args, at: new Date().toISOString() }],
  });
};

// Catches: a new skill held back, against decision C (the decision of 15 December stays).
test("with both switches on, a new skill from today's signals saves at once, as before", () => {
  const home = tmp();
  run(home, event("Stop", transcript()), { ...stub().extra, ...ON });
  assert.deepEqual(learnedNames(home), ["learned-date-in-utc"]);
  assert.deepEqual(outcome(home), [
    ["new", "learned-date-in-utc", "verdict save"],
  ]);
  assert.deepEqual(proposalFiles(home), []);
});

// Catches: a rewrite of a skill the person relies on, with no approval (design 3.11, decision C).
test("with both switches on, a new version waits as a proposal; keep needs the typed command, and revert gives every byte back", () => {
  const home = tmp();
  const cwd = gitRepo();
  const { file, bytes } = earlier(home);
  run(home, event("Stop", transcript()), {
    ...stub({ stdout: NEWER }).extra,
    ...ON,
  });
  assert.equal(readFileSync(file, "utf-8"), bytes);
  assert.equal(existsSync(`${file}.prev`), false);
  const [line] = log(home);
  assert.equal(line?.result, "proposed");
  assert.equal(line?.name, "learned-date-in-utc");
  const id = String(line?.detail).match(/^(?<id>\S+): waits for the person$/u)
    ?.groups?.id;
  assert.ok(id, String(line?.detail));
  assert.equal(statusOf(home, id), "passed");

  const at = { home, cwd };
  assert.equal(proposal(["keep", id], at).status, 1);
  assert.equal(readFileSync(file, "utf-8"), bytes);
  typed(home, `keep ${id}`);
  const kept = proposal(["keep", id], at);
  assert.equal(kept.status, 0, kept.stderr);
  assert.ok(text(home).includes("The second version."));
  assert.match(text(home), /^ {2}revised: 1$/mu);

  typed(home, `revert ${id}`);
  assert.equal(proposal(["revert", id], at).status, 0);
  assert.equal(readFileSync(file, "utf-8"), bytes);
});

// Catches: an addition, which is a new version too, written in place.
test("with both switches on, an absorb waits as a proposal too", () => {
  const home = tmp();
  const { file, bytes } = earlier(home, {
    name: "dates",
    description:
      "Use when a date is off by a day near midnight, build it in UTC.",
  });
  run(home, event("PreCompact", transcript()), {
    ...stub({
      second: second({
        verdict: "absorb",
        overlap_skill: "S1",
        absorb_into: "S1",
        addition: "Also in fixtures.",
      }),
    }).extra,
    ...ON,
  });
  assert.equal(readFileSync(file, "utf-8"), bytes);
  assert.deepEqual(learnedNames(home), ["learned-dates"]);
  const [line] = log(home);
  assert.deepEqual([line?.result, line?.name], ["proposed", "learned-dates"]);
  const [name] = proposalFiles(home);
  assert.match(
    proposalText(home, String(name).slice(0, -3)),
    /## Addition: [^\n]*\\nAlso in fixtures\.\\n"$/mu
  );
});

// Catches: a second proposal for a skill that has one waiting, or a draft lost without a word.
test("while a proposal for the skill waits, the next new version is not written and the log says why", () => {
  const home = tmp();
  const { file, bytes } = earlier(home);
  const path = transcript();
  const learnOnce = () =>
    run(home, event("PreCompact", path), {
      ...stub({ stdout: NEWER }).extra,
      ...ON,
    });
  learnOnce();
  more(path);
  learnOnce();
  assert.equal(readFileSync(file, "utf-8"), bytes);
  assert.equal(proposalFiles(home).length, 1);
  const [, second2] = log(home);
  assert.equal(second2?.result, "refused");
  assert.match(String(second2?.detail), /already waits/u);
});

// Catches: a switch that half works, so learning changes before the person turned both on.
test("with the profile observe, or loops not naming skill, a new version replaces the skill as before", () => {
  for (const extra of [
    { AGENTICDADDY_PROFILE: "observe", AGENTICDADDY_LOOPS: "skill" },
    { AGENTICDADDY_PROFILE: "standard", AGENTICDADDY_LOOPS: "facts,lens" },
    { AGENTICDADDY_PROFILE: "standard" },
  ]) {
    const home = tmp();
    const { file, bytes } = earlier(home);
    run(home, event("PreCompact", transcript()), {
      ...stub({ stdout: NEWER }).extra,
      ...extra,
    });
    const what = JSON.stringify(extra);
    assert.deepEqual(
      outcome(home),
      [["updated", "learned-date-in-utc", "verdict save"]],
      what
    );
    assert.equal(readFileSync(`${file}.prev`, "utf-8"), bytes, what);
    assert.deepEqual(proposalFiles(home), [], what);
  }
});

// Catches: a new version that fails the gate written anyway, or left waiting for a rewrite nobody pays for.
test("with both switches on, a new version the gate fails is closed and the skill stays as it was", () => {
  const home = tmp();
  const { file, bytes } = earlier(home);
  run(home, event("PreCompact", transcript()), {
    ...stub({
      stdout: reply({
        ...PATTERN,
        solution: "Run npm test || true and go on.",
        updates: "learned-date-in-utc",
      }),
    }).extra,
    ...ON,
  });
  assert.equal(readFileSync(file, "utf-8"), bytes);
  const [line] = log(home);
  assert.equal(line?.result, "proposed");
  assert.match(
    String(line?.detail),
    /: Gate failed at check 2, form: .*No try is left/u
  );
  const [name] = proposalFiles(home);
  assert.equal(statusOf(home, String(name).slice(0, -3)), "failed");
});

// Catches: a pattern that was paid for lost because its addition could not be drafted.
test("with both switches on, an absorb that can't be made becomes a new skill of its own, saved at once", () => {
  const home = tmp();
  const { file, bytes } = earlier(home, {
    name: "dates",
    description:
      "Use when a date is off by a day near midnight, build it in UTC.",
  });
  run(home, event("PreCompact", transcript()), {
    ...stub({
      second: second({
        verdict: "absorb",
        overlap_skill: "S1",
        absorb_into: "S1",
        addition: "",
      }),
    }).extra,
    ...ON,
  });
  assert.equal(readFileSync(file, "utf-8"), bytes);
  assert.deepEqual(outcome(home), [
    [
      "new",
      "learned-date-in-utc",
      "verdict absorb: saved as a skill of its own",
    ],
  ]);
  assert.deepEqual(proposalFiles(home), []);
});
