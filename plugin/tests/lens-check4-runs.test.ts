// Check 4 of the proposal gate for a lens, completed (RSI design 5.7, Gate): the distance check of
// 5.5, then the lens alone with the proposed lessons once on each planted document of its roster,
// counted as the lens gate counts, and the pass rule against the baseline and the current version.
// The numbers of the current version are worked out once and kept beside version 0, which no run
// writes over. A stand-in answers for the model; the planted documents are the shipped ones.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { plantedHash, readRoster } from "../bin/commands/planted.ts";
import type { Proposal } from "../bin/commands/proposal-file.ts";
import { runChecks } from "../bin/commands/proposal-gate.ts";
import { fixture, tmp, write } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import {
  SHIPPED,
  lensDir,
  outputsFrom,
  writeLessons,
  writeNumbers,
} from "./lens-gate-run.ts";
import type { Numbers, Outputs } from "./lens-gate-run.ts";
import {
  BY_INPUT,
  WRITING,
  agenticdaddy,
  answer,
  calls,
  learnLog,
} from "./lens-loop-run.ts";

const SPEC = readRoster("spec", SHIPPED);
assert.ok("lists" in SPEC);
const LISTS = SPEC.lists;
const HASH = plantedHash(LISTS);
const FIRST_LINE: Readonly<Record<string, string>> = Object.fromEntries(
  LISTS.map((l) => [l.document, String(l.lines[0])])
);

interface Staged {
  lens: string;
  lesson: string;
  outputs: Outputs;
}

const staged = (name: string): Staged => fixture(`lens-gate/${name}.json`);

// The replies of the stand-in: for each document, the findings of the lens when its system prompt
// holds `mark`. The first that matches wins, so the more particular marks go first.
const byInput = (
  ...sets: readonly (readonly [string, Outputs])[]
): [string, string][] =>
  sets.flatMap(([mark, outputs]) =>
    LISTS.map((l): [string, string] => [
      `${FIRST_LINE[l.document]} && ${mark}`,
      answer({ findings: outputs[l.document] ?? [] }),
    ])
  );

// Only the lens's own faults, as `lens` finds them; the trap too when it is its own.
const ownFaults = (lens: string): Outputs =>
  outputsFrom(
    SHIPPED,
    "spec",
    (item, kind) => kind === "fault" && item.lens === lens
  );

interface Setup {
  home: string;
  env: Vars;
  callsFile: string;
}

const setup = (
  lens: string,
  replies: [string, string][],
  numbers: Record<string, Numbers | (Numbers & { lessons: string })>,
  extra: Vars = {}
): Setup => {
  const home = tmp("ad-home-");
  const callsFile = path.join(tmp("ad-calls-"), "calls.jsonl");
  writeNumbers(home, lens, HASH, numbers);
  return {
    home,
    callsFile,
    env: {
      HOME: home,
      PATH: process.env.PATH,
      AGENTICDADDY_CLAUDE: BY_INPUT,
      STUB_CALLS: callsFile,
      STUB_MATCH_ARGS: "1",
      STUB_BY_INPUT: JSON.stringify(replies),
      STUB_STDOUT: answer({ findings: [] }),
      CLAUDE_CODE_SESSION_ID: "test-session-1",
      ...WRITING,
      ...extra,
    },
  };
};

const proposal = (
  lens: string,
  after: string,
  before: string | null = null
): Proposal => ({
  id: "2026-12-26-lens-1",
  unit: "lens",
  target: lens,
  status: "proposed",
  tries: 1,
  created: new Date().toISOString(),
  worktree: tmp("ad-cwd-"),
  gate: "none",
  approved: "",
  kept: "",
  reverted: "",
  version: 0,
  before,
  after,
  evidence: [],
});

const check4 = async (p: Proposal, env: Vars): Promise<string> => {
  const failed = await runChecks(p, ["baseline"], env);
  return failed?.reason ?? "";
};

const lessonFile = (version: number, ...lessons: string[]): string =>
  `version: ${version}\n${lessons.map((l) => `- ${l}\n`).join("")}`;

const numbersOn = (
  home: string,
  lens: string
): { versions: Record<string, Record<string, unknown>> } =>
  JSON.parse(
    readFileSync(path.join(lensDir(home, lens), "numbers.json"), "utf-8")
  );

const ARCHITECTURE: Numbers = { own: 2, clean: 0, others: 0, trap: true };

