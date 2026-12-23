// What became of each finding (RSI design 5.2, decision 5): picked when typed after /ad:design,
// passed on when the design skill hands the numbers on (picked only once applied), applied, left,
// open, unknown after 30 days, and `with changes none` as a pick of nothing.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { findingsOn, judgeDocument } from "../hooks/lib/panel-outcome.ts";
import {
  ad,
  body,
  dispatch,
  fixture,
  must,
  SESSION,
  task,
  write,
} from "./helpers.ts";
import {
  DOC_TEXT,
  lensLines,
  panelDir,
  place,
  record,
  twoFindings,
} from "./panel-run.ts";

const expansion = fixture("verb/user-prompt-expansion.json");
const DAY_MS = 86_400_000;

interface Where {
  home: string;
  cwd: string;
  doc: string;
}

// A recorded run of two findings: 1 Requirements (change 1), 2 Failure (change 2).
const recorded = (): Where => {
  const where = place();
  const r = record(twoFindings(where.doc), where);
  assert.equal(r.status, 0, r.stderr);
  return where;
};

const typeDesign = (where: Where, args: string) => {
  const r = dispatch(
    "UserPromptExpansion",
    {
      ...expansion,
      session_id: SESSION,
      cwd: where.cwd,
      command_name: "ad:design",
      command_args: args,
      prompt: `/ad:design ${args}`,
    },
    where.home
  );
  assert.deepEqual([r.status, r.stdout], [0, ""], r.stderr);
};

const summary = (where: Where, now = Date.now()) =>
  findingsOn(where.doc, { HOME: where.home }, now).map((s) => ({
    lens: s.lens,
    n: s.finding.n,
    pick: s.pick,
    line: s.line,
    isPicked: s.isPicked,
  }));

const edit = (where: Where, text: string): void => {
  writeFileSync(where.doc, text);
};

const outcomes = (where: Where, lens: string) =>
  lensLines(where.home, lens)
    .filter((l) => l.kind === "outcome")
    .map((l) => [l.n, l.outcome]);

// Catches: a typed pick that is not read, credits the wrong finding, or leaves the others as if
// nobody came back.
test("a typed pick marks the findings of the named change picked and the rest not picked", () => {
  const where = recorded();
  typeDesign(where, "docs/design/export.md with changes 1");
  assert.deepEqual(summary(where), [
    {
      lens: "requirements",
      n: 1,
      pick: "picked",
      line: "open",
      isPicked: true,
    },
    {
      lens: "failure",
      n: 2,
      pick: "not-picked",
      line: "open",
      isPicked: false,
    },
  ]);
  assert.deepEqual(outcomes(where, "requirements"), [[1, "picked"]]);
  assert.deepEqual(outcomes(where, "failure"), [[2, "not-picked"]]);
});

// Catches: a parser that reads only the first number, or only one way of listing them.
for (const words of [
  "with changes 1 and 2",
  "with changes 1, 2",
  "with changes 2,1",
]) {
  test(`"${words}" picks both changes`, () => {
    const where = recorded();
    typeDesign(where, `docs/design/export.md ${words}`);
    assert.deepEqual(
      summary(where).map((s) => s.pick),
      ["picked", "picked"]
    );
  });
}

// Catches: `with changes none` read as no pick, so that every finding looks never came back.
test("with changes none is a pick of nothing, and differs from no pick at all", () => {
  const where = recorded();
  assert.deepEqual(
    summary(where).map((s) => s.pick),
    ["none", "none"]
  );
  typeDesign(where, "docs/design/export.md with changes none");
  assert.deepEqual(
    summary(where).map((s) => [s.pick, s.isPicked]),
    [
      ["not-picked", false],
      ["not-picked", false],
    ]
  );
});

