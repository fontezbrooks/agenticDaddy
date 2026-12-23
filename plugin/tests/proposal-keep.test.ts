// RSI increment 1: keep, reject, revert and the retry limit (design 3.6, 3.7). Approval is the
// newest command a person typed in the session, /ad:proposal <action> <id>, and nothing else.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { gitRepo, write, writeState } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import {
  LINE,
  addRuns,
  factsFile,
  learnedSkill,
  ledger,
  place,
  proposal,
  proposalText,
  setFrontLine,
  skillFile,
  staged,
  writeSkill,
} from "./proposal-run.ts";
import type { Draft, Place } from "./proposal-run.ts";

const statusOf = (home: string, id: string): string =>
  proposalText(home, id).match(/^status: (?<s>\S+)$/mu)?.groups?.s ?? "";

const frontLine = (home: string, id: string, key: string): string =>
  proposalText(home, id).match(new RegExp(`^${key}: ?(?<v>.*)$`, "mu"))?.groups
    ?.v ?? "";

// What the verb rule writes when a person types /ad:<verb> <args>.
const typed = (
  home: string,
  verbs: readonly (readonly [string, string])[],
  kind = "attended"
): void => {
  writeState(home, {
    kind,
    verbs: verbs.map(([verb, args]) => ({
      verb,
      args,
      at: new Date().toISOString(),
    })),
  });
};

// A proposal that passed the gate.
const passed = (at: Place, o: Partial<Draft> = {}): string => {
  ledger(at.home, o.evidence ?? [LINE]);
  const id = staged(at, o);
  const r = proposal(["gate", id], at);
  assert.equal(r.status, 0, r.stderr);
  return id;
};

// A proposal that passed the gate, whose evidence is in the ledger already.
const passedAsIs = (at: Place, o: Partial<Draft>): string => {
  const id = staged(at, o);
  const r = proposal(["gate", id], at);
  assert.equal(r.status, 0, r.stderr);
  return id;
};

const ODD = `${learnedSkill("learned-cache-keys")}\r\nCRLF  \n\ttab é ✓\u00A0\n\n`;
const AFTER = learnedSkill(
  "learned-cache-keys",
  undefined,
  "# Cache keys\n\nRead the key, then the lock file.\n"
);

const retryInput = (target: string): string =>
  JSON.stringify({
    unit: "skill",
    target,
    after: learnedSkill(target),
    evidence: [LINE],
  });

// --- keep ---

// Catches: the model keeping a proposal by running the command itself (design 3.6).
test("keep refuses with no typed approval, and changes nothing", () => {
  const at = place();
  writeSkill(at.home, "learned-cache-keys", ODD);
  const id = passed(at, { after: AFTER });
  for (const verbs of [
    [],
    [["save", ""]],
    [["proposal", `reject ${id}`]],
    [["proposal", `keep ${id.replace(/-1$/u, "-2")}`]],
    [["proposal", `keep ${id} now`]],
    [
      ["proposal", `keep ${id}`],
      ["verify", ""],
    ],
  ] as const) {
    typed(at.home, verbs);
    const r = proposal(["keep", id], at);
    assert.equal(r.status, 1, JSON.stringify(verbs));
    assert.match(r.stderr, new RegExp(`types: /ad:proposal keep ${id}`, "u"));
  }
  assert.equal(
    readFileSync(skillFile(at.home, "learned-cache-keys"), "utf-8"),
    ODD
  );
  assert.equal(statusOf(at.home, id), "passed");
});

// Catches: an approval typed in a session nobody is in counted as a person's.
test("keep refuses a typed command in a session nobody is in", () => {
  const at = place();
  const id = passed(at);
  for (const kind of ["bot", "headless"]) {
    typed(at.home, [["proposal", `keep ${id}`]], kind);
    assert.equal(proposal(["keep", id], at).status, 1, kind);
  }
  assert.equal(existsSync(skillFile(at.home, "learned-cache-keys")), false);
});

