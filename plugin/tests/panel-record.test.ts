// ad.ts panel record (RSI design 5.2, steps 1 to 4): the quote check, the run file, one findings
// line in the file of the finding's own lens, and the table printed again. Every test has its own
// temporary home, and the store is read back from there.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { must, write } from "./helpers.ts";
import {
  DOC_TEXT,
  lensLines,
  lensesWithFindings,
  panelDir,
  place,
  readRun,
  record,
  row,
  runFiles,
  twoFindings,
} from "./panel-run.ts";

const today = (): string => new Date().toISOString().slice(0, 10);
const sha = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

// Catches: a record that writes nothing, a run file without its path, hash, lenses or rows, or the
// wrong line number for a quote.
test("a good run writes one run file with the document, its hash, the lenses and each row's line", () => {
  const where = place();
  const r = record(twoFindings(where.doc), where);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(runFiles(where.home), [`${today()}-export-1.json`]);
  const run = readRun(where.home, `${today()}-export-1.json`);
  assert.equal(run.id, `${today()}-export-1`);
  assert.equal(run.document, where.doc);
  assert.equal(run.hash, sha(DOC_TEXT).slice(0, 16));
  assert.equal(run.mode, "critique");
  assert.deepEqual(run.lenses, [
    { lens: "requirements", version: "charter" },
    { lens: "failure", version: "charter" },
  ]);
  const { rows } = run;
  assert.deepEqual(
    rows.map((x) => [x.n, x.lens, x.severity, x.quote, x.line]),
    [
      [1, "requirements", "serious", "It must be fast.", 3],
      [2, "failure", "minor", "Failures are retried.", 4],
    ]
  );
  assert.equal(rows[0]?.lineHash, sha("It must be fast.").slice(0, 16));
  assert.deepEqual(run.changes, [
    { n: 1, text: "Say how fast", findings: [1] },
    { n: 2, text: "Name the retry limit", findings: [2] },
  ]);
});

// Catches: a finding written to every lens file, or to the file of the run's first lens.
test("each finding goes to the findings file of its own lens and to no other", () => {
  const where = place();
  const run = {
    ...twoFindings(where.doc),
    lenses: ["Requirements", "Failure", "Simplicity"],
    rows: [
      row("Failure", "Failures are retried."),
      row("Requirements", "It must be fast.", "serious"),
      row("Failure", "The export runs nightly at 02:00."),
    ],
    changes: [{ text: "One change", findings: [1, 2, 3] }],
  };
  assert.equal(record(run, where).status, 0);
  assert.deepEqual(lensesWithFindings(where.home), ["failure", "requirements"]);
  const failure = lensLines(where.home, "failure");
  assert.deepEqual(
    failure.map((x) => [x.kind, x.n, x.quote, x.line, x.changes]),
    [
      ["finding", 1, "Failures are retried.", 4, [1]],
      ["finding", 3, "The export runs nightly at 02:00.", 2, [1]],
    ]
  );
  const requirements = lensLines(where.home, "requirements");
  assert.deepEqual(
    requirements.map((x) => [x.n, x.quote, x.run, x.document]),
    [[2, "It must be fast.", `${today()}-export-1`, where.doc]]
  );
  assert.equal(lensLines(where.home, "simplicity").length, 0);
});

// Catches: the table not printed again, or printed with a quote's pipe breaking its columns.
test("it prints the table and the change list again, as they will be judged", () => {
  const where = place();
  const run = {
    ...twoFindings(where.doc),
    rows: [
      row("Requirements", "It must be fast.", "serious"),
      row("Failure", "Each file is | split by a pipe."),
    ],
    changes: [{ text: "Say how fast", findings: [1, 2] }],
  };
  const r = record(run, where);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split("\n");
  assert.ok(
    lines.includes("| # | Severity | Lens | Quote | Why it matters | Fix |"),
    r.stdout
  );
  assert.ok(
    lines.includes(
      "| 1 | serious | Requirements | It must be fast. | why It must be fast. | fix It must be fast. |"
    ),
    r.stdout
  );
  assert.ok(
    lines.some((line) =>
      line.startsWith(
        "| 2 | minor | Failure | Each file is \\| split by a pipe. |"
      )
    ),
    r.stdout
  );
  assert.ok(lines.includes("Changes:"), r.stdout);
  assert.ok(lines.includes("1. Say how fast (findings 1 and 2)"), r.stdout);
  assert.ok(r.stdout.includes(`${today()}-export-1`), r.stdout);
});

// Catches: a check that looks for the words anywhere, ignores case or spaces, or lets a quote
// span two lines; and a record that writes the good rows when one quote fails.
for (const [what, quote] of [
  ["not in the document", "It must be slow."],
  ["over two lines", "It must be fast.\nFailures are retried."],
  ["with its spaces changed", "It must  be fast."],
  ["in another case", "it must be fast."],
  ["empty", "   "],
] as const) {
  test(`a quote ${what} is refused and nothing is written`, () => {
    const where = place();
    const run = {
      ...twoFindings(where.doc),
      rows: [row("Requirements", "It must be fast."), row("Failure", quote)],
    };
    const r = record(run, where);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /row 2/u);
    assert.match(r.stderr, /Nothing was recorded/u);
    assert.deepEqual(runFiles(where.home), []);
    assert.deepEqual(lensesWithFindings(where.home), []);
  });
}