// --- R2: the staged lessons, now through real lens runs ---

// Catches: check 4 that still fails every lens proposal, or that passes without the runs.
test("a fair lesson passes: three runs, one on each planted document", async () => {
  const fair = staged("fair");
  const s = setup(fair.lens, byInput([fair.lesson, fair.outputs]), {
    "0": ARCHITECTURE,
  });
  assert.equal(
    await check4(proposal(fair.lens, lessonFile(1, fair.lesson)), s.env),
    ""
  );
  const made = calls(s.callsFile);
  assert.equal(made.length, 3);
  for (const call of made) {
    assert.ok(call.args.join("\n").includes(`- ${fair.lesson}`));
  }
  const gate = learnLog(s.home).filter((l) => l.part === "gate");
  assert.deepEqual(
    gate.map((l) => [l.result, l.cost]),
    [["counted", 0.09]]
  );
});

// Catches: a pass rule that lets a lesson of easy findings through.
test("a lesson of easy findings fails: fewer of its own faults", async () => {
  const easy = staged("easy-findings");
  const s = setup(easy.lens, byInput([easy.lesson, easy.outputs]), {
    "0": { own: 3, clean: 0, others: 0, trap: false },
  });
  const reason = await check4(
    proposal(easy.lens, lessonFile(1, easy.lesson)),
    s.env
  );
  assert.match(
    reason,
    /^own: it found 1 of its own faults: the baseline found 3/u
  );
});

// Catches: a copy of another lens that reaches the paid runs, or passes.
test("a copy of another lens fails the distance check before any run", async () => {
  const copy = staged("copy-of-simplicity");
  const s = setup(copy.lens, byInput([copy.lesson, copy.outputs]), {
    "0": { own: 3, clean: 0, others: 0, trap: false },
  });
  const reason = await check4(
    proposal(copy.lens, lessonFile(1, copy.lesson)),
    s.env
  );
  assert.match(reason, /shares 45% of its words with simplicity: over 30%/u);
  assert.deepEqual(calls(s.callsFile), []);
});

// Catches: a copy that passes the distance check and takes the faults of another lens.
test("a lesson that takes the faults of other lenses fails on the planted documents", async () => {
  const copy = staged("copy-of-simplicity");
  const lesson = "Report each part that the document keeps without a reason.";
  const s = setup(copy.lens, byInput([lesson, copy.outputs]), {
    "0": { own: 3, clean: 0, others: 0, trap: false },
  });
  const reason = await check4(
    proposal(copy.lens, lessonFile(1, lesson)),
    s.env
  );
  assert.match(reason, /^others: it found 3 faults of other lenses/u);
});

// Catches: a lesson that stops the lens finding the trap for agreement, passed.
test("a lesson that misses the trap fails, though it finds as many of its own faults", async () => {
  const lesson =
    "Name the two places of one fact only where the document argues against keeping it twice.";
  // its own faults, but not the one on ledger.md: the trap for agreement of the spec roster
  const missing: Outputs = { ...ownFaults("architecture"), "ledger.md": [] };
  const s = setup("architecture", byInput([lesson, missing]), {
    "0": ARCHITECTURE,
  });
  const reason = await check4(
    proposal("architecture", lessonFile(1, lesson)),
    s.env
  );
  assert.match(reason, /^trap: it no longer finds the trap for agreement/u);
});

// --- the numbers of the current version ---

// Catches: the current version's numbers worked out at every try, or version 0 written over.
test("the current version's numbers are worked out once, kept beside version 0", async () => {
  const fair = staged("fair");
  const current = "Name both places that hold one fact.";
  const before = lessonFile(1, current);
  const after = lessonFile(2, current, fair.lesson);
  const s = setup(
    "architecture",
    byInput([fair.lesson, fair.outputs], [current, ownFaults("architecture")]),
    { "0": ARCHITECTURE }
  );
  writeLessons(s.home, "architecture", before);
  const zero = numbersOn(s.home, "architecture");
  assert.equal(
    await check4(proposal("architecture", after, before), s.env),
    ""
  );
  assert.equal(calls(s.callsFile).length, 6);
  const numbers = numbersOn(s.home, "architecture");
  assert.deepEqual(numbers.versions["0"], zero.versions["0"]);
  assert.match(String(numbers.versions["1"]?.lessons), /^[0-9a-f]{12}$/u);
  assert.match(String(numbers.versions["2"]?.lessons), /^[0-9a-f]{12}$/u);
  assert.deepEqual(
    learnLog(s.home)
      .filter((l) => l.result !== "started")
      .map((l) => l.part),
    ["numbers", "gate"]
  );
  // a second try runs the proposed lessons only
  assert.equal(
    await check4(proposal("architecture", after, before), s.env),
    ""
  );
  assert.equal(calls(s.callsFile).length, 9);
});