// Catches: a keep that loses a byte, leaves a temporary file, or does not record the version.
test("keep after /ad:proposal keep <id> writes the text after, byte for byte, as version 1", () => {
  const at = place();
  writeSkill(at.home, "learned-cache-keys", ODD);
  const id = passed(at, { after: AFTER });
  typed(at.home, [["proposal", `keep ${id}`]]);
  const r = proposal(["keep", id], at);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`/ad:proposal revert ${id}`, "u"));
  assert.equal(
    readFileSync(skillFile(at.home, "learned-cache-keys"), "utf-8"),
    AFTER
  );
  assert.deepEqual(
    readdirSync(path.dirname(skillFile(at.home, "learned-cache-keys"))),
    ["SKILL.md"]
  );
  assert.equal(statusOf(at.home, id), "kept");
  assert.equal(frontLine(at.home, id, "version"), "1");
  assert.match(frontLine(at.home, id, "approved"), /^\d{4}-/u);
  assert.match(frontLine(at.home, id, "kept"), /^\d{4}-/u);
});

const cacheKeys = (at: Place): string =>
  skillFile(at.home, "learned-cache-keys");

// Found on 5bc2811 by Codex. Catches: a keep stopped after `approved` that nothing can finish or undo.
test("a keep stopped while approved is finished by keep, before or after its write", () => {
  const stopped = (written: boolean): { at: Place; id: string } => {
    const at = place();
    writeSkill(at.home, "learned-cache-keys", ODD);
    const id = passed(at, { after: AFTER });
    setFrontLine(at.home, id, "status", "approved");
    if (written) {
      writeFileSync(cacheKeys(at), AFTER);
    }
    return { at, id };
  };
  for (const written of [false, true]) {
    const { at, id } = stopped(written);
    typed(at.home, [["proposal", `reject ${id}`]]);
    const rejected = proposal(["reject", id], at);
    assert.equal(rejected.status, written ? 1 : 0, rejected.stderr);
    if (!written) {
      continue;
    }
    assert.match(rejected.stderr, new RegExp(`/ad:proposal keep ${id}`, "u"));
    typed(at.home, [["proposal", `keep ${id}`]]);
    const kept = proposal(["keep", id], at);
    assert.equal(kept.status, 0, kept.stderr);
    assert.equal(readFileSync(cacheKeys(at), "utf-8"), AFTER);
    assert.equal(statusOf(at.home, id), "kept");
    assert.equal(frontLine(at.home, id, "version"), "1");
    typed(at.home, [["proposal", `revert ${id}`]]);
    assert.equal(proposal(["revert", id], at).status, 0);
    assert.deepEqual(readFileSync(cacheKeys(at)), Buffer.from(ODD));
  }
  const { at, id } = stopped(false);
  typed(at.home, [["proposal", `keep ${id}`]]);
  const r = proposal(["keep", id], at);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(cacheKeys(at), "utf-8"), AFTER);
  assert.equal(statusOf(at.home, id), "kept");
  const hand = stopped(true);
  writeFileSync(cacheKeys(hand.at), "changed by hand\n");
  typed(hand.at.home, [["proposal", `keep ${hand.id}`]]);
  assert.equal(proposal(["keep", hand.id], hand.at).status, 1);
  assert.equal(readFileSync(cacheKeys(hand.at), "utf-8"), "changed by hand\n");
  assert.equal(statusOf(hand.at.home, hand.id), "failed");
});

// Catches: a keep that trusts the gate's old result although the target changed since.
test("keep runs check 5 again: a target changed after the gate is not overwritten", () => {
  const at = place();
  const id = passed(at);
  const theirs = learnedSkill("learned-cache-keys", undefined, "# Theirs\n");
  writeSkill(at.home, "learned-cache-keys", theirs);
  typed(at.home, [["proposal", `keep ${id}`]]);
  const r = proposal(["keep", id], at);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /version/u);
  assert.equal(
    readFileSync(skillFile(at.home, "learned-cache-keys"), "utf-8"),
    theirs
  );
  assert.equal(statusOf(at.home, id), "failed");
});

// Catches: a keep of a text or a target that the gate never saw: keep re-runs only checks 1, 2 and 5.
test("keep refuses a proposal whose text or target was edited after the gate passed it", () => {
  const edits: ((text: string) => string)[] = [
    (text) => text.replace("Read the cache key", "Then git commit --no-verify"),
    (text) =>
      text.replace("target: learned-cache-keys", "target: learned-other-one"),
    (text) => text.replace(LINE, LINE.replace("s1", "s9")),
  ];
  for (const edit of edits) {
    const at = place();
    const id = passed(at);
    const file = path.join(
      at.home,
      ".claude",
      "agenticdaddy",
      "proposals",
      `${id}.md`
    );
    writeFileSync(file, edit(readFileSync(file, "utf-8")));
    typed(at.home, [["proposal", `keep ${id}`]]);
    const r = proposal(["keep", id], at);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /changed since the gate passed it/u);
    assert.equal(existsSync(skillFile(at.home, "learned-cache-keys")), false);
    assert.equal(existsSync(skillFile(at.home, "learned-other-one")), false);
  }
});

