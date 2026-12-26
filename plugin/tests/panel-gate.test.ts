// ad.ts panel gate (RSI design 5.7, steps 2 to 4): the lens gate from the command line. It reads a
// lens's findings on standard input, prints the counts and the pass or the reason it fails, and
// writes nothing. Every test has its own temporary home; approved lists exist only in a copy.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { plantedHash, readRoster } from "../bin/commands/planted.ts";
import { ad, tmp } from "./helpers.ts";
import type { Run } from "./helpers.ts";
import {
  SHIPPED,
  copyPlanted,
  editList,
  outputsFrom,
  writeNumbers,
} from "./lens-gate-run.ts";

const ownOnly = (dir: string) =>
  outputsFrom(
    dir,
    "spec",
    (item, kind) => kind === "fault" && item.lens === "architecture"
  );

const gate = (home: string, args: readonly string[], input: unknown): Run =>
  ad(["panel", "gate", ...args], {
    home,
    cwd: tmp("ad-cwd-"),
    input: typeof input === "string" ? input : JSON.stringify(input),
  });

// Every file under a folder, as paths from it.
const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
    .toSorted();

// Catches: the command counting, or exiting 0, while a list of the roster is not approved.
test("with one list of the roster not approved it refuses with exit 1, counts nothing and writes nothing", () => {
  const dir = copyPlanted(true);
  editList(dir, "spec", "ledger.md", (l) => ({ ...l, approved: false }));
  const home = tmp("ad-home-");
  const r = gate(home, ["architecture", "--planted", dir], ownOnly(dir));
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stdout, "");
  assert.match(
    r.stderr,
    /^spec\/ledger\.md: its fault list is not approved by a person, so no fault on it counts\.\nNothing was counted\.\n$/u
  );
  assert.deepEqual(filesUnder(home), []);
});

// Catches: the shipped lists still refused after Fontez approved them all.
test("on the shipped lists it counts, and with no numbers on record fails at the numbers", () => {
  const r = gate(tmp("ad-home-"), ["architecture"], ownOnly(SHIPPED));
  assert.equal(r.status, 1, r.stderr);
  assert.match(
    r.stdout,
    /^Total: own 3, clean 0, others 0, trap yes, unplaced 0$/mu
  );
  assert.match(
    r.stderr,
    /^Fail \(numbers\): no numbers of architecture are on record/u
  );
});

// Catches: counts that are not printed, a pass that exits 1, or a pass that writes to the home.
test("on approved lists with numbers on record it prints the counts and passes with exit 0", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const read = readRoster("spec", dir);
  assert.ok("lists" in read);
  writeNumbers(home, "architecture", plantedHash(read.lists), {
    "0": { own: 2, clean: 0, others: 0, trap: true },
  });
  const before = filesUnder(home);
  const r = gate(home, ["architecture", "--planted", dir], ownOnly(dir));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    r.stdout,
    [
      "Lens gate: architecture.",
      "learning.md: own 1, clean 0, others 0, trap no, unplaced 0",
      "ledger.md: own 1, clean 0, others 0, trap yes, unplaced 0",
      "prompts.md: own 1, clean 0, others 0, trap no, unplaced 0",
      "Total: own 3, clean 0, others 0, trap yes, unplaced 0",
      "Pass.",
      "",
    ].join("\n")
  );
  assert.deepEqual(filesUnder(home), before);
});

// Catches: a fail that exits 0, or hides its reason.
test("with no numbers on record it prints the counts and fails with exit 1 and the reason", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const r = gate(home, ["architecture", "--planted", dir], ownOnly(dir));
  assert.equal(r.status, 1);
  assert.match(
    r.stdout,
    /^Total: own 3, clean 0, others 0, trap yes, unplaced 0$/mu
  );
  assert.match(
    r.stderr,
    /^Fail \(numbers\): no numbers of architecture are on record/u
  );
  assert.deepEqual(filesUnder(home), []);
});

// Catches: findings that are not JSON read as no findings, which would count as zero.
test("findings that are not a JSON object are refused with exit 1", () => {
  for (const input of ["", "not json", "[]"]) {
    const r = gate(tmp("ad-home-"), ["architecture"], input);
    assert.equal(r.status, 1, JSON.stringify(input));
    assert.match(r.stderr, /not a JSON object/u);
  }
});

// Catches: a wrong call read as a run of the gate.
test("a wrong call exits 2 with the usage", () => {
  for (const args of [
    [],
    ["--planted"],
    ["architecture", "--planted"],
    ["architecture", "extra"],
  ]) {
    const r = gate(tmp("ad-home-"), args, {});
    assert.equal(r.status, 2, JSON.stringify(args));
    assert.match(r.stderr, /ad\.ts panel gate <lens> \[--planted <dir>\]/u);
  }
});

// Catches: the command missing from the help that skills and people read.
test("ad.ts help names panel gate", () => {
  assert.match(
    ad(["help"], { home: tmp("ad-home-") }).stdout,
    /^ {2}panel .*gate <lens> \[--planted <dir>\]/mu
  );
});

// Catches: a panel subcommand nobody knows read as one that ran.
test("an unknown panel subcommand exits 2 and names gate among the usages", () => {
  const r = ad(["panel", "nope"], {
    home: tmp("ad-home-"),
    cwd: tmp("ad-cwd-"),
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /ad\.ts panel gate <lens>/u);
});