// Catches: a design request without a pick, or on a document with no run, writing outcomes.
test("a design request with no pick, or for a document with no run, records nothing", () => {
  const where = recorded();
  typeDesign(where, "docs/design/export.md make it shorter");
  typeDesign(where, "docs/other.md with changes 1");
  typeDesign(where, "with changes 1");
  assert.deepEqual(outcomes(where, "requirements"), []);
  assert.deepEqual(outcomes(where, "failure"), []);
});

// Catches: a pick credited to an older run of the same document.
test("a pick goes to the newest run on that document", () => {
  const where = recorded();
  const second = {
    ...twoFindings(where.doc),
    changes: [{ text: "Both", findings: [1, 2] }],
  };
  assert.equal(record(second, where).status, 0);
  typeDesign(where, "docs/design/export.md with changes 1");
  const runs = lensLines(where.home, "failure")
    .filter((l) => l.kind === "outcome")
    .map((l) => [String(l.run).slice(-2), l.outcome]);
  assert.deepEqual(runs, [["-2", "picked"]]);
});

// Catches: the model writing a typed pick through the command, and a passed-on pick counted before
// its line is gone.
test("a pick passed on by the command is passed-on, and counts as picked only once applied", () => {
  const where = recorded();
  const r = ad(["panel", "pick", "docs/design/export.md", "2"], where);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(outcomes(where, "failure"), [[2, "passed-on"]]);
  assert.deepEqual(outcomes(where, "requirements"), [[1, "not-picked"]]);
  assert.deepEqual(summary(where)[1], {
    lens: "failure",
    n: 2,
    pick: "passed-on",
    line: "open",
    isPicked: false,
  });
  edit(
    where,
    DOC_TEXT.replace("Failures are retried.\n", "Failures retry three times.\n")
  );
  judgeDocument(where.doc, { HOME: where.home });
  assert.deepEqual(summary(where)[1], {
    lens: "failure",
    n: 2,
    pick: "passed-on",
    line: "applied",
    isPicked: true,
  });
});

// Catches: a typed pick that a later passed-on one turns into less.
test("a typed pick stays picked when the same finding is also passed on", () => {
  const where = recorded();
  typeDesign(where, "docs/design/export.md with changes 2");
  assert.equal(
    ad(["panel", "pick", "docs/design/export.md", "2"], where).status,
    0
  );
  assert.equal(summary(where)[1]?.pick, "picked");
});

// Catches: a pass-on that names nothing of the run written as a pick.
test("the pick command refuses a document with no run and numbers the run has no change for", () => {
  const where = recorded();
  write(path.join(where.cwd, "docs", "other.md"), "# Other\n");
  for (const args of [
    ["docs/other.md", "1"],
    ["docs/missing.md", "1"],
    ["docs/design/export.md", "7"],
    ["docs/design/export.md", "one"],
    ["docs/design/export.md"],
  ]) {
    const r = ad(["panel", "pick", ...args], where);
    assert.notEqual(r.status, 0, args.join(" "));
  }
  assert.deepEqual(outcomes(where, "failure"), []);
  const none = ad(["panel", "pick", "docs/design/export.md", "none"], where);
  assert.equal(none.status, 0, none.stderr);
  assert.deepEqual(outcomes(where, "failure"), [[2, "not-picked"]]);
});

// Catches: an untouched document read as revised, a kept line read as applied, and a line written
// again each time the document is looked at.
test("a revised document makes a finding left or applied, each written once", () => {
  const where = recorded();
  judgeDocument(where.doc, { HOME: where.home });
  assert.deepEqual(
    summary(where).map((s) => s.line),
    ["open", "open"]
  );
  assert.deepEqual(outcomes(where, "failure"), []);
  edit(
    where,
    DOC_TEXT.replace("It must be fast.\n", "It answers in 200 ms.\n")
  );
  judgeDocument(where.doc, { HOME: where.home });
  judgeDocument(where.doc, { HOME: where.home });
  assert.deepEqual(
    summary(where).map((s) => s.line),
    ["applied", "left"]
  );
  assert.deepEqual(outcomes(where, "requirements"), [[1, "applied"]]);
  assert.deepEqual(outcomes(where, "failure"), [[2, "left"]]);
  edit(where, "# Export design\nIt answers in 200 ms.\n");
  judgeDocument(where.doc, { HOME: where.home });
  assert.deepEqual(outcomes(where, "failure"), [
    [2, "left"],
    [2, "applied"],
  ]);
});

