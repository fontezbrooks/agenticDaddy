// The spending guard of ad.ts panel baseline: one call of the command spends at most its cap, $1.50
// unless --cap sets less. It stops before a lens whose three runs could pass the cap, and before a
// run that could pass it. A run whose cost is not known counts at the most a run may spend.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { ROSTERS } from "../bin/commands/planted.ts";
import { tmp } from "./helpers.ts";
import {
  baseline,
  numbersFile,
  readNumbers,
  reply,
  spentOf,
} from "./lens-baseline-run.ts";

// The lenses whose numbers were written.
const recorded = (home: string): string[] =>
  [...ROSTERS.spec, ...ROSTERS.business]
    .filter((lens) => existsSync(numbersFile(home, lens)))
    .toSorted();

const FIRST_FIVE = ROSTERS.spec.slice(0, 5);

// Catches: --all going on past $1.50, or starting a lens it can't finish under the cap.
test("--all stops before a lens whose runs could pass the cap of $1.50", () => {
  const home = tmp("ad-home-");
  const r = baseline(home, ["--all"], { stdout: reply([], 0.09) });
  assert.equal(r.status, 1);
  assert.equal(r.calls.length, 15);
  assert.equal(spentOf(r), 1.35);
  assert.deepEqual(recorded(home), FIRST_FIVE.toSorted());
  assert.match(
    r.stderr,
    /^Stopped before simplicity: its runs could pass the cap of \$1\.5000 \(\$1\.3500 spent\)\. Not run: simplicity, disruption, competition, customer, risk, systems, plain-message\.$/mu
  );
});

// Catches: a run started that could pass the cap because the runs before it cost more than their cap.
test("it stops before a run that could pass the cap, also inside a lens", () => {
  const home = tmp("ad-home-");
  const r = baseline(home, ["--all"], { stdout: reply([], 0.3) });
  assert.equal(r.status, 1);
  assert.equal(r.calls.length, 5);
  assert.ok(spentOf(r) <= 1.5);
  assert.deepEqual(recorded(home), ["requirements"]);
  assert.match(
    r.stderr,
    /^examples: stopped before its run on prompts\.md: it could pass the cap of \$1\.5000 \(\$1\.5000 spent\)\. Nothing was written for it\.$/mu
  );
  assert.match(r.stderr, /^Not run: testing, architecture,/mu);
});

// Catches: a reply with no cost counted as free, which would let the run pass the cap.
test("a reply with no cost counts at the most one run may spend", () => {
  const home = tmp("ad-home-");
  const r = baseline(home, ["--all"], { stdout: reply([], null) });
  assert.equal(r.status, 1);
  assert.equal(r.calls.length, 15);
  assert.equal(spentOf(r), 1.5);
  assert.deepEqual(recorded(home), FIRST_FIVE.toSorted());
});

// Catches: a run killed at its time limit counted as free, or written as a run with no findings.
test("a run killed at its time limit fails the lens and counts at the most one run may spend", () => {
  const home = tmp("ad-home-");
  const r = baseline(
    home,
    ["architecture"],
    { sleep: 5000 },
    {
      AGENTICDADDY_LENS_TIMEOUT_MS: "300",
    }
  );
  assert.equal(r.status, 1);
  assert.match(r.stderr, /the run on learning\.md failed: timed out/u);
  assert.equal(spentOf(r), 0.1);
  assert.equal(readNumbers(home, "architecture"), null);
});

// Catches: --cap raised past $1.50, or a lower cap not kept.
test("--cap sets a lower cap, and a cap above $1.50 or not a positive amount is a wrong call", () => {
  const home = tmp("ad-home-");
  const low = baseline(home, ["architecture", "--cap", "0.2"]);
  assert.equal(low.status, 1);
  assert.equal(low.calls.length, 0);
  assert.match(
    low.stderr,
    /^Stopped before architecture: its runs could pass the cap of \$0\.2000/mu
  );
  const enough = baseline(home, ["risk", "--cap", "0.30"]);
  assert.equal(enough.status, 0, enough.stderr);
  assert.match(enough.stdout, /of the \$0\.3000 cap\.$/mu);
  for (const cap of ["1.51", "2", "0", "-1", "abc", ""]) {
    const r = baseline(tmp("ad-home-"), ["architecture", "--cap", cap]);
    assert.equal(r.status, 2, cap);
    assert.match(r.stderr, /\[--cap <usd>\]/u, cap);
    assert.equal(r.calls.length, 0, cap);
  }
});
