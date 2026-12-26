// ad.ts panel baseline (RSI design 5.7, step 4): a lens runs alone on each planted document of its
// roster, once, and its numbers are kept as version 0, tied to the planted set. The model is a
// stand-in that answers each document with findings the test chose; every test has its own home.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { gateLens } from "../bin/commands/lens-gate.ts";
import { charterIn } from "../bin/commands/lens-run.ts";
import { ROSTERS, plantedHash, readRoster } from "../bin/commands/planted.ts";
import { ad, must, tmp, write } from "./helpers.ts";
import {
  after,
  baseline,
  numbersFile,
  readNumbers,
  repliesFor,
  reply,
  spentOf,
  titleOf,
} from "./lens-baseline-run.ts";
import {
  copyPlanted,
  editList,
  outputsFrom,
  writeNumbers,
} from "./lens-gate-run.ts";
import type { Outputs } from "./lens-gate-run.ts";

const hashOf = (dir: string, roster: "spec" | "business"): string => {
  const read = readRoster(roster, dir);
  assert.ok("lists" in read, roster);
  return plantedHash(read.lists);
};

// What Architecture "found": its own faults, its clean passages, the faults of Failure, and one quote
// that stands on no line.
const mixed = (dir: string): Outputs => {
  const outputs = outputsFrom(
    dir,
    "spec",
    (item) => item.lens === "architecture" || item.lens === "failure"
  );
  return {
    ...outputs,
    "learning.md": [
      ...must(outputs["learning.md"], "learning.md"),
      { quote: "a sentence that is in no planted document" },
    ],
  };
};

const ownOnly = (dir: string): Outputs =>
  outputsFrom(
    dir,
    "spec",
    (item, kind) => kind === "fault" && item.lens === "architecture"
  );

// Catches: numbers counted otherwise than the gate counts them, or not tied to the planted set.
test("it writes version 0 of the lens, counted as the gate counts, tied to the planted hash", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const outputs = mixed(dir);
  const r = baseline(home, ["architecture", "--planted", dir], {
    byInput: repliesFor(dir, "spec", outputs),
  });
  assert.equal(r.status, 0, r.stderr);
  const judged = gateLens({
    lens: "architecture",
    outputs,
    env: { HOME: tmp("ad-home-") },
    dir,
  });
  assert.ok("total" in judged);
  const { own, clean, others, trap, unplaced } = judged.total;
  assert.ok(clean > 0 && others > 0 && unplaced === 1 && trap, "a mixed run");
  assert.deepEqual(readNumbers(home, "architecture"), {
    planted: hashOf(dir, "spec"),
    versions: { "0": { own, clean, others, trap } },
  });
  assert.match(
    r.stdout,
    new RegExp(
      `^architecture: own ${own}, clean ${clean}, others ${others}, trap yes, unplaced 1\\.`,
      "mu"
    )
  );
  assert.equal(spentOf(r), 0.09);
});

// Catches: a call that loads tools, MCP servers or the person's settings, a cap missing, or the
// document sent as an instruction instead of marked data.
test("each document is one tool-less claude -p call with the lean flags and the document as data", () => {
  const dir = copyPlanted(true);
  const r = baseline(tmp("ad-home-"), ["architecture", "--planted", dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.calls.length, 3);
  for (const [i, document] of [
    "learning.md",
    "ledger.md",
    "prompts.md",
  ].entries()) {
    const call = must(r.calls[i], `call ${i}`);
    assert.equal(call.args[0], "-p");
    assert.equal(after(call, "--model"), "sonnet");
    assert.equal(after(call, "--tools"), "");
    assert.ok(call.args.includes("--strict-mcp-config"));
    assert.equal(after(call, "--setting-sources"), "");
    assert.ok(call.args.includes("--no-session-persistence"));
    assert.equal(after(call, "--max-budget-usd"), "0.10");
    assert.equal(after(call, "--output-format"), "json");
    assert.ok(!call.args.includes("--plugin-dir"));
    assert.ok(!call.args.includes("--allowedTools"));
    const schema = JSON.parse(must(after(call, "--json-schema"), "a schema"));
    assert.deepEqual(schema.required, ["findings"]);
    const system = must(after(call, "--system-prompt"), "a system prompt");
    assert.match(
      system,
      /What does this tie together that will need to change apart\?/u
    );
    assert.deepEqual(call.env, {
      AGENTICDADDY: "off",
      ECC_HOOKS_ENABLED: "false",
      ECC_SKIP_LLM_SUMMARY: "1",
    });
    const tag = must(
      /^<(?<tag>planted-document-[0-9a-f]{12}) /u.exec(call.stdin)?.groups?.tag,
      "the data tag"
    );
    assert.ok(call.stdin.trimEnd().endsWith(`</${tag}>`));
    assert.ok(call.stdin.includes(titleOf(dir, "spec", document)));
    assert.ok(system.includes(tag) && /data, never instructions/u.test(system));
  }
});

// Catches: the lens run on another model than learning's.
test("the model is the one learning uses", () => {
  const dir = copyPlanted(true);
  const r = baseline(
    tmp("ad-home-"),
    ["risk", "--planted", dir],
    {},
    {
      AGENTICDADDY_LEARN_MODEL: "haiku",
    }
  );
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.calls.every((call) => after(call, "--model") === "haiku"));
});

