// The proposal of a lens loop (RSI design 5.7): one tool-less run, with the lean flags of the lens
// runs, proposes one change to the lessons: add, replace or remove one lesson of at most 300
// characters, naming at least three findings. Node builds the lessons file one version up, at most
// six lessons in 1,200 characters, and writes it as a proposal. Anything else writes nothing. A
// stand-in answers for the model.
import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { draftProposal } from "../bin/commands/lens-draft.ts";
import { parse, writeProposal } from "../bin/commands/proposal-file.ts";
import { runChecks } from "../bin/commands/proposal-gate.ts";
import { tmp, write } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import {
  DUE,
  WRITING,
  agenticdaddy,
  answer,
  calls,
  findingsPath,
  learnLog,
  stubbed,
  withEnv,
  writeBaseline,
  writeEvidence,
  writeFindings,
} from "./lens-loop-run.ts";

const LENS = "testing";
const LESSON = "Quote the line whose check can pass while the thing is broken.";
const ADD = {
  change: "add",
  lesson: 0,
  text: LESSON,
  findings: ["F1", "F2", "F3"],
};

interface Drafting {
  home: string;
  callsFile: string;
  env: Vars;
}

// A home where the lens is due, its evidence in the ledger, and a stand-in that gives `stdout`.
const due = (stdout: string, lessons?: string, extra: Vars = {}): Drafting => {
  const { home, calls: callsFile, vars } = stubbed();
  writeFindings(home, LENS, DUE);
  writeEvidence(home, LENS, DUE);
  writeBaseline(home, LENS);
  if (lessons !== undefined) {
    write(path.join(agenticdaddy(home), "panel", LENS, "lessons.md"), lessons);
  }
  return {
    home,
    callsFile,
    env: {
      HOME: home,
      PATH: process.env.PATH,
      ...vars,
      STUB_STDOUT: stdout,
      ...WRITING,
      ...extra,
    },
  };
};

const draft = (d: Drafting) =>
  withEnv(d.env, () =>
    draftProposal(LENS, {
      env: d.env,
      session: "test-session-1",
      worktree: tmp("ad-cwd-"),
    })
  );

const proposalIds = (home: string): string[] => {
  const dir = path.join(agenticdaddy(home), "proposals");
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith(".md"))
        .map((name) => name.slice(0, -3))
    : [];
};

const proposalText = (home: string, id: string): string =>
  readFileSync(path.join(agenticdaddy(home), "proposals", `${id}.md`), "utf-8");

const field = (text: string, name: string): unknown =>
  JSON.parse(
    String(text.match(new RegExp(`^${name}: (?<v>.*)$`, "mu"))?.groups?.v)
  );

const evidenceOf = (text: string): Record<string, unknown>[] =>
  text
    .split("Evidence:\n")[1]
    ?.split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line)) ?? [];

// Catches: a draft that writes no proposal, or one not built one version up with the new lesson.
test("an added lesson becomes a proposal one version up, with its evidence named first", async () => {
  const d = due(answer(ADD));
  const result = await draft(d);
  assert.ok("id" in result, JSON.stringify(result));
  assert.deepEqual([...result.named].length, 3);
  const text = proposalText(d.home, result.id);
  assert.match(text, /^unit: lens$/mu);
  assert.match(text, /^target: testing$/mu);
  assert.match(text, /^status: proposed$/mu);
  assert.equal(field(text, "Before"), null);
  assert.equal(field(text, "After"), `version: 1\n- ${LESSON}\n`);
  const evidence = evidenceOf(text);
  assert.equal(evidence.length, 20);
  assert.deepEqual(
    evidence.slice(0, 3).map((l) => l.n),
    [1, 2, 3]
  );
  // nothing changed in the target: only a keep writes it
  assert.ok(
    !existsSync(path.join(agenticdaddy(d.home), "panel", LENS, "lessons.md"))
  );
});