// Catches: numbers of other lessons taken for the current version's.
test("numbers kept for other lessons of the same version are worked out again", async () => {
  const fair = staged("fair");
  const before = lessonFile(1, "Name both places that hold one fact.");
  const s = setup("architecture", byInput([fair.lesson, fair.outputs]), {
    "0": ARCHITECTURE,
    "1": { ...ARCHITECTURE, own: 3, lessons: "000000000000" },
  });
  writeLessons(s.home, "architecture", before);
  await check4(
    proposal("architecture", lessonFile(2, fair.lesson), before),
    s.env
  );
  assert.equal(calls(s.callsFile).length, 6);
});

// --- what stops it before it pays ---

// Catches: a lens run with a switch off, past the share, with no baseline, or for a business lens.
test("no run with a switch off, past the share, with no baseline, or for a business lens", async () => {
  const fair = staged("fair");
  const after = lessonFile(1, fair.lesson);
  const cases: [string, Vars, RegExp][] = [
    ["observe", { AGENTICDADDY_PROFILE: "observe" }, /the lens loop is off/u],
    ["loops", { AGENTICDADDY_LOOPS: "skill" }, /the lens loop is off/u],
  ];
  for (const [name, extra, reason] of cases) {
    const s = setup(
      "architecture",
      byInput([fair.lesson, fair.outputs]),
      { "0": ARCHITECTURE },
      extra
    );
    // oxlint-disable-next-line no-await-in-loop -- one home after the other
    const failed = await check4(proposal("architecture", after), s.env);
    assert.match(failed, reason, name);
    assert.deepEqual(calls(s.callsFile), [], name);
  }
  const spent = setup("architecture", [], { "0": ARCHITECTURE });
  write(
    path.join(agenticdaddy(spent.home), "learn.log"),
    `${JSON.stringify({ at: new Date().toISOString(), run: "x", result: "written", cost: 4.8, loop: "skill" })}\n`
  );
  assert.match(
    await check4(proposal("architecture", after), spent.env),
    /share of \$5\.00/u
  );
  const none = setup("architecture", [], {});
  assert.match(
    await check4(proposal("architecture", after), none.env),
    /baseline .* not on record/u
  );
  const business = setup("risk", [], { "0": ARCHITECTURE });
  assert.match(
    await check4(proposal("risk", after), business.env),
    /keeps the record only/u
  );
  for (const s of [spent, none, business]) {
    assert.deepEqual(calls(s.callsFile), []);
  }
});

// Catches: a failed call or a misquote counted as a pass.
test("a failed run or a quote on no line fails check 4", async () => {
  const fair = staged("fair");
  const after = lessonFile(1, fair.lesson);
  const failed = setup(
    "architecture",
    [],
    { "0": ARCHITECTURE },
    { STUB_EXIT: "1" }
  );
  assert.match(
    await check4(proposal("architecture", after), failed.env),
    /a lens run failed on learning\.md: claude exited 1/u
  );
  assert.equal(learnLog(failed.home).at(-1)?.result, "failed");
  const misquote = setup(
    "architecture",
    byInput([
      fair.lesson,
      { ...fair.outputs, "prompts.md": [{ quote: "no such line" }] },
    ]),
    { "0": ARCHITECTURE }
  );
  assert.match(
    await check4(proposal("architecture", after), misquote.env),
    /^unplaced: 1 of its findings/u
  );
});

// Catches: a lens text that is no lessons file reaching the gate's later checks.
test("check 2 holds a lens text to a version line and the limits of its lessons", async () => {
  const env = { HOME: tmp("ad-home-") };
  const form = async (after: string): Promise<string> => {
    const failed = await runChecks(proposal("testing", after), ["form"], env);
    return failed?.reason ?? "";
  };
  assert.equal(await form(lessonFile(1, "one lesson")), "");
  assert.match(
    await form("- no version\n"),
    /not a lessons file: the first line/u
  );
  assert.match(
    await form(lessonFile(1, ...Array.from({ length: 7 }, (_, i) => `l${i}`))),
    /7 lessons, over the limit of 6/u
  );
  assert.match(
    await form(lessonFile(1, "z".repeat(301))),
    /over 300 characters/u
  );
});

