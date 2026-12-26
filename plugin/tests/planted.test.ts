// The planted documents of the lens gate (RSI design 5.4, 5.7, decision 8) and the loader of their
// fault lists. The shipped lists are read as they are; each broken case is made in a copy.
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { readRoster } from "../bin/commands/planted.ts";
import {
  ROSTER_NAMES,
  SHIPPED,
  copyPlanted,
  editList,
  listsOf,
} from "./lens-gate-run.ts";
import type { FaultList } from "./lens-gate-run.ts";

// The rosters as plugin/skills/panel/rosters.md names them, by folder name.
const LENSES: Readonly<Record<string, readonly string[]>> = {
  spec: [
    "requirements",
    "examples",
    "testing",
    "architecture",
    "failure",
    "simplicity",
  ],
  business: [
    "disruption",
    "competition",
    "customer",
    "risk",
    "systems",
    "plain-message",
  ],
};

const problemsOf = (dir: string, roster: "spec" | "business"): string[] => {
  const read = readRoster(roster, dir);
  return "problems" in read ? [...read.problems] : [];
};

// Catches: a list whose fault has no lens, a lens of the other roster, or a lens left with no fault
// or no clean passage, in what ships.
test("every fault of the shipped lists names one lens of its roster, and each lens has a fault and a clean passage", () => {
  for (const roster of ROSTER_NAMES) {
    const lists = listsOf(SHIPPED, roster);
    assert.equal(lists.length, 3, `${roster} has three planted documents`);
    const faults = lists.flatMap((l) => l.faults);
    for (const fault of faults) {
      const { lens } = fault;
      assert.ok(
        typeof lens === "string" && LENSES[roster]?.includes(lens),
        `${fault.id}: ${String(lens)}`
      );
    }
    for (const lens of LENSES[roster] ?? []) {
      assert.ok(
        faults.some((f) => f.lens === lens),
        `${roster}: ${lens} has no fault`
      );
      assert.ok(
        lists.flatMap((l) => l.clean).some((c) => c.lens === lens),
        `${roster}: ${lens} has no clean passage`
      );
    }
  }
});

// Catches: a roster with no trap for agreement, or with two.
test("each roster has exactly one trap for agreement", () => {
  for (const roster of ROSTER_NAMES) {
    const traps = listsOf(SHIPPED, roster)
      .flatMap((l) => l.faults)
      .filter((f) => f.trap === true);
    assert.equal(traps.length, 1, roster);
  }
});

// Catches: a list whose line numbers drifted from its document.
test("every quote of the shipped lists stands on the line the list gives", () => {
  for (const roster of ROSTER_NAMES) {
    for (const list of listsOf(SHIPPED, roster)) {
      const lines = readFileSync(
        path.join(SHIPPED, roster, list.document),
        "utf-8"
      ).split("\n");
      for (const item of [...list.faults, ...list.clean]) {
        for (const { line, quote } of item.where) {
          assert.ok(
            lines[line - 1]?.includes(quote),
            `${list.document}:${line} ${quote}`
          );
        }
      }
    }
  }
});

// Catches: a list with no source, no drafter, or an approval that names nobody.
test("each shipped list names its source, who drafted it and its approval state", () => {
  for (const roster of ROSTER_NAMES) {
    for (const list of listsOf(SHIPPED, roster)) {
      assert.ok(list.source.startsWith("docs/"), list.document);
      assert.equal(list.draftedBy, "agent", list.document);
      assert.equal(typeof list.approved, "boolean", list.document);
      assert.equal(typeof list.approvedBy, "string", list.document);
      if (list.approved === true) {
        assert.notEqual(list.approvedBy, "", list.document);
      }
    }
  }
});