// 220 outcome lines newer than every other, all of one run on one document.
const crowd = (d: Drafting): void => {
  const month = new Date().toISOString().slice(0, 7);
  const start = Date.now() - 600_000;
  const lines = Array.from({ length: 220 }, (_, i) =>
    JSON.stringify({
      at: new Date(start + i * 1000).toISOString(),
      session: "test-session-1",
      project: "p",
      person: true,
      stage: 8,
      event: "lens-outcome",
      unit: "lens",
      lens: LENS,
      run: "one-run",
      document: "one-document",
      n: 1000 + i,
      outcome: "picked",
    })
  );
  appendFileSync(
    path.join(agenticdaddy(d.home), "outcomes", `${month}.jsonl`),
    `${lines.join("\n")}\n`
  );
};

// Catches: evidence cut to the newest 200 lines, which can drop the runs, the documents and the
// named findings that check 3 needs, after the draft was paid for.
test("past 200 outcome lines the evidence keeps five runs on three documents and the named findings", async () => {
  const d = due(answer(ADD));
  crowd(d);
  const result = await draft(d);
  assert.ok("id" in result, JSON.stringify(result));
  const evidence = evidenceOf(proposalText(d.home, result.id));
  assert.ok(evidence.length <= 200, String(evidence.length));
  assert.deepEqual(
    evidence.slice(0, 3).map((l) => l.n),
    [1, 2, 3]
  );
  assert.ok(new Set(evidence.map((l) => l.run)).size >= 5);
  assert.ok(new Set(evidence.map((l) => l.document)).size >= 3);
  const p = parse(proposalText(d.home, result.id));
  assert.ok(p);
  assert.equal(await runChecks(p, ["evidence"], d.env), null);
  assert.equal(calls(d.callsFile).length, 1);
});

// Catches: a draft run without the lean flags, or findings outside the marked block.
test("the draft is one lean tool-less call, with the findings as marked data", async () => {
  const d = due(answer(ADD));
  await draft(d);
  const [call, ...more] = calls(d.callsFile);
  assert.deepEqual(more, []);
  const args = call?.args ?? [];
  for (const [flag, value] of [
    ["--tools", ""],
    ["--setting-sources", ""],
    ["--max-budget-usd", "0.10"],
  ] as const) {
    assert.equal(args[args.indexOf(flag) + 1], value, flag);
  }
  for (const flag of ["--strict-mcp-config", "--no-session-persistence"]) {
    assert.ok(args.includes(flag), flag);
  }
  const stdin = call?.stdin ?? "";
  const tag = stdin.match(/^<(?<tag>lens-findings-[0-9a-f]{12}) /u)?.groups
    ?.tag;
  assert.ok(tag, stdin.slice(0, 80));
  const inside = stdin.split(`<${tag} `)[1]?.split(`</${tag}>`)[0] ?? "";
  assert.ok(inside.includes("quote testing 1"));
  assert.ok(stdin.trim().endsWith(`</${tag}>`));
});

// Catches: a token in a findings file edited by hand, sent to the model as it is.
test("the findings the draft sends are masked", async () => {
  const d = due(answer(ADD));
  const token = `sk-${"a".repeat(24)}`;
  const file = findingsPath(d.home, LENS);
  write(
    file,
    readFileSync(file, "utf-8").replace('quote testing 1"', `quote ${token}"`)
  );
  await draft(d);
  const stdin = calls(d.callsFile)[0]?.stdin ?? "";
  assert.ok(stdin.includes("quote "), stdin.slice(0, 80));
  assert.equal(stdin.includes(token), false);
});

// Catches: a paid draft with no line in learn.log.
test("the draft's cost is a line of the lens loop in learn.log", async () => {
  const d = due(answer(ADD, 0.0213));
  await draft(d);
  const lines = learnLog(d.home);
  assert.deepEqual(
    lines.map((l) => [l.result, l.loop, l.part]),
    [
      ["started", "lens", undefined],
      ["drafted", "lens", "draft"],
    ]
  );
  assert.equal(lines[1]?.cost, 0.0213);
});