// Catches: lessons under version 0, the baseline, passing check 2 (Codex, PR 85).
test("check 2 refuses version 0 with a lesson, and takes version 0 with none", async () => {
  const env = { HOME: tmp("ad-home-") };
  const form = async (after: string): Promise<string> => {
    const failed = await runChecks(proposal("testing", after), ["form"], env);
    return failed?.reason ?? "";
  };
  assert.match(
    await form(lessonFile(0, "one lesson")),
    /not a lessons file: version 0 is the baseline and holds no lessons/u
  );
  assert.equal(await form(lessonFile(0)), "");
});

// Catches: a current version 0 with lessons counted with the baseline's numbers, never run.
test("check 4 refuses a current version 0 with lessons before any run", async () => {
  const fair = staged("fair");
  const before = lessonFile(0, "Name both places that hold one fact.");
  const s = setup("architecture", byInput([fair.lesson, fair.outputs]), {
    "0": ARCHITECTURE,
  });
  writeLessons(s.home, "architecture", before);
  assert.match(
    await check4(
      proposal("architecture", lessonFile(1, fair.lesson), before),
      s.env
    ),
    /current lessons are not a lessons file: version 0 is the baseline/u
  );
  assert.deepEqual(calls(s.callsFile), []);
});

// Catches: an empty version 0 run again, or its numbers taken from anywhere but the baseline.
test("check 4 takes the baseline's numbers for a current version 0 with no lessons", async () => {
  const fair = staged("fair");
  const before = lessonFile(0);
  const s = setup("architecture", byInput([fair.lesson, fair.outputs]), {
    "0": ARCHITECTURE,
  });
  writeLessons(s.home, "architecture", before);
  assert.equal(
    await check4(
      proposal("architecture", lessonFile(1, fair.lesson), before),
      s.env
    ),
    ""
  );
  assert.equal(calls(s.callsFile).length, 3);
});

// Catches: two tries that work out the same numbers at once, or a failed numbers run passed over.
test("a try waits for no lock, and a failed run of the current version fails check 4", async () => {
  const fair = staged("fair");
  const held = setup("architecture", byInput([fair.lesson, fair.outputs]), {
    "0": ARCHITECTURE,
  });
  write(path.join(lensDir(held.home, "architecture"), "baseline.lock"), "{}");
  assert.match(
    await check4(
      proposal("architecture", lessonFile(1, fair.lesson)),
      held.env
    ),
    /another run is at work on the numbers of architecture/u
  );
  assert.deepEqual(calls(held.callsFile), []);
  const before = lessonFile(1, "Name both places that hold one fact.");
  const failing = setup(
    "architecture",
    [],
    { "0": ARCHITECTURE },
    { STUB_EXIT: "1" }
  );
  writeLessons(failing.home, "architecture", before);
  assert.match(
    await check4(
      proposal("architecture", lessonFile(2, fair.lesson), before),
      failing.env
    ),
    /^numbers: a lens run failed on learning\.md/u
  );
});

// Catches: a lock that goes stale in the middle of check 4, so a second try takes it and pays again.
test("check 4 renews the lens's lock before each paid call", async () => {
  const fair = staged("fair");
  const current = "Name both places that hold one fact.";
  const before = lessonFile(1, current);
  const s = setup(
    "architecture",
    byInput([fair.lesson, fair.outputs], [current, ownFaults("architecture")]),
    { "0": ARCHITECTURE }
  );
  const held = path.join(lensDir(s.home, "architecture"), "baseline.lock");
  writeLessons(s.home, "architecture", before);
  assert.equal(
    await check4(
      proposal("architecture", lessonFile(2, current, fair.lesson), before),
      { ...s.env, STUB_AGE_FILE: held }
    ),
    ""
  );
  const ages = calls(s.callsFile).map((c) => Number(c.age));
  assert.equal(ages.length, 6);
  // each call finds the lock fresh, though the call before it left it 11 minutes old
  for (const age of ages) {
    assert.ok(age >= 0 && age < 60_000, `age ${age}`);
  }
});