// Catches: a second run on the same document that overwrites the first.
test("a second run on the same document that day gets the next number", () => {
  const where = place();
  assert.equal(record(twoFindings(where.doc), where).status, 0);
  assert.equal(record(twoFindings(where.doc), where).status, 0);
  assert.deepEqual(runFiles(where.home), [
    `${today()}-export-1.json`,
    `${today()}-export-2.json`,
  ]);
  assert.equal(lensLines(where.home, "failure").length, 2);
});

// Catches: a relative path read against another folder than the one the panel ran in.
test("a document named relative to the working folder is found and kept as its full path", () => {
  const where = place();
  const r = record(
    twoFindings(path.join("docs", "design", "export.md")),
    where
  );
  assert.equal(r.status, 0, r.stderr);
  const [name] = runFiles(where.home);
  assert.equal(readRun(where.home, must(name, "a run")).document, where.doc);
});

// Catches: a name from the input that becomes part of a path unchecked, and runs that break the
// skill's own limits.
for (const [what, change, reason] of [
  [
    "a lens outside the rosters",
    { lenses: ["Requirements", "../../x"] },
    /lens/u,
  ],
  [
    "a row of a lens the run did not use",
    { lenses: ["Requirements"] },
    /row 2/u,
  ],
  [
    "more than ten rows",
    {
      rows: Array.from({ length: 11 }, () =>
        row("Failure", "Failures are retried.")
      ),
    },
    /ten/u,
  ],
  [
    "a change that names a row that is not there",
    { changes: [{ text: "x", findings: [3] }] },
    /change 1/u,
  ],
  ["a mode the panel does not have", { mode: "debate" }, /mode/u],
  [
    "a severity the panel does not have",
    { rows: [row("Failure", "Failures are retried.", "high")] },
    /row 1/u,
  ],
  ["a document that is not there", { document: "docs/none.md" }, /document/u],
] as const) {
  test(`${what} is refused and nothing is written`, () => {
    const where = place();
    const r = record({ ...twoFindings(where.doc), ...change }, where);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, reason);
    assert.deepEqual(runFiles(where.home), []);
    assert.deepEqual(lensesWithFindings(where.home), []);
    assert.equal(existsSync(path.join(where.home, "x")), false);
  });
}

// Catches: input that is not JSON read as an empty run and recorded.
test("input that is not a run is refused", () => {
  const where = place();
  for (const input of ["", "not json", "[]", '{"document": 5}']) {
    const r = record(input, where);
    assert.equal(r.status, 1, input);
    assert.deepEqual(runFiles(where.home), [], input);
  }
});

// Catches: questions of a socratic run counted as findings of a lens.
test("a socratic run is kept as a run file, and its questions are no findings", () => {
  const where = place();
  const run = {
    document: where.doc,
    mode: "socratic",
    lenses: ["Testing"],
    rows: [
      { lens: "Testing", quote: "It must be fast.", question: "How fast?" },
    ],
  };
  const r = record(run, where);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(runFiles(where.home).length, 1);
  assert.deepEqual(lensesWithFindings(where.home), []);
  assert.ok(
    r.stdout.includes("| 1 | Testing | It must be fast. | How fast? |"),
    r.stdout
  );
});

// Catches: a secret in a quoted line kept as it is in the store.
test("a secret in a quote is masked in the run file and the findings file", () => {
  const secret = "ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
  const where = place(`# Notes\nPush with ${secret} each night.\n`);
  const run = {
    document: where.doc,
    mode: "critique",
    lenses: ["Failure"],
    rows: [row("Failure", `Push with ${secret} each night.`)],
    changes: [],
  };
  const r = record(run, where);
  assert.equal(r.status, 0, r.stderr);
  const stored = JSON.stringify([
    readRun(where.home, must(runFiles(where.home)[0], "a run")),
    lensLines(where.home, "failure"),
  ]);
  assert.equal(stored.includes(secret), false);
  assert.equal(r.stdout.includes(secret), false);
});

// Catches: a lens whose lessons were changed recorded with the version of the bare charter.
test("a lens with a lessons file is recorded with a version taken from it", () => {
  const where = place();
  write(
    path.join(panelDir(where.home), "failure", "lessons.md"),
    "# lessons\n- one\n"
  );
  assert.equal(record(twoFindings(where.doc), where).status, 0);
  const run = readRun(where.home, must(runFiles(where.home)[0], "a run"));
  assert.deepEqual(run.lenses, [
    { lens: "requirements", version: "charter" },
    { lens: "failure", version: sha("# lessons\n- one\n").slice(0, 12) },
  ]);
});

// Catches: a lens named twice, in two spellings, writing each of its findings twice (PR 80 review).
test("a lens named twice in a run is refused and nothing is written", () => {
  const where = place();
  const run = {
    ...twoFindings(where.doc),
    lenses: ["Requirements", "Failure", "failure"],
  };
  const r = record(run, where);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /twice/u);
  assert.deepEqual(runFiles(where.home), []);
  assert.deepEqual(lensesWithFindings(where.home), []);
});

// Catches: a secret in a refused quote printed in the reason (PR 80 review, SECURITY.md: secrets stay
// out of error messages).
test("a refused quote that holds a secret is masked in the reason", () => {
  const secret = "ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
  const where = place();
  const run = {
    ...twoFindings(where.doc),
    rows: [
      row("Requirements", `push ${secret}`),
      row("Failure", "Failures are retried."),
    ],
  };
  const r = record(run, where);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /row 1/u);
  assert.equal(
    `${r.stdout}${r.stderr}`.includes("ghp_AbCdEf"),
    false,
    r.stderr
  );
});