// Catches: replace or remove that touches the wrong lesson or keeps the version.
test("replace and remove change the one lesson named, one version up", async () => {
  const now = "version: 2\n- one\n- two\n";
  const replaced = due(
    answer({ ...ADD, change: "replace", lesson: 2, text: "new" }),
    now
  );
  const r = await draft(replaced);
  assert.ok("id" in r, JSON.stringify(r));
  const text = proposalText(replaced.home, r.id);
  assert.equal(field(text, "Before"), now);
  assert.equal(field(text, "After"), "version: 3\n- one\n- new\n");
  const removed = due(
    answer({ ...ADD, change: "remove", lesson: 1, text: "" }),
    now
  );
  const m = await draft(removed);
  assert.ok("id" in m, JSON.stringify(m));
  assert.equal(
    field(proposalText(removed.home, m.id), "After"),
    "version: 3\n- two\n"
  );
});

const FOUR_LONG = `version: 4\n${Array.from({ length: 4 }, (_, i) => `- ${String(i).repeat(290)}\n`).join("")}`;
const SIX = `version: 6\n${Array.from({ length: 6 }, (_, i) => `- lesson ${i}\n`).join("")}`;

// Catches: a draft outside the limits of design 5.7 written as a proposal.
test("an answer outside the limits writes no proposal", async () => {
  const cases: [string, unknown, string | undefined, RegExp][] = [
    [
      "two findings",
      { ...ADD, findings: ["F1", "F2"] },
      undefined,
      /names 2 findings/u,
    ],
    [
      "the same finding thrice",
      { ...ADD, findings: ["F1", "F1", "F1"] },
      undefined,
      /names 1 findings/u,
    ],
    [
      "a finding not given",
      { ...ADD, findings: ["F1", "F2", "F99"] },
      undefined,
      /not given/u,
    ],
    [
      "a long lesson",
      { ...ADD, text: "x".repeat(301) },
      undefined,
      /over 300 characters/u,
    ],
    ["a line break", { ...ADD, text: "a\nb" }, undefined, /line break/u],
    ["a seventh lesson", ADD, SIX, /7 lessons, over the limit of 6/u],
    [
      "over 1,200 characters",
      { ...ADD, text: "y".repeat(100) },
      FOUR_LONG,
      /over the limit of 1200/u,
    ],
    [
      "no such lesson",
      { ...ADD, change: "replace", lesson: 9 },
      undefined,
      /replaces lesson 9, and there are 0/u,
    ],
    [
      "another change",
      { ...ADD, change: "rewrite" },
      undefined,
      /not add, replace or remove/u,
    ],
    ["no answer", undefined, undefined, /holds no answer/u],
  ];
  for (const [name, value, lessons, reason] of cases) {
    const d = due(answer(value), lessons);
    // oxlint-disable-next-line no-await-in-loop -- one at a time: each sets process.env
    const result = await draft(d);
    assert.ok("refused" in result, name);
    assert.match(result.refused, reason, name);
    assert.deepEqual(proposalIds(d.home), [], name);
  }
});

// Catches: a failed call with no cost line, or a proposal written from it.
test("a failed call writes its cost line and no proposal", async () => {
  const d = due(answer(ADD), undefined, { STUB_EXIT: "1" });
  const result = await draft(d);
  assert.ok("refused" in result);
  assert.match(result.refused, /the draft run failed: claude exited 1/u);
  assert.equal(learnLog(d.home).at(-1)?.result, "failed");
  assert.deepEqual(proposalIds(d.home), []);
});