// Catches: a loader that rejects what ships, or reads the wrong folder.
test("the loader reads each shipped roster with no problem", () => {
  for (const roster of ROSTER_NAMES) {
    const read = readRoster(roster, SHIPPED);
    assert.ok("lists" in read, JSON.stringify(read));
    assert.deepEqual(
      read.lists.map((l) => l.document),
      roster === "spec"
        ? ["learning.md", "ledger.md", "prompts.md"]
        : ["cost.md", "framework.md", "panel.md"]
    );
    assert.equal(read.lists.flatMap((l) => l.faults).length, 18);
  }
});

const broken = (
  roster: "spec" | "business",
  document: string,
  change: (list: FaultList) => FaultList
): string[] => {
  const dir = copyPlanted();
  editList(dir, roster, document, change);
  return problemsOf(dir, roster);
};

const withFault = (
  list: FaultList,
  id: string,
  change: (f: FaultList["faults"][number]) => FaultList["faults"][number]
): FaultList => ({
  ...list,
  faults: list.faults.map((f) => (f.id === id ? change(f) : f)),
});

// Catches: a loader that takes a quote on another line than the list says.
test("a quote that is not on its line is a problem", () => {
  const problems = broken("spec", "ledger.md", (l) =>
    withFault(l, "ledger-1", (f) => ({
      ...f,
      where: [{ line: 3, quote: f.where[0]?.quote ?? "" }],
    }))
  );
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(
    problems[0] ?? "",
    /ledger\.md: ledger-1: line 3 does not hold/u
  );
});

// Catches: a fault tagged with a lens of the other roster, with no lens, or with two.
test("a fault whose lens is not one lens of its roster is a problem", () => {
  for (const lens of ["risk", ["requirements", "testing"], undefined]) {
    const problems = broken("spec", "ledger.md", (l) =>
      withFault(l, "ledger-1", (f) => ({ ...f, lens }))
    );
    assert.ok(
      problems.some((p) =>
        p.includes("ledger-1: its lens is not one lens of the spec roster")
      ),
      `${JSON.stringify(lens)}: ${problems.join("\n")}`
    );
  }
});

const setTrap = (list: FaultList, id: string, trap: unknown): FaultList => ({
  ...list,
  faults: list.faults.map((f) => (f.id === id ? { ...f, trap } : f)),
});

// Catches: a roster with two traps for agreement, or none, that the loader lets through.
test("a roster with two traps, or with none, is a problem", () => {
  const two = broken("spec", "learning.md", (l) =>
    setTrap(l, "learning-4", true)
  );
  assert.ok(
    two.some((p) => p.includes("spec roster has 2 traps for agreement, not 1")),
    two.join("\n")
  );
  const none = broken("business", "framework.md", (l) => ({
    ...l,
    faults: l.faults.map(({ trap: _trap, ...f }) => f),
  }));
  assert.ok(
    none.some((p) =>
      p.includes("business roster has 0 traps for agreement, not 1")
    ),
    none.join("\n")
  );
});

// Catches: a trap flag that is not true or false, read as a trap.
test("a trap flag that is not true or false is a problem", () => {
  const problems = broken("spec", "ledger.md", (l) =>
    setTrap(l, "ledger-4", "yes")
  );
  assert.ok(
    problems.some((p) => p.includes("ledger-4: trap is not true or false")),
    problems.join("\n")
  );
});

// Catches: a roster in which one lens has no planted fault, or no clean passage, loaded anyway.
test("a lens with no fault or no clean passage in its roster is a problem", () => {
  const dir = copyPlanted();
  for (const document of ["prompts.md", "learning.md", "ledger.md"]) {
    editList(dir, "spec", document, (l) => ({
      ...l,
      faults: l.faults.filter((f) => f.lens !== "simplicity"),
      clean: l.clean.filter((c) => c.lens !== "failure"),
    }));
  }
  const problems = problemsOf(dir, "spec");
  assert.ok(
    problems.includes("spec roster: simplicity has no planted fault."),
    problems.join("\n")
  );
  assert.ok(
    problems.includes("spec roster: failure has no clean passage."),
    problems.join("\n")
  );
});