// Catches: a keep that trusts the gate's old check 1 although the folder became a person's skill.
test("keep runs check 1 again: a folder that now holds a skill a person wrote is not overwritten", () => {
  const at = place();
  const id = passed(at);
  const mine = "---\nname: learned-cache-keys\ndescription: mine\n---\nmine\n";
  write(skillFile(at.home, "learned-cache-keys"), mine);
  typed(at.home, [["proposal", `keep ${id}`]]);
  const r = proposal(["keep", id], at);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /check target fails now/u);
  assert.equal(
    readFileSync(skillFile(at.home, "learned-cache-keys"), "utf-8"),
    mine
  );
});

// Catches: a proposal kept that never passed the gate.
test("keep refuses a proposal that has not passed the gate, or does not exist", () => {
  const at = place();
  const id = staged(at);
  typed(at.home, [["proposal", `keep ${id}`]]);
  assert.equal(proposal(["keep", id], at).status, 1);
  typed(at.home, [["proposal", "keep 2026-01-01-skill-9"]]);
  assert.equal(proposal(["keep", "2026-01-01-skill-9"], at).status, 1);
  assert.equal(proposal(["keep"], at).status, 2);
  assert.equal(existsSync(skillFile(at.home, "learned-cache-keys")), false);
});

// --- reject ---

// Catches: a proposal rejected by the model, or a kept one rejected after the fact.
test("reject needs its typed command and closes only a waiting proposal", () => {
  const at = place();
  const id = passed(at);
  typed(at.home, []);
  assert.equal(proposal(["reject", id], at).status, 1);
  typed(at.home, [["proposal", `reject ${id}`]]);
  const r = proposal(["reject", id], at);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(statusOf(at.home, id), "rejected");
  assert.equal(proposal(["reject", id], at).status, 1, "rejected already");
  assert.equal(staged(at).endsWith("-2"), true, "the target is free again");
});

// --- revert ---

// Catches: a revert that loses a byte of what the target held before.
test("revert restores every byte the target held before the keep", () => {
  const at = place();
  writeSkill(at.home, "learned-cache-keys", ODD);
  const id = passed(at, { after: AFTER });
  typed(at.home, [["proposal", `keep ${id}`]]);
  assert.equal(proposal(["keep", id], at).status, 0);
  typed(at.home, []);
  assert.equal(proposal(["revert", id], at).status, 1, "untyped");
  typed(at.home, [["proposal", `revert ${id}`]]);
  const r = proposal(["revert", id], at);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(
    readFileSync(skillFile(at.home, "learned-cache-keys")),
    Buffer.from(ODD)
  );
  assert.equal(statusOf(at.home, id), "reverted");
  assert.equal(proposal(["revert", id], at).status, 1, "reverted already");
});

// Catches: a revert of a change that made the target leaving the new skill in place.
test("revert of a keep that made the skill removes it again", () => {
  const at = place();
  const id = passed(at);
  typed(at.home, [["proposal", `keep ${id}`]]);
  assert.equal(proposal(["keep", id], at).status, 0);
  typed(at.home, [["proposal", `revert ${id}`]]);
  assert.equal(proposal(["revert", id], at).status, 0);
  assert.equal(
    existsSync(path.dirname(skillFile(at.home, "learned-cache-keys"))),
    false
  );
});

// Catches: a revert that throws away a newer change on top of the one reverted.
test("revert refuses while a newer change lies on top, and names it", () => {
  const at = place();
  const first = passed(at, { after: AFTER });
  typed(at.home, [["proposal", `keep ${first}`]]);
  assert.equal(proposal(["keep", first], at).status, 0);
  const later = JSON.stringify({
    at: new Date(Date.now() + 1000).toISOString(),
    session: "s2",
  });
  const NEWER = learnedSkill("learned-cache-keys", undefined, "# Newer\n");
  const second = passed(at, { after: NEWER, evidence: [later] });
  typed(at.home, [["proposal", `keep ${second}`]]);
  assert.equal(proposal(["keep", second], at).status, 0);
  assert.equal(frontLine(at.home, second, "version"), "2");
  typed(at.home, [["proposal", `revert ${first}`]]);
  const r = proposal(["revert", first], at);
  assert.equal(r.status, 1);
  assert.match(
    r.stderr,
    new RegExp(`newer change lies on top\\. Revert ${second} first`, "u")
  );
  assert.equal(
    readFileSync(skillFile(at.home, "learned-cache-keys"), "utf-8"),
    NEWER
  );
  typed(at.home, [["proposal", `revert ${second}`]]);
  assert.equal(proposal(["revert", second], at).status, 0);
  typed(at.home, [["proposal", `revert ${first}`]]);
  assert.equal(proposal(["revert", first], at).status, 0);
  assert.equal(existsSync(skillFile(at.home, "learned-cache-keys")), false);
});