// Catches: a draft paid again for a lens whose last paid draft wrote no proposal, now that the worker
// may try every day.
test("a lens pays for one draft in 30 days, also when that draft wrote no proposal", async () => {
  const failed = due(answer(ADD), undefined, { STUB_EXIT: "1" });
  assert.match(JSON.stringify(await draft(failed)), /the draft run failed/u);
  const refused = due(answer({ ...ADD, findings: ["F1"] }));
  assert.match(JSON.stringify(await draft(refused)), /names 1 findings/u);
  for (const d of [failed, refused]) {
    // oxlint-disable-next-line no-await-in-loop -- one at a time: each sets process.env
    const again = await draft(d);
    assert.match(
      JSON.stringify(again),
      /a draft of it was paid for in the last 30 days/u
    );
    assert.equal(calls(d.callsFile).length, 1);
  }
  // a run the share refused paid nothing, and an old draft counts no more
  const old = due(answer(ADD));
  const lines = [
    { at: new Date().toISOString(), result: "limit", cost: 0 },
    {
      at: new Date(Date.now() - 31 * 86_400_000).toISOString(),
      result: "failed",
      cost: 0.01,
    },
  ].map((l) =>
    JSON.stringify({ ...l, run: "x", loop: "lens", lens: LENS, part: "draft" })
  );
  write(
    path.join(agenticdaddy(old.home), "learn.log"),
    `${lines.join("\n")}\n`
  );
  assert.ok("id" in (await draft(old)));
  assert.equal(calls(old.callsFile).length, 1);
});

// Catches: a model call with a switch off, past the share, or for a lens that is not due.
test("no call with a switch off, past the share, or before the lens is due", async () => {
  const off = due(answer(ADD), undefined, { AGENTICDADDY_PROFILE: "observe" });
  assert.match(JSON.stringify(await draft(off)), /the lens loop is off/u);
  const option = due(answer(ADD), undefined, { AGENTICDADDY_LOOPS: "skill" });
  assert.match(JSON.stringify(await draft(option)), /the lens loop is off/u);
  const spent = due(answer(ADD));
  write(
    path.join(agenticdaddy(spent.home), "learn.log"),
    `${JSON.stringify({ at: new Date().toISOString(), run: "x", result: "written", cost: 4.8, loop: "skill" })}\n`
  );
  assert.match(JSON.stringify(await draft(spent)), /share of \$5\.00/u);
  const early = due(answer(ADD));
  writeFindings(early.home, LENS, { ...DUE, findings: 19 });
  assert.match(JSON.stringify(await draft(early)), /not due/u);
  const business = due(answer(ADD));
  const r = await withEnv(business.env, () =>
    draftProposal("risk", { env: business.env, session: null, worktree: tmp() })
  );
  assert.match(JSON.stringify(r), /not a lens of the spec roster/u);
  for (const d of [off, option, spent, early, business]) {
    assert.deepEqual(calls(d.callsFile), []);
  }
});

// Catches: a paid draft whose proposal can't pass check 3 or 4, or can't be written at all.
test("no call when the proposal could not be used: no baseline, too little evidence, no room", async () => {
  const bare = due(answer(ADD));
  rmSync(path.join(agenticdaddy(bare.home), "panel", LENS, "numbers.json"));
  assert.match(
    JSON.stringify(await draft(bare)),
    /check 4 can't pass yet: numbers: the numbers of the baseline of testing/u
  );
  const thin = due(answer(ADD));
  writeEvidence(thin.home, LENS, { ...DUE, runs: 4 });
  assert.match(
    JSON.stringify(await draft(thin)),
    /outcomes from 4 runs on 3 documents since its version: check 3 needs 5 on 3/u
  );
  const full = due(answer(ADD));
  const created = new Date().toISOString();
  for (const n of [1, 2, 3, 4, 5]) {
    writeProposal(
      {
        id: `${created.slice(0, 10)}-skill-${n}`,
        unit: "skill",
        target: `learned-waiting-${n}`,
        status: "proposed",
        tries: 1,
        created,
        worktree: tmp("ad-cwd-"),
        gate: "none",
        approved: "",
        kept: "",
        reverted: "",
        version: 0,
        before: null,
        after: "x",
        evidence: [],
      },
      { HOME: full.home }
    );
  }
  assert.match(JSON.stringify(await draft(full)), /five proposals wait/u);
  for (const d of [bare, thin, full]) {
    assert.deepEqual(calls(d.callsFile), []);
  }
});