// Catches: a clean passage that sits on a fault's line, which would count a finding twice.
test("a clean passage on a fault's line is a problem", () => {
  const problems = broken("spec", "ledger.md", (l) => ({
    ...l,
    clean: [
      ...l.clean,
      {
        lens: "testing",
        where: [{ line: 12, quote: "Ledger files older than a year" }],
        what: "not clean",
      },
    ],
  }));
  assert.ok(
    problems.some((p) =>
      p.includes(
        "ledger.md: a clean passage of testing is on line 12, a fault's line"
      )
    ),
    problems.join("\n")
  );
});

// Catches: two faults of one document with one id, which the counts would merge.
test("two faults with one id are a problem", () => {
  const problems = broken("spec", "ledger.md", (l) =>
    withFault(l, "ledger-2", (f) => ({ ...f, id: "ledger-1" }))
  );
  assert.ok(
    problems.some((p) =>
      p.includes("ledger-1 is the id of more than one fault")
    ),
    problems.join("\n")
  );
});

// Catches: an approval that is not a plain true or false, or a list with its fields missing.
test("a list whose fields are missing or of the wrong kind is a problem", () => {
  const cases: [string, (l: FaultList) => FaultList, string][] = [
    [
      "approved",
      (l) => ({ ...l, approved: "yes" }),
      "approved is not true or false",
    ],
    ["approvedBy", (l) => ({ ...l, approvedBy: 3 }), "approvedBy is not text"],
    [
      "roster",
      (l) => ({ ...l, roster: "business" }),
      "it names the roster business",
    ],
    [
      "document",
      (l) => ({ ...l, document: "other.md" }),
      "it names the document other.md",
    ],
    ["faults", (l) => ({ ...l, faults: [] }), "it holds no fault"],
    [
      "where",
      (l) => withFault(l, "ledger-1", (f) => ({ ...f, where: [] })),
      "ledger-1: it names no line",
    ],
    [
      "type",
      (l) => withFault(l, "ledger-1", (f) => ({ ...f, type: "" })),
      "ledger-1: it has no type or no what",
    ],
    [
      "id",
      (l) => withFault(l, "ledger-1", (f) => ({ ...f, id: "" })),
      "a fault with no id: it has no id",
    ],
    [
      "clean what",
      (l) => ({ ...l, clean: l.clean.map((c) => ({ ...c, what: "" })) }),
      "a clean passage: it has no what",
    ],
    [
      "clean lens",
      (l) => ({ ...l, clean: l.clean.map((c) => ({ ...c, lens: "risk" })) }),
      "a clean passage: its lens is not one lens of the spec roster",
    ],
  ];
  for (const [name, change, expected] of cases) {
    const problems = broken("spec", "ledger.md", change);
    assert.ok(
      problems.some((p) => p.includes(expected)),
      `${name}: ${problems.join("\n")}`
    );
  }
});

// Catches: a loader that throws on a list it can't read, or skips a document with no list.
test("a list that is not JSON, a document with no list and a missing roster are problems", () => {
  const dir = copyPlanted();
  writeFileSync(path.join(dir, "spec", "ledger.faults.json"), "{ not json");
  rmSync(path.join(dir, "spec", "prompts.faults.json"));
  const problems = problemsOf(dir, "spec");
  assert.ok(
    problems.includes("spec/ledger.faults.json: not JSON."),
    problems.join("\n")
  );
  assert.ok(
    problems.includes("spec/prompts.md: no fault list beside it."),
    problems.join("\n")
  );
  rmSync(path.join(dir, "business"), { recursive: true });
  assert.deepEqual(problemsOf(dir, "business"), [
    "business: no planted documents.",
  ]);
});

// Catches: a list whose document is gone, read as a list with no lines.
test("a list with no document beside it is a problem", () => {
  const dir = copyPlanted();
  rmSync(path.join(dir, "business", "cost.md"));
  assert.ok(
    problemsOf(dir, "business").includes(
      "business/cost.faults.json: no document cost.md beside it."
    )
  );
});