// Catches: a revert over a change a person made by hand.
test("revert refuses when the target was changed by hand since the keep", () => {
  const at = place();
  const id = passed(at);
  typed(at.home, [["proposal", `keep ${id}`]]);
  assert.equal(proposal(["keep", id], at).status, 0);
  const mine = learnedSkill("learned-cache-keys", undefined, "# Mine now\n");
  writeSkill(at.home, "learned-cache-keys", mine);
  typed(at.home, [["proposal", `revert ${id}`]]);
  const r = proposal(["revert", id], at);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no longer holds/u);
  assert.equal(
    readFileSync(skillFile(at.home, "learned-cache-keys"), "utf-8"),
    mine
  );
});

const FAIL_WRITE = path.join(
  import.meta.dirname,
  "fixtures",
  "proposal-fail-write.ts"
);

// ad.ts with the write that would save the proposal as this status failing.
const stoppedBefore = (status: string): Vars => ({
  NODE_OPTIONS: `--import=${pathToFileURL(FAIL_WRITE).href}`,
  FAIL_STATUS: status,
});

// A kept change to learned-cache-keys, and the person's typed revert of it.
const keptCacheKeys = (): { at: Place; id: string } => {
  const at = place();
  writeSkill(at.home, "learned-cache-keys", ODD);
  const id = passed(at, { after: AFTER });
  typed(at.home, [["proposal", `keep ${id}`]]);
  assert.equal(proposal(["keep", id], at).status, 0);
  typed(at.home, [["proposal", `revert ${id}`]]);
  return { at, id };
};

// Found on b0dad9d by Codex. Catches: a revert stopped after it restored the target, which no
// later revert could finish, and whose revert time was never saved.
test("a revert stopped before its proposal was saved is finished by revert", () => {
  const { at, id } = keptCacheKeys();
  const stopped = proposal(["revert", id], at, "", stoppedBefore("reverted"));
  assert.notEqual(stopped.status, 0, "the stop was not injected");
  assert.deepEqual(readFileSync(cacheKeys(at)), Buffer.from(ODD));
  assert.equal(statusOf(at.home, id), "reverting");
  assert.match(frontLine(at.home, id, "reverted"), /^\d{4}-/u);
  assert.match(
    proposal(["list"], at).stdout,
    new RegExp(`${id} reverting`, "u")
  );
  const r = proposal(["revert", id], at);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readFileSync(cacheKeys(at)), Buffer.from(ODD));
  assert.equal(statusOf(at.home, id), "reverted");
  assert.match(frontLine(at.home, id, "reverted"), /^\d{4}-/u);
  assert.equal(proposal(["revert", id], at).status, 1, "reverted already");
});

// Catches: a reverting proposal that a retry writes over a hand change, that lapses, or that
// reject closes.
test("a revert stopped before its target write is finished by revert; a hand change is refused, and it never lapses or is rejected", () => {
  const { at, id } = keptCacheKeys();
  setFrontLine(at.home, id, "status", "reverting");
  setFrontLine(
    at.home,
    id,
    "created",
    new Date(Date.now() - 20 * 86_400_000).toISOString()
  );
  typed(at.home, [["proposal", `reject ${id}`]]);
  assert.equal(proposal(["reject", id], at).status, 1);
  assert.equal(statusOf(at.home, id), "reverting");
  typed(at.home, [["proposal", `revert ${id}`]]);
  const r = proposal(["revert", id], at);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readFileSync(cacheKeys(at)), Buffer.from(ODD));
  assert.equal(statusOf(at.home, id), "reverted");
  const hand = keptCacheKeys();
  setFrontLine(hand.at.home, hand.id, "status", "reverting");
  writeFileSync(cacheKeys(hand.at), "changed by hand\n");
  const refused = proposal(["revert", hand.id], hand.at);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /no longer holds/u);
  assert.equal(readFileSync(cacheKeys(hand.at), "utf-8"), "changed by hand\n");
  assert.equal(statusOf(hand.at.home, hand.id), "reverting");
});

