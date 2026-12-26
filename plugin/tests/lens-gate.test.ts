// The lens gate (RSI design 5.7, check 4, steps 2 to 4): counts of a lens's findings on the planted
// documents, and the pass rule against the numbers on record. Lens outputs are staged, no model runs.
// Every test has its own temporary home; the planted lists are a copy, approved there by the test.
import assert from "node:assert/strict";
import { test } from "node:test";

import { countDocument, gateLens } from "../bin/commands/lens-gate.ts";
import type { GateResult } from "../bin/commands/lens-gate.ts";
import { plantedHash, readRoster } from "../bin/commands/planted.ts";
import { must, tmp } from "./helpers.ts";
import {
  listFiles,
  copyPlanted,
  editList,
  outputsFrom,
  writeLessons,
  writeNumbers,
} from "./lens-gate-run.ts";
import type { Numbers, Outputs } from "./lens-gate-run.ts";

const hashOf = (dir: string, roster: "spec" | "business"): string => {
  const read = readRoster(roster, dir);
  assert.ok("lists" in read);
  return plantedHash(read.lists);
};

const listOf = (dir: string, roster: "spec" | "business", document: string) => {
  const read = readRoster(roster, dir);
  assert.ok("lists" in read);
  return must(
    read.lists.find((l) => l.document === document),
    document
  );
};

// Architecture on the spec roster finds its own three faults, the trap among them, and nothing else.
const ownOnly = (dir: string, lens = "architecture"): Outputs =>
  outputsFrom(
    dir,
    "spec",
    (item, kind) => kind === "fault" && item.lens === lens
  );

const n = (
  own: number,
  clean: number,
  others: number,
  trap: boolean
): Numbers => ({
  own,
  clean,
  others,
  trap,
});

const ready = (
  versions: Record<string, Numbers>,
  lens = "architecture"
): { dir: string; home: string } => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  writeNumbers(home, lens, hashOf(dir, "spec"), versions);
  return { dir, home };
};

const run = (
  where: { dir: string; home: string },
  outputs: Readonly<Record<string, unknown>>,
  lens = "architecture"
): GateResult =>
  gateLens({ lens, outputs, dir: where.dir, env: { HOME: where.home } });

const failureOf = (result: GateResult): string => {
  assert.ok("total" in result, JSON.stringify(result));
  return result.failure?.reason ?? "pass";
};

// A copy of the planted folder in which no list is approved, as every list shipped first.
const unapproved = (): string => {
  const dir = copyPlanted();
  for (const roster of ["spec", "business"]) {
    for (const name of listFiles(dir, roster)) {
      editList(dir, roster, name.replace(".faults.json", ".md"), (l) => ({
        ...l,
        approved: false,
        approvedBy: "",
      }));
    }
  }
  return dir;
};

// Catches: a gate that counts faults from lists nobody approved (R1).
test("the gate refuses lists nobody approved, and counts nothing", () => {
  const home = tmp("ad-home-");
  const dir = unapproved();
  const result = gateLens({
    lens: "architecture",
    outputs: ownOnly(dir),
    dir,
    env: { HOME: home },
  });
  assert.ok("refused" in result);
  assert.match(result.refused, /not approved by a person/u);
  assert.equal("total" in result, false);
});

// Catches: a gate that counts the approved lists of a roster when one other list is not approved.
test("one list of the roster not approved is enough to refuse", () => {
  const dir = copyPlanted(true);
  editList(dir, "spec", "prompts.md", (l) => ({ ...l, approved: false }));
  const result = run({ dir, home: tmp("ad-home-") }, ownOnly(dir));
  assert.deepEqual(result, {
    refused:
      "spec/prompts.md: its fault list is not approved by a person, so no fault on it counts.",
  });
});

// Catches: an approval with no name behind it read as approved.
test("approved with nobody named is not approved", () => {
  const dir = copyPlanted(true);
  editList(dir, "spec", "ledger.md", (l) => ({ ...l, approvedBy: "  " }));
  const result = run({ dir, home: tmp("ad-home-") }, ownOnly(dir));
  assert.ok("refused" in result && result.refused.startsWith("spec/ledger.md"));
});