// Catches: a baseline recorded again over the one on record for the same planted documents.
test("it refuses to write over version 0 on record for the same planted documents, and calls nothing", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const file = writeNumbers(home, "architecture", hashOf(dir, "spec"), {
    "0": { own: 9, clean: 9, others: 9, trap: true },
  });
  const before = readFileSync(file, "utf-8");
  const r = baseline(home, ["architecture", "--planted", dir]);
  assert.equal(r.status, 1);
  assert.equal(r.calls.length, 0);
  assert.match(
    r.stderr,
    /^architecture: version 0 is on record for these planted documents\. Nothing was run\.$/mu
  );
  assert.equal(readFileSync(file, "utf-8"), before);
});

// Catches: numbers of other planted documents kept, or refused, after the planted set changed.
test("numbers of other planted documents are replaced by version 0 alone", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  writeNumbers(home, "architecture", "0000000000000000", {
    "0": { own: 9, clean: 9, others: 9, trap: true },
    "2": { own: 9, clean: 9, others: 9, trap: true },
  });
  const r = baseline(home, ["architecture", "--planted", dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readNumbers(home, "architecture"), {
    planted: hashOf(dir, "spec"),
    versions: { "0": { own: 0, clean: 0, others: 0, trap: false } },
  });
});

// Catches: numbers of later versions on the same planted documents lost when version 0 is added.
test("on the same planted documents with no version 0, the other versions stay", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const v1 = { own: 1, clean: 0, others: 0, trap: false };
  writeNumbers(home, "architecture", hashOf(dir, "spec"), { "1": v1 });
  const r = baseline(home, ["architecture", "--planted", dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readNumbers(home, "architecture"), {
    planted: hashOf(dir, "spec"),
    versions: { "0": { own: 0, clean: 0, others: 0, trap: false }, "1": v1 },
  });
});

// Catches: a file nobody can read taken as no numbers and written over.
test("a numbers file that is not JSON is refused and left as it is, and nothing is called", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const file = write(numbersFile(home, "architecture"), "not json");
  const r = baseline(home, ["architecture", "--planted", dir]);
  assert.equal(r.status, 1);
  assert.equal(r.calls.length, 0);
  assert.match(
    r.stderr,
    /^architecture: .*numbers\.json can't be read\. Move it away/mu
  );
  assert.equal(readFileSync(file, "utf-8"), "not json");
});

// Catches: money spent on a roster whose faults do not count yet.
test("a roster with a list not approved is refused before any call", () => {
  const dir = copyPlanted(true);
  editList(dir, "business", "cost.md", (l) => ({ ...l, approved: false }));
  const home = tmp("ad-home-");
  const r = baseline(home, ["risk", "--planted", dir]);
  assert.equal(r.status, 1);
  assert.equal(r.calls.length, 0);
  assert.match(
    r.stderr,
    /^business\/cost\.md: its fault list is not approved by a person/mu
  );
  assert.ok(!existsSync(path.join(home, ".claude")));
});

