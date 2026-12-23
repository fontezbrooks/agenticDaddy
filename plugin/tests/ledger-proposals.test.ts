// The measures of RSI increment 5 (design 6, row 5): the number of proposals, of approvals and of
// days to an approval, and the month's spend against its limit, read later from the ledger.
// Every test runs with a temporary HOME and the stand-in for claude (AGENTS.md).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { readLedger, writeSignal } from "../hooks/lib/ledger.ts";
import type { Signal } from "../hooks/lib/ledger.ts";
import { tmp, writeState } from "./helpers.ts";
import {
  SESSION as WORKER_SESSION,
  event,
  run,
  stub,
  transcript,
} from "./learn-worker-run.ts";
import {
  LINE,
  ledger,
  place,
  proposal,
  staged,
  writeSkill,
  learnedSkill,
} from "./proposal-run.ts";

const monthFile = (home: string): string =>
  path.join(
    home,
    ".claude",
    "agenticdaddy",
    "outcomes",
    `${new Date().toISOString().slice(0, 7)}.jsonl`
  );

const linesOf = (home: string): Record<string, unknown>[] =>
  existsSync(monthFile(home))
    ? readFileSync(monthFile(home), "utf-8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];

const eventsOf = (home: string, prefix: string) =>
  linesOf(home).filter((line) => String(line.event).startsWith(prefix));

// Catches: a writer that drops the new fields, or lets text into them.
test("the new events keep unit, proposal id, cost and limit, and nothing out of form", () => {
  const home = tmp();
  const env = { HOME: home };
  const good: Signal[] = [
    {
      event: "proposal-written",
      unit: "skill",
      proposal: "2026-12-23-skill-1",
    },
    { event: "proposal-kept", unit: "facts", proposal: "2026-12-23-facts-12" },
    { event: "learn-signal", reason: "debugging" },
    { event: "learn-signal", reason: "done-runs", unit: "skill" },
    { event: "learn-run", cost: 0.1234, limit: 20 },
  ];
  for (const s of good) {
    assert.equal(writeSignal("s-one", home, s, env), true, JSON.stringify(s));
  }
  const bad: unknown[] = [
    {
      event: "proposal-written",
      unit: "skills",
      proposal: "2026-12-23-skill-1",
    },
    { event: "proposal-kept", unit: "skill", proposal: "../../etc/passwd" },
    { event: "proposal-kept", unit: "skill", proposal: "learned-a skill text" },
    { event: "learn-run", cost: -1, limit: 20 },
    { event: "learn-run", cost: Number.NaN, limit: 20 },
    { event: "learn-run", cost: "0.1", limit: 20 },
    { event: "learn-run", cost: 0.1, limit: Number.POSITIVE_INFINITY },
    { event: "learn-signal", reason: "what the person typed" },
  ];
  for (const s of bad) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a signal out of form on purpose
    assert.equal(
      writeSignal("s-one", home, s as Signal, env),
      false,
      JSON.stringify(s)
    );
  }
  const lines = readLedger(env);
  assert.deepEqual(
    lines.map((l) => [
      l.event,
      l.stage,
      l.unit,
      l.proposal,
      l.reason,
      l.cost,
      l.limit,
    ]),
    [
      [
        "proposal-written",
        8,
        "skill",
        "2026-12-23-skill-1",
        undefined,
        undefined,
        undefined,
      ],
      [
        "proposal-kept",
        8,
        "facts",
        "2026-12-23-facts-12",
        undefined,
        undefined,
        undefined,
      ],
      [
        "learn-signal",
        8,
        undefined,
        undefined,
        "debugging",
        undefined,
        undefined,
      ],
      [
        "learn-signal",
        8,
        "skill",
        undefined,
        "done-runs",
        undefined,
        undefined,
      ],
      ["learn-run", 8, undefined, undefined, undefined, 0.1234, 20],
    ]
  );
});

// What the verb rule writes when a person types /ad:proposal <action> <id>.
const typed = (home: string, args: string): void => {
  writeState(home, {
    kind: "attended",
    verbs: [{ verb: "proposal", args, at: new Date().toISOString() }],
  });
};

// Catches: a proposal written, kept, rejected or reverted with no line, so the count of proposals,
// of approvals and of days to an approval can't be read later.
test("proposal new, keep, revert and reject each write one line with the unit and the id", () => {
  const at = place();
  const session = {};
  writeSkill(at.home, "learned-cache-keys", learnedSkill("learned-cache-keys"));
  ledger(at.home, [LINE]);
  const after = learnedSkill(
    "learned-cache-keys",
    undefined,
    "# Cache keys\n\nRead the key, then the lock file.\n"
  );
  const id = staged(at, { after }, session);
  assert.equal(proposal(["gate", id], at, "", session).status, 0);
  typed(at.home, `keep ${id}`);
  assert.equal(proposal(["keep", id], at, "", session).status, 0);
  typed(at.home, `revert ${id}`);
  assert.equal(proposal(["revert", id], at, "", session).status, 0);
  const other = staged(at, { after }, session);
  typed(at.home, `reject ${other}`);
  assert.equal(proposal(["reject", other], at, "", session).status, 0);
  const lines = eventsOf(at.home, "proposal-");
  assert.deepEqual(
    lines.map((l) => [l.event, l.unit, l.proposal, l.session]),
    [
      ["proposal-written", "skill", id, "test-session-1"],
      ["proposal-kept", "skill", id, "test-session-1"],
      ["proposal-reverted", "skill", id, "test-session-1"],
      ["proposal-written", "skill", other, "test-session-1"],
      ["proposal-rejected", "skill", other, "test-session-1"],
    ]
  );
  // days to an approval: from the line that wrote it to the line that kept it
  const days =
    (Date.parse(String(lines[1]?.at)) - Date.parse(String(lines[0]?.at))) /
    86_400_000;
  assert.ok(days >= 0 && days < 1, String(days));
});

// Catches: a paid run whose cost never reaches the ledger, so the month's spend against its limit
// can't be read there.
test("a learning run writes its signal before it pays, and its cost and the month's limit after", () => {
  const home = tmp();
  const s = stub();
  const r = run(home, event("Stop", transcript()), {
    ...s.extra,
    AGENTICDADDY_LEARN_MONTH: "12",
  });
  assert.equal(r.status, 0);
  const lines = eventsOf(home, "learn-");
  assert.deepEqual(
    lines.map((l) => [l.event, l.reason, l.session, l.stage]),
    [
      ["learn-signal", "debugging", WORKER_SESSION, 8],
      ["learn-run", undefined, WORKER_SESSION, 8],
    ]
  );
  // the first call 0.1112 and the second look 0.02, as the stand-in reports them
  assert.equal(lines[1]?.cost, 0.1312);
  assert.equal(lines[1]?.limit, 12);
});

// Catches: a run that was never paid for counted in the spend.
test("a run that stops before it pays writes no learn line", () => {
  const home = tmp();
  const s = stub();
  run(home, event("Stop", transcript()), {
    ...s.extra,
    AGENTICDADDY_LEARN_MONTH: "0",
  });
  assert.deepEqual(eventsOf(home, "learn-"), []);
});
