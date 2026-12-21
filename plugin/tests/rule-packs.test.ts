// The rule packs the plugin ships (plugin/rules/), read the way Claude Code and the installer read
// them: front matter with `paths`, one folder per pack, a pack.json beside the rule files.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { PLUGIN, ad, must, tmp } from "./helpers.ts";

const RULES = path.join(PLUGIN, "rules");
// common is in context for the whole of every session. ECC's is about 19,900 bytes (docs/framework_profiles/ecc.md).
const COMMON_BUDGET_BYTES = 5000;
// One rule file loads whole when a matching file is touched.
const FILE_BUDGET_BYTES = 4096;

const packs = existsSync(RULES)
  ? readdirSync(RULES)
      .filter((name) => statSync(path.join(RULES, name)).isDirectory())
      .toSorted()
  : [];
const rulesOf = (pack: string) =>
  readdirSync(path.join(RULES, pack))
    .filter((file) => file.endsWith(".md"))
    .toSorted();
const every = packs.flatMap((pack) =>
  rulesOf(pack).map((file): [string, string] => [
    `${pack}/${file}`,
    readFileSync(path.join(RULES, pack, file), "utf-8"),
  ])
);

// The front matter lines of a rule file, or null when it has none.
const frontMatter = (text: string) => {
  const lines = text.split("\n");
  if (lines[0] !== "---") {
    return null;
  }
  const end = lines.indexOf("---", 1);
  assert.ok(end > 0, "front matter is not closed");
  return lines.slice(1, end);
};

// Catches: a pack the task names going missing.
test("the packs the task asks for are shipped", () => {
  for (const name of [
    "common",
    "typescript",
    "react",
    "nextjs",
    "react-native",
    "python",
  ]) {
    assert.ok(packs.includes(name), name);
  }
});

// Catches: a folder that list cannot describe or suggest, and a pack with no rules.
test("every pack has a pack.json with a summary and at least one rule file", () => {
  for (const pack of packs) {
    const meta = JSON.parse(
      readFileSync(path.join(RULES, pack, "pack.json"), "utf-8")
    );
    assert.match(meta.summary, /\S/u, pack);
    assert.ok(
      meta.scope === undefined || meta.scope === "project",
      `${pack}: scope`
    );
    for (const key of Object.keys(meta.detect ?? {})) {
      assert.ok(
        ["files", "deps", "ext"].includes(key),
        `${pack}: detect.${key}`
      );
      assert.ok(
        meta.detect[key].every(
          (value: unknown) => typeof value === "string" && value
        ),
        `${pack}: detect.${key}`
      );
    }
    assert.ok(rulesOf(pack).length > 0, pack);
  }
});

// Catches: a language rule with no paths, which would load in every session like common does.
test("common has no front matter, and every other rule file has paths and nothing else", () => {
  for (const [name, text] of every) {
    const front = frontMatter(text);
    if (name.startsWith("common/")) {
      assert.equal(front, null, name);
      continue;
    }
    assert.ok(front, `${name}: no front matter`);
    assert.equal(front[0], "paths:", name);
    assert.ok(front.length > 1, `${name}: no pattern`);
    // Claude Code reads only `paths`; a list of double-quoted globs is the form its docs show.
    for (const line of front.slice(1)) {
      assert.match(line, /^ {2}- "[^"\s][^"]*"$/u, `${name}: ${line}`);
    }
  }
});

// Catches: the always-loaded pack growing back towards ECC's size, and one file crowding the context.
test("common stays under its budget, and no rule file is over 4 KB", () => {
  const common = every
    .filter(([name]) => name.startsWith("common/"))
    .reduce((sum, [, text]) => sum + Buffer.byteLength(text), 0);
  assert.ok(
    common > 0 && common < COMMON_BUDGET_BYTES,
    `common is ${common} bytes`
  );
  for (const [name, text] of every) {
    assert.ok(
      Buffer.byteLength(text) < FILE_BUDGET_BYTES,
      `${name}: ${Buffer.byteLength(text)} bytes`
    );
  }
});