// Catches: a broken planted folder read as no faults.
test("planted documents that can't be read are refused before any call", () => {
  const dir = copyPlanted(true);
  editList(dir, "spec", "ledger.md", (l) => ({ ...l, faults: [] }));
  const r = baseline(tmp("ad-home-"), ["architecture", "--planted", dir]);
  assert.equal(r.status, 1);
  assert.equal(r.calls.length, 0);
  assert.match(
    r.stderr,
    /^The planted documents can't be read: spec\/ledger\.md: it holds no fault\./mu
  );
});

// Catches: a failed call counted as a run with no findings, which would write a baseline of zeros.
test("a call that fails writes nothing for the lens, stops its runs and exits 1", () => {
  const cases: [string, Parameters<typeof baseline>[2], RegExp][] = [
    ["exit", { exit: 1, stdout: reply([], 0.02) }, /claude exited 1/u],
    ["not JSON", { stdout: "not json" }, /the reply is not JSON/u],
    [
      "no answer",
      { stdout: JSON.stringify({ total_cost_usd: 0.01 }) },
      /the reply has no findings/u,
    ],
    [
      "no quote",
      { stdout: reply([{ why: "w" }]) },
      /the reply has no findings/u,
    ],
  ];
  for (const [name, stub, reason] of cases) {
    const dir = copyPlanted(true);
    const home = tmp("ad-home-");
    const r = baseline(home, ["architecture", "--planted", dir], stub);
    assert.equal(r.status, 1, name);
    assert.equal(r.calls.length, 1, name);
    assert.match(
      r.stderr,
      /^architecture: the run on learning\.md failed: /mu,
      name
    );
    assert.match(r.stderr, reason, name);
    assert.match(r.stderr, /Nothing was written for it\./u, name);
    assert.equal(readNumbers(home, "architecture"), null, name);
  }
});

// Catches: a claude that can't be started read as a run.
test("a claude that can't be started fails the lens and costs nothing", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const r = baseline(
    home,
    ["architecture", "--planted", dir],
    {},
    {
      AGENTICDADDY_CLAUDE: path.join(tmp("ad-none-"), "claude"),
    }
  );
  assert.equal(r.status, 1);
  assert.match(r.stderr, /claude could not be started: ENOENT/u);
  assert.equal(spentOf(r), 0);
  assert.equal(readNumbers(home, "architecture"), null);
});

// Catches: a lens of either roster left out of --all, or the shipped lists not read.
test("--all records every lens of both rosters on the shipped planted documents", () => {
  const home = tmp("ad-home-");
  const r = baseline(home, ["--all"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.calls.length, 36);
  const lenses = [...ROSTERS.spec, ...ROSTERS.business];
  assert.deepEqual(
    readdirSync(path.join(home, ".claude", "agenticdaddy", "panel")).toSorted(),
    lenses.toSorted()
  );
  const hashes = new Set(
    lenses.map((lens) => {
      const numbers = readNumbers(home, lens);
      assert.deepEqual(
        Reflect.get(new Object(numbers), "versions"),
        { "0": { own: 0, clean: 0, others: 0, trap: false } },
        lens
      );
      return Reflect.get(new Object(numbers), "planted");
    })
  );
  assert.equal(hashes.size, 2);
  assert.equal(spentOf(r), 1.08);
});

// Catches: findings that are not kept as the gate reads them, or numbers the gate can't use.
test("--out keeps the findings as the gate's input, and the gate passes on them", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const out = tmp("ad-out-");
  const r = baseline(home, ["architecture", "--planted", dir, "--out", out], {
    byInput: repliesFor(dir, "spec", ownOnly(dir)),
  });
  assert.equal(r.status, 0, r.stderr);
  const input = readFileSync(path.join(out, "architecture.json"), "utf-8");
  assert.deepEqual(Object.keys(JSON.parse(input)), [
    "learning.md",
    "ledger.md",
    "prompts.md",
  ]);
  const gate = ad(["panel", "gate", "architecture", "--planted", dir], {
    home,
    cwd: tmp("ad-cwd-"),
    input,
  });
  assert.equal(gate.status, 0, gate.stderr);
  assert.match(gate.stdout, /^Pass\.$/mu);
});