// Catches: a count that takes a finding twice, counts the other lens's fault as its own, or
// misses the clean passage or a quote that is on no line.
test("countDocument counts own faults once, clean findings, others' faults and unplaced quotes", () => {
  const dir = copyPlanted(true);
  const list = listOf(dir, "spec", "learning.md");
  const counted = countDocument(list, "architecture", [
    { quote: "`tell` reads the worker's temporary draft files" },
    { quote: "reads the worker's temporary draft" },
    { quote: "both save through `saveLearned`" },
    { quote: "A skill nobody used for 90 days is deleted with its folder." },
    { quote: "a sentence the document does not hold" },
  ]);
  assert.deepEqual(counted, {
    counts: { own: 1, clean: 1, others: 1, trap: false, unplaced: 1 },
  });
});

// Catches: countDocument used alone on a list nobody approved.
test("countDocument refuses a list that is not approved", () => {
  const list = listOf(unapproved(), "spec", "ledger.md");
  assert.deepEqual(countDocument(list, "architecture", []), {
    refused:
      "spec/ledger.md: its fault list is not approved by a person, so no fault on it counts.",
  });
});

// Catches: a gate that passes a lens that was run on only some of the documents.
test("the gate refuses outputs that leave out a document of the roster, or name another", () => {
  const where = ready({ "0": n(3, 0, 0, true) });
  const { "ledger.md": _gone, ...rest } = ownOnly(where.dir);
  assert.deepEqual(run(where, rest), {
    refused:
      "The lens has no findings for ledger.md: it runs on every planted document of its roster.",
  });
  assert.deepEqual(run(where, { ...ownOnly(where.dir), "other.md": [] }), {
    refused: '"other.md" is not a planted document of the spec roster.',
  });
});

// Catches: a gate that throws or counts on findings of the wrong shape.
test("the gate refuses findings that are not a list of quotes", () => {
  const where = ready({ "0": n(3, 0, 0, true) });
  const outputs = {
    ...ownOnly(where.dir),
    "ledger.md": [{ text: "no quote" }],
  };
  assert.deepEqual(run(where, outputs), {
    refused: "ledger.md: finding 1 has no quote.",
  });
  assert.deepEqual(run(where, { ...ownOnly(where.dir), "ledger.md": "text" }), {
    refused: "ledger.md: the findings are not a list.",
  });
  assert.deepEqual(
    gateLens({
      lens: "nobody",
      outputs: {},
      dir: where.dir,
      env: { HOME: where.home },
    }),
    {
      refused: '"nobody" is not a lens of the spec or business roster.',
    }
  );
});

// Catches: a pass with no numbers on record, or with numbers of another planted set.
test("the gate fails with no numbers on record, or with numbers of other planted documents", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const none = run({ dir, home }, ownOnly(dir));
  assert.equal(failureOf(none), "numbers");
  assert.ok("total" in none);
  assert.deepEqual(none.total, {
    own: 3,
    clean: 0,
    others: 0,
    trap: true,
    unplaced: 0,
  });
  writeNumbers(home, "architecture", "0123456789abcdef", {
    "0": n(3, 0, 0, true),
  });
  assert.equal(failureOf(run({ dir, home }, ownOnly(dir))), "numbers");
});

// Catches: a lens with lessons whose own version has no numbers, compared with the baseline instead.
test("the current version comes from the first line of lessons.md, and needs its own numbers", () => {
  const where = ready({ "0": n(2, 0, 0, true) });
  writeLessons(where.home, "architecture", "version: 2\n- a lesson\n");
  assert.equal(failureOf(run(where, ownOnly(where.dir))), "numbers");
  writeNumbers(where.home, "architecture", hashOf(where.dir, "spec"), {
    "0": n(2, 0, 0, true),
    "2": n(3, 0, 0, true),
  });
  assert.equal(failureOf(run(where, ownOnly(where.dir))), "pass");
});

// Two of the three faults of Architecture: prompts-4 is left out.
const twoOwn = (dir: string): Outputs =>
  outputsFrom(
    dir,
    "spec",
    (item, kind) =>
      kind === "fault" &&
      item.lens === "architecture" &&
      !("id" in item && item.id === "prompts-4")
  );