// Catches: an open finding that never turns unknown, or one that does too early.
test("an open finding counts as unknown after 30 days", () => {
  const where = recorded();
  const now = Date.now();
  assert.deepEqual(
    summary(where, now + 29 * DAY_MS).map((s) => s.line),
    ["open", "open"]
  );
  assert.deepEqual(
    summary(where, now + 31 * DAY_MS).map((s) => s.line),
    ["unknown", "unknown"]
  );
});

// Catches: the document looked at again only when the panel runs, and not when it is next named
// for a plan or reviewed again (design 5.2, Applied).
test("a new run on the document and a plan that names it both judge the earlier findings", () => {
  const where = recorded();
  edit(
    where,
    DOC_TEXT.replace("It must be fast.\n", "It answers in 200 ms.\n")
  );
  const plan = ad(
    ["plan", "new", "--size", "small", "--design", "docs/design/export.md"],
    {
      ...where,
      input: body([task(1)]),
    }
  );
  assert.equal(plan.status, 0, plan.stderr);
  assert.deepEqual(outcomes(where, "requirements"), [[1, "applied"]]);
  edit(
    where,
    "# Export design\nIt answers in 200 ms.\nFailures are retried.\nX\n"
  );
  const again = {
    document: where.doc,
    lenses: ["Testing"],
    rows: [],
    changes: [],
  };
  assert.equal(record(again, where).status, 0);
  assert.deepEqual(outcomes(where, "failure"), [[2, "left"]]);
});

// Catches: a hook that fails or prints when the store is broken (AGENTS.md: a hook never breaks a session).
test("a typed pick with a broken store still exits 0 and prints nothing", () => {
  const where = recorded();
  write(path.join(panelDir(where.home), "runs", "broken.json"), "{not json");
  write(path.join(panelDir(where.home), "failure", "findings.jsonl"), "{bad\n");
  typeDesign(where, "docs/design/export.md with changes 1");
  assert.equal(must(summary(where)[0], "a finding").pick, "picked");
});

// Catches: a document put back to the text a finding was recorded on keeping its old applied, so a
// passed-on pick stays credited though its line is there again (PR 80 review).
test("a document restored to its recorded text is looked at again", () => {
  const where = recorded();
  assert.equal(
    ad(["panel", "pick", "docs/design/export.md", "2"], where).status,
    0
  );
  edit(where, DOC_TEXT.replace("Failures are retried.\n", ""));
  judgeDocument(where.doc, { HOME: where.home });
  assert.equal(summary(where)[1]?.isPicked, true);
  edit(where, DOC_TEXT);
  judgeDocument(where.doc, { HOME: where.home });
  assert.deepEqual(summary(where)[1], {
    lens: "failure",
    n: 2,
    pick: "passed-on",
    line: "left",
    isPicked: false,
  });
  assert.deepEqual(outcomes(where, "requirements"), [
    [1, "not-picked"],
    [1, "left"],
  ]);
});

// Catches: a typed path in quotes, with a space in it, losing the pick (PR 80 review).
test("a typed pick names a quoted path with a space in it", () => {
  const where = place();
  const doc = write(path.join(where.cwd, "docs", "export design.md"), DOC_TEXT);
  const spaced = { ...where, doc };
  assert.equal(record(twoFindings(doc), spaced).status, 0);
  typeDesign(spaced, '"docs/export design.md" with changes 1');
  assert.deepEqual(
    summary(spaced).map((s) => s.pick),
    ["picked", "not-picked"]
  );
});