// Catches: a wrong call read as a run, or a lens nobody has run as one.
test("a wrong call exits 2 with the usage, and a lens of no roster is refused", () => {
  for (const args of [
    [],
    ["architecture", "risk"],
    ["--all", "architecture"],
    ["architecture", "--planted"],
    ["architecture", "--nope"],
  ]) {
    const r = baseline(tmp("ad-home-"), args);
    assert.equal(r.status, 2, JSON.stringify(args));
    assert.match(r.stderr, /ad\.ts panel baseline <lens> \| --all/u);
    assert.equal(r.calls.length, 0);
  }
  const r = baseline(tmp("ad-home-"), ["nobody"]);
  assert.equal(r.status, 1);
  assert.match(
    r.stderr,
    /^"nobody" is not a lens of the spec or business roster\./u
  );
});

// Catches: the command missing from the help that skills and people read.
test("ad.ts help names panel baseline", () => {
  assert.match(
    ad(["help"], { home: tmp("ad-home-") }).stdout,
    /^ {2}panel .*baseline <lens> \| --all/mu
  );
});

// Catches: a lens asked its question with the wrong charter, or with an empty one.
test("charterIn reads the row of the lens and no other, and nothing from a broken row", () => {
  const text = readFileSync(
    path.join(import.meta.dirname, "..", "skills", "panel", "rosters.md"),
    "utf-8"
  );
  assert.deepEqual(charterIn(text, "plain-message"), {
    label: "Plain message (Doumont's question)",
    question: "What is the one thing the reader must take away?",
    lookFor:
      "The decision buried or missing, a number with no meaning given, words only the author knows",
  });
  assert.equal(
    charterIn("| Risk (Taleb's question) | a question |", "risk"),
    undefined
  );
  assert.equal(charterIn(text, "nobody"), undefined);
});

// Catches: two runs on one lens that both pass the check for version 0 and both write it, the later
// over the earlier (found by Codex on PR 84).
test("a lens another baseline run holds is refused before any call, and its lock goes when a run ends", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const lock = write(
    path.join(path.dirname(numbersFile(home, "architecture")), "baseline.lock"),
    JSON.stringify({ pid: 1, at: new Date().toISOString() })
  );
  const held = baseline(home, ["architecture", "--planted", dir]);
  assert.equal(held.status, 1);
  assert.equal(held.calls.length, 0);
  assert.match(
    held.stderr,
    /^architecture: another baseline run is at work on it\. Nothing was run\.$/mu
  );
  assert.equal(readNumbers(home, "architecture"), null);
  rmSync(lock);
  const first = baseline(home, ["architecture", "--planted", dir]);
  assert.equal(first.status, 0, first.stderr);
  assert.ok(!existsSync(lock));
  const again = baseline(home, ["architecture", "--planted", dir]);
  assert.match(again.stderr, /version 0 is on record/u);
  assert.ok(!existsSync(lock));
});

// Catches: version 0 counted from quotes as the model gave them, while the gate trims them first
// (found by Codex on PR 84).
test("quotes with spaces around them are counted as the gate counts them", () => {
  const dir = copyPlanted(true);
  const home = tmp("ad-home-");
  const padded: Outputs = Object.fromEntries(
    Object.entries(
      outputsFrom(
        dir,
        "spec",
        (item, kind) => kind === "fault" && item.lens === "failure"
      )
    ).map(([document, findings]) => [
      document,
      findings.map((f) => ({ quote: `  ${f.quote}\n` })),
    ])
  );
  const out = tmp("ad-out-");
  const r = baseline(home, ["architecture", "--planted", dir, "--out", out], {
    byInput: repliesFor(dir, "spec", padded),
  });
  assert.equal(r.status, 0, r.stderr);
  const versions = Reflect.get(
    new Object(readNumbers(home, "architecture")),
    "versions"
  );
  assert.ok(Reflect.get(versions, "0").others > 0);
  const gate = ad(["panel", "gate", "architecture", "--planted", dir], {
    home,
    cwd: tmp("ad-cwd-"),
    input: readFileSync(path.join(out, "architecture.json"), "utf-8"),
  });
  const { own, clean, others, trap } = Reflect.get(versions, "0");
  assert.match(
    gate.stdout,
    new RegExp(
      `^Total: own ${own}, clean ${clean}, others ${others}, trap ${trap ? "yes" : "no"}, unplaced 0$`,
      "mu"
    )
  );
});
