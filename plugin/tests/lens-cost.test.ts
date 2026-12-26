// What a lens loop may spend (RSI design 3.10, decision 3, Fontez's answer A on card
// 6jG7xMcwc57cPFwC): each paid lens run holds its place in learn.log before it pays and ends with
// one line that names the loop, the lens, the part and the cost, so the $20 month counts it. The new
// loops, the skill loop and the lens loop together, get at most $5 of the month.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";

import { endLensRun, holdLensRun } from "../bin/commands/lens-cost.ts";
import { spentThisMonth } from "../hooks/lib/learn-state.ts";
import { reasonNotToTrigger } from "../hooks/lib/learn-trigger.ts";
import { tmp, write } from "./helpers.ts";
import { agenticdaddy, learnLog } from "./lens-loop-run.ts";

const SESSION = "test-session-1";

const home = (lines: readonly object[] = []): string => {
  const h = tmp("ad-home-");
  write(
    path.join(agenticdaddy(h), "learn.log"),
    lines.map((l) => `${JSON.stringify(l)}\n`).join("")
  );
  return h;
};

const spent = (cost: number, loop?: string): object => ({
  at: new Date().toISOString(),
  session: SESSION,
  run: `old-${Math.random()}`,
  result: "written",
  cost,
  ...(loop ? { loop } : {}),
});

// Catches: a paid lens run with no line in learn.log, or one the month does not count.
test("a held lens run ends with one line that names the loop, the lens, the part and the cost", () => {
  const h = home();
  const env = { HOME: h };
  const held = holdLensRun("testing", "draft", SESSION, env);
  assert.ok(typeof held !== "string", String(held));
  endLensRun(held, { result: "drafted", cost: 0.031234 }, env);
  const lines = learnLog(h);
  assert.deepEqual(
    lines.map((l) => [l.run, l.result, l.loop]),
    [
      [held.run, "started", "lens"],
      [held.run, "drafted", "lens"],
    ]
  );
  assert.equal(lines[1]?.lens, "testing");
  assert.equal(lines[1]?.part, "draft");
  assert.equal(lines[1]?.cost, 0.0312);
  assert.equal(spentThisMonth(env), 0.0312);
});

// Catches: a lens run that starts past the $5 share of the new loops.
test("past the $5 share of the new loops a lens run does not start, and holds nothing", () => {
  const h = home([spent(4.6, "skill")]);
  const env = { HOME: h };
  const held = holdLensRun("failure", "gate", SESSION, env);
  assert.equal(typeof held, "string");
  assert.match(String(held), /share of \$5\.00 a month/u);
  // the refusal ends its own line: nothing stays held
  const lines = learnLog(h).filter((l) => l.loop === "lens");
  assert.deepEqual(
    lines.map((l) => l.result),
    ["started", "limit"]
  );
  assert.equal(lines[1]?.cost, 0);
});

// Catches: a lens run that starts past the $20 month of learning.
test("past the month's limit a lens run does not start", () => {
  const h = home([spent(19.7)]);
  const held = holdLensRun("simplicity", "numbers", SESSION, { HOME: h });
  assert.match(String(held), /limit of \$20\.00 a month/u);
});

// Catches: a run still going that holds no share, so two runs at once pass the cap together.
test("a lens run still going holds its share in the log's order", () => {
  const ok = home([spent(4, "skill")]);
  const first = holdLensRun("examples", "draft", SESSION, { HOME: ok });
  assert.ok(typeof first !== "string");
  // $4 spent and $0.50 held by the first: a second makes $5.00, which is not past
  const second = holdLensRun("examples", "gate", SESSION, { HOME: ok });
  assert.ok(typeof second !== "string", String(second));
  const third = holdLensRun("examples", "gate", SESSION, { HOME: ok });
  assert.match(String(third), /share/u);
});

// Catches: the skill loop's triggers spending the share the lens loop used up.
test("the skill loop's trigger counts what the lens loop spent", () => {
  const h = home([spent(4.7, "lens")]);
  const env = {
    HOME: h,
    AGENTICDADDY_PROFILE: "standard",
    AGENTICDADDY_LOOPS: "skill",
  };
  assert.match(reasonNotToTrigger(env), /share of \$5\.00 a month/u);
  const fresh = home([spent(4.7)]);
  assert.equal(reasonNotToTrigger({ ...env, HOME: fresh }), "");
});