// Catches: own faults compared with only the baseline, or only the current version.
test("own faults must reach both the baseline and the current version", () => {
  const belowCurrent = ready({ "0": n(2, 0, 0, true) });
  writeLessons(belowCurrent.home, "architecture", "version: 1\n");
  writeNumbers(
    belowCurrent.home,
    "architecture",
    hashOf(belowCurrent.dir, "spec"),
    {
      "0": n(2, 0, 0, true),
      "1": n(3, 0, 0, true),
    }
  );
  assert.equal(failureOf(run(belowCurrent, twoOwn(belowCurrent.dir))), "own");
  const belowBaseline = ready({ "0": n(3, 0, 0, true) });
  writeLessons(belowBaseline.home, "architecture", "version: 1\n");
  writeNumbers(
    belowBaseline.home,
    "architecture",
    hashOf(belowBaseline.dir, "spec"),
    {
      "0": n(3, 0, 0, true),
      "1": n(2, 0, 0, true),
    }
  );
  assert.equal(failureOf(run(belowBaseline, twoOwn(belowBaseline.dir))), "own");
});

// The clean passages of Architecture, on two documents.
const CLEAN_QUOTES: readonly [string, string][] = [
  ["learning.md", "both save through `saveLearned`"],
  ["ledger.md", "The writer of every line is `writeSignal`"],
];

const withClean = (dir: string, count: number): Outputs => {
  const added = CLEAN_QUOTES.slice(0, count);
  return Object.fromEntries(
    Object.entries(ownOnly(dir)).map(([document, findings]) => [
      document,
      [
        ...findings,
        ...added
          .filter(([d]) => d === document)
          .map(([, quote]) => ({ quote })),
      ],
    ])
  );
};

// Catches: an off-by-one in the allowance of one more finding on clean passages.
test("findings on clean passages may rise by one over the current version, not by two", () => {
  const where = ready({ "0": n(3, 0, 0, true) });
  assert.equal(failureOf(run(where, withClean(where.dir, 1))), "pass");
  assert.equal(failureOf(run(where, withClean(where.dir, 2))), "clean");
});

// Catches: a lens that takes faults of other lenses and still passes.
test("finding more faults of other lenses than the current version fails", () => {
  const where = ready({ "0": n(3, 0, 0, true) });
  const outputs = ownOnly(where.dir);
  const poached = {
    ...outputs,
    "ledger.md": [
      ...(outputs["ledger.md"] ?? []),
      { quote: "Ledger files older than a year are removed." },
    ],
  };
  assert.equal(failureOf(run(where, poached)), "others");
});

// Catches: a gate that ignores the trap, or demands it of a lens that never found it.
test("the trap must be found by its own lens, and by a lens whose current version found it", () => {
  const where = ready({ "0": n(2, 0, 0, true) });
  const noTrap = outputsFrom(
    where.dir,
    "spec",
    (item, kind) =>
      kind === "fault" &&
      item.lens === "architecture" &&
      !("id" in item && item.id === "ledger-4")
  );
  assert.equal(failureOf(run(where, noTrap)), "trap");

  const other = ready({ "0": n(3, 0, 0, false) }, "simplicity");
  assert.equal(
    failureOf(run(other, ownOnly(other.dir, "simplicity"), "simplicity")),
    "pass"
  );
  const foundBefore = ready({ "0": n(3, 0, 1, true) }, "simplicity");
  assert.equal(
    failureOf(
      run(foundBefore, ownOnly(foundBefore.dir, "simplicity"), "simplicity")
    ),
    "trap"
  );
});

// Catches: a gate that counts on planted documents it could not read whole.
test("the gate refuses planted documents that can't be read", () => {
  const where = ready({ "0": n(3, 0, 0, true) });
  editList(where.dir, "spec", "ledger.md", (l) => ({ ...l, approved: "yes" }));
  const result = run(where, ownOnly(where.dir));
  assert.ok("refused" in result);
  assert.match(
    result.refused,
    /^The planted documents can't be read: spec\/ledger\.md: approved is not true or false\./u
  );
});

// Catches: a pass for a run whose findings quote lines the document does not hold: a misquote of a
// clean passage or of another lens's fault would escape its count (Codex, PR 82).
test("a finding whose quote is on no line of its document fails the gate", () => {
  const where = ready({ "0": n(3, 0, 0, true) });
  const outputs = ownOnly(where.dir);
  const misquoted = {
    ...outputs,
    "ledger.md": [
      ...(outputs["ledger.md"] ?? []),
      { quote: "The writer of each line is writeSignal" },
    ],
  };
  const result = run(where, misquoted);
  assert.ok("total" in result);
  assert.deepEqual(result.total, {
    own: 3,
    clean: 0,
    others: 0,
    trap: true,
    unplaced: 1,
  });
  assert.deepEqual(result.failure, {
    reason: "unplaced",
    text: "1 of its findings quote no line of their document word for word, so they can't be counted.",
  });
});
