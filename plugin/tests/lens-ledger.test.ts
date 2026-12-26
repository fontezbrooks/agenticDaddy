// The evidence of a lens loop (RSI design 3.5 check 3, 5.7): each outcome of a panel finding is also
// one ledger line, lens-outcome, that names the lens, the run and the document by short hashes only,
// the finding's number and the outcome. A typed pick, a pick passed on and a revised document each
// write them; with no session no line is written, and the outcome is still kept.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { ad, dispatch, fixture, SESSION } from "./helpers.ts";
import { lensLines, place, record, twoFindings } from "./panel-run.ts";

const expansion = fixture("verb/user-prompt-expansion.json");
const HASH = /^[0-9a-f]{12}$/u;

interface Where {
  home: string;
  cwd: string;
  doc: string;
}

const ledgerLines = (home: string): Record<string, unknown>[] => {
  const dir = path.join(home, ".claude", "agenticdaddy", "outcomes");
  return existsSync(dir)
    ? readdirSync(dir).flatMap((name) =>
        readFileSync(path.join(dir, name), "utf-8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      )
    : [];
};

const outcomeLines = (home: string) =>
  ledgerLines(home).filter((line) => line.event === "lens-outcome");

const recorded = (): Where => {
  const where = place();
  const r = record(twoFindings(where.doc), where);
  assert.equal(r.status, 0, r.stderr);
  return where;
};

const runId = (where: Where): string =>
  String(lensLines(where.home, "requirements")[0]?.run);

// Catches: a typed pick whose outcomes reach the findings files and not the ledger.
test("a typed pick writes one lens-outcome line for each finding, with hashes only", () => {
  const where = recorded();
  assert.deepEqual(outcomeLines(where.home), []);
  const r = dispatch(
    "UserPromptExpansion",
    {
      ...expansion,
      session_id: SESSION,
      cwd: where.cwd,
      command_name: "ad:design",
      command_args: `${where.doc} with changes 1`,
      prompt: `/ad:design ${where.doc} with changes 1`,
    },
    where.home
  );
  assert.equal(r.status, 0, r.stderr);
  const lines = outcomeLines(where.home);
  assert.deepEqual(
    lines.map((l) => [l.lens, l.n, l.outcome, l.unit, l.stage]),
    [
      ["requirements", 1, "picked", "lens", 8],
      ["failure", 2, "not-picked", "lens", 8],
    ]
  );
  for (const line of lines) {
    assert.match(String(line.run), HASH);
    assert.match(String(line.document), HASH);
    assert.equal(line.session, SESSION);
  }
  // one run and one document: the same hashes on both lines
  assert.equal(new Set(lines.map((l) => l.run)).size, 1);
  assert.equal(new Set(lines.map((l) => l.document)).size, 1);
  const text = JSON.stringify(lines);
  assert.ok(!text.includes(runId(where)), "the run id is in the ledger");
  assert.ok(!text.includes("export"), "the document's name is in the ledger");
});

// Catches: a pick passed on by the design skill that writes no evidence.
test("a pick passed on writes passed-on and not-picked lines", () => {
  const where = recorded();
  const r = ad(["panel", "pick", where.doc, "2"], where);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(
    outcomeLines(where.home).map((l) => [l.lens, l.outcome]),
    [
      ["requirements", "not-picked"],
      ["failure", "passed-on"],
    ]
  );
});

// Catches: a revised document whose applied and left outcomes write no ledger line.
test("a revised document writes applied and left lines when it is looked at again", () => {
  const where = recorded();
  writeFileSync(
    where.doc,
    readFileSync(where.doc, "utf-8").replace("It must be fast.\n", "")
  );
  const r = ad(["panel", "earlier", where.doc], where);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(
    outcomeLines(where.home).map((l) => [l.lens, l.n, l.outcome]),
    [
      ["requirements", 1, "applied"],
      ["failure", 2, "left"],
    ]
  );
});

// Catches: a ledger line with no session, or an outcome lost because the ledger could not be written.
test("with no session the outcome is kept and no ledger line is written", () => {
  const where = recorded();
  const r = ad(["panel", "pick", where.doc, "none"], {
    ...where,
    extra: { CLAUDE_CODE_SESSION_ID: "" },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(outcomeLines(where.home), []);
  assert.deepEqual(
    lensLines(where.home, "failure")
      .filter((l) => l.kind === "outcome")
      .map((l) => l.outcome),
    ["not-picked"]
  );
});