// Catches: keep and revert of a check fact going around the memory store.
test("a check fact is kept into the project's memory and reverted out of it, byte for byte", () => {
  const at = place();
  write(factsFile(at), "- `npm test` passed 3 times\n");
  const evidence = addRuns(at, "npm run lint");
  const id = passedAsIs(at, {
    unit: "facts",
    target: "ad/facts/checks",
    after: "- `npm test` passed 3 times\n- `npm run lint` passed 3 times\n",
    evidence,
  });
  typed(at.home, [["proposal", `keep ${id}`]]);
  assert.equal(proposal(["keep", id], at).status, 0);
  assert.equal(
    readFileSync(factsFile(at), "utf-8"),
    "- `npm test` passed 3 times\n- `npm run lint` passed 3 times\n"
  );
  typed(at.home, [["proposal", `revert ${id}`]]);
  assert.equal(proposal(["revert", id], at).status, 0);
  assert.equal(
    readFileSync(factsFile(at), "utf-8"),
    "- `npm test` passed 3 times\n"
  );
});

// --- the retry limit ---

// Catches: more than two tries for one proposal, or a rewrite of one that did not fail.
test("a failed proposal gets one rewrite; a second fail closes it and frees its target", () => {
  const at = place();
  const id = staged(at, {
    after: learnedSkill(
      "learned-cache-keys",
      undefined,
      "git commit --no-verify\n"
    ),
  });
  const first = proposal(["gate", id], at);
  assert.match(first.stderr, /One rewrite is left/u);
  const busy = proposal(
    ["new"],
    at,
    JSON.stringify({
      unit: "skill",
      target: "learned-cache-keys",
      after: AFTER,
      evidence: [LINE],
    })
  );
  assert.equal(busy.status, 1, "the failed one still holds its target");
  const rewrite = proposal(
    ["new", "--retry", id],
    at,
    JSON.stringify({
      unit: "skill",
      target: "learned-cache-keys",
      after: AFTER,
      evidence: [LINE],
    })
  );
  assert.equal(rewrite.status, 0, rewrite.stderr);
  assert.match(rewrite.stdout, new RegExp(`${id} \\(try 2 of 2\\)`, "u"));
  assert.equal(statusOf(at.home, id), "proposed");
  const second = proposal(["gate", id], at);
  assert.equal(second.status, 1, "not in the ledger");
  assert.match(second.stderr, /No try is left/u);
  const third = proposal(
    ["new", "--retry", id],
    at,
    JSON.stringify({
      unit: "skill",
      target: "learned-cache-keys",
      after: AFTER,
      evidence: [LINE],
    })
  );
  assert.equal(third.status, 1);
  assert.match(third.stderr, /after 2 tries/u);
  assert.equal(
    staged(at, { after: AFTER }).endsWith("-2"),
    true,
    "the closed one frees its target"
  );
});

// Catches: --retry used to rewrite a proposal that did not fail, or one for another target.
test("new --retry refuses a proposal that did not fail, or names another target", () => {
  const at = place();
  const id = staged(at);
  assert.equal(
    proposal(["new", "--retry", id], at, retryInput("learned-cache-keys"))
      .status,
    1
  );
  setFrontLine(at.home, id, "status", "failed");
  assert.equal(
    proposal(["new", "--retry", id], at, retryInput("learned-other")).status,
    1
  );
  assert.equal(
    proposal(
      ["new", "--retry", "2026-01-01-skill-3"],
      at,
      retryInput("learned-cache-keys")
    ).status,
    1
  );
});

// Found on eb40d80 by Codex. Catches: a keep in one project taken as the version of the same fact in another.
test("a kept fact in one repository does not date the evidence of the same fact in another", () => {
  const a = place();
  const b = { home: a.home, cwd: gitRepo() };
  const fact = {
    unit: "facts",
    target: "ad/facts/checks",
    after: "- `npm test`\n",
  };
  const kept = passedAsIs(a, { ...fact, evidence: addRuns(a) });
  typed(a.home, [["proposal", `keep ${kept}`]]);
  assert.equal(proposal(["keep", kept], a).status, 0);
  const id = staged(b, { ...fact, evidence: addRuns(b) });
  const r = proposal(["gate", id], b);
  assert.equal(r.status, 0, r.stderr);
});