// Catches: a rule that sends the reader to a file the install does not put there.
test("every relative link in a rule file leads to a rule file that is shipped", () => {
  for (const [name, text] of every) {
    for (const [, target] of text.matchAll(/\]\((?<target>\.[^)#]*)\)/gu)) {
      assert.ok(
        existsSync(
          path.join(RULES, path.dirname(name), must(target, "the link"))
        ),
        `${name} links to ${target}`
      );
    }
  }
});

// Catches: a file that says it extends a pack the install does not bring along.
test("every pack a rule file links to is common or one its pack.json says it extends", () => {
  for (const pack of packs) {
    const meta = JSON.parse(
      readFileSync(path.join(RULES, pack, "pack.json"), "utf-8")
    );
    const allowed = new Set([pack, "common", ...(meta.extends ?? [])]);
    for (const name of meta.extends ?? []) {
      assert.ok(
        packs.includes(name),
        `${pack} extends ${name}, which is not shipped`
      );
    }
    for (const file of rulesOf(pack)) {
      for (const [, target] of readFileSync(
        path.join(RULES, pack, file),
        "utf-8"
      ).matchAll(/\]\(\.\.\/(?<target>[a-z0-9-]+)\//gu)) {
        assert.ok(allowed.has(target), `${pack}/${file} links to ${target}`);
      }
    }
  }
});

// Each is something ECC's rules point to that agenticDaddy does not have, or a rule that contradicts
// how it works: its agents and commands, mandatory coverage, AI attribution, npm where the bun rule applies.
const NOT_OURS = [
  /tdd-guide/u,
  /code-reviewer/u,
  /security-reviewer/u,
  /-reviewer\b/u,
  /\bplanner\b/u,
  /\/security-scan/u,
  /skills?\//iu,
  /See skill/iu,
  /\bECC\b/u,
  /Co-Authored/iu,
  /80\s?%/u,
  /\bnpm (?:install|i|audit|ci)\b/u,
];

// Catches: text adapted from ECC that still names an agent, skill or command this plugin does not have.
test("no rule file points to something agenticDaddy does not have", () => {
  for (const [name, text] of every) {
    for (const pattern of NOT_OURS) {
      assert.doesNotMatch(text, pattern, name);
    }
  }
});

// Catches: a shipped pack the installer cannot read, and a file that is not copied byte for byte.
test("every shipped pack installs, lists and uninstalls cleanly in a temporary home", () => {
  const home = tmp();
  const cwd = tmp("ad-cwd-");
  const names = packs.filter((name) => name !== "common");
  const install = ad(["rules", "install", ...names], { home, cwd });
  assert.equal(install.status, 0, install.stderr);
  for (const [name, text] of every) {
    assert.equal(
      readFileSync(
        path.join(home, ".claude", "rules", "agenticdaddy", name),
        "utf-8"
      ),
      text,
      name
    );
  }
  assert.equal(
    existsSync(
      path.join(home, ".claude", "rules", "agenticdaddy", "common", "pack.json")
    ),
    false,
    "pack.json is not a rule"
  );

  const list = ad(["rules", "list"], { home, cwd });
  assert.equal(list.status, 0, list.stderr);
  for (const name of packs) {
    assert.match(
      list.stdout,
      new RegExp(`^  ${name} .* user: installed$`, "mu"),
      name
    );
  }
  assert.match(list.stdout, /^ {2}common .* tokens, always loaded/mu);
  for (const name of names) {
    assert.match(
      list.stdout,
      new RegExp(`^  ${name} .* tokens, on matching files`, "mu"),
      name
    );
  }

  assert.equal(ad(["rules", "uninstall", "--all"], { home, cwd }).status, 0);
  assert.deepEqual(readdirSync(home), []);
});
