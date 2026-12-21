import assert from "node:assert/strict";
import { chmodSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
// The stack defaults for what people build with the plugin, and the bun question.
// No test here installs bun or starts it: "bun" is an empty file in a temp folder, and every
// run gets its own HOME, its own PATH and no default bun folders.
import test from "node:test";

import { buildRecord } from "../hooks/lib/record.ts";
import {
  ad,
  dispatch,
  fixture,
  gitRepo,
  must,
  tmp,
  write,
  SESSION,
} from "./helpers.ts";
import type { Vars } from "./helpers.ts";

const start = fixture("SessionStart/startup.json");
const repo = gitRepo();
const INSTALL = "curl -fsSL https://bun.com/install | bash";

// A folder that holds a file named bun. Nothing runs it.
const binWithBun = (dir = tmp()) => {
  chmodSync(write(path.join(dir, "bun"), ""), 0o755);
  return dir;
};

// PATH is one folder, and the folders looked in beside PATH are switched off, so the bun
// that is really on this computer is never seen.
const where = (folder: string, extra: Vars = {}): Vars => ({
  PATH: folder,
  AGENTICDADDY_BUN_DIRS: "",
  ...extra,
});

const load = (home: string, extra: Vars, source = "startup"): string => {
  const r = dispatch(
    "SessionStart",
    { ...start, session_id: SESSION, cwd: repo, source },
    home,
    extra
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

// Catches: a landing page built as one index.html, and npm install in a new project.
test("startup prints the stack rule, to a person and to a bot", () => {
  for (const kind of ["attended", "bot", "headless"]) {
    const out = load(tmp(), where(binWithBun(), { AGENTICDADDY_KIND: kind }));
    const rule = out.split("\n").find((line) => line.includes("React"));
    assert.ok(rule, kind);
    assert.match(rule, /New web page, site or app/u);
    assert.match(rule, /React or Next\.js/u);
    assert.match(rule, /never plain HTML, unless the person asks for HTML/u);
    assert.match(
      rule,
      /bun to install, run and test, unless the person says npm/u
    );
  }
});

// Catches: a new project written in JavaScript, and the rule read as one for a Python project or an old one.
test("the stack rule names the language of what it is about, with a way out", () => {
  for (const kind of ["attended", "bot", "headless"]) {
    const lines = load(
      tmp(),
      where(binWithBun(), { AGENTICDADDY_KIND: kind })
    ).split("\n");
    const named = lines.filter((line) => line.includes("TypeScript"));
    assert.equal(named.length, 1, kind);
    assert.match(
      must(named[0], "a line that names TypeScript"),
      /^- New web page, site or app: .*New Node project: .*TypeScript, not JavaScript, unless the person asks for JavaScript/u
    );
  }
});

// Catches: a repo on npm or on Vue being converted because the rule says bun and React.
test("the rule leaves an existing project as it is", () => {
  const out = load(tmp(), where(binWithBun()));
  assert.match(
    out,
    /existing project keeps its framework, lockfile and packageManager.*[Nn]ever convert/u
  );
});

// Catches: the rule sitting below the record, where a long record cuts it off.
test("the rule is in the working rules, above the verbs", () => {
  const out = load(tmp(), where(binWithBun()));
  assert.ok(
    out.indexOf("React or Next.js") > out.indexOf("agenticDaddy working rules:")
  );
  assert.ok(out.indexOf("React or Next.js") < out.indexOf("Verbs:"));
});

test("with bun on PATH, startup says nothing about installing it", () => {
  const out = load(tmp(), where(binWithBun()));
  assert.equal(
    /not installed|bun\.com\/install|ad\.ts bun/u.test(out),
    false,
    out
  );
});

// Catches: the question never being asked, or bun installed from somewhere other than bun's own script.
test("with no bun and a person here, startup says to ask once and names the official command", () => {
  const out = load(tmp(), where(tmp()));
  assert.match(out, /bun is not installed/u);
  assert.match(out, /ask the person/iu);
  assert.ok(out.includes(INSTALL), out);
  assert.match(out, /`ad\.ts bun no`/u);
  assert.match(out, /[Nn]ever install it without a yes/u);
});

// Catches: a worker or a cron run installing bun, or stopping to ask nobody.
test("with no bun and nobody here, startup asks nothing and names no install command", () => {
  for (const kind of ["bot", "headless"]) {
    const out = load(tmp(), where(tmp(), { AGENTICDADDY_KIND: kind }));
    assert.match(out, /bun is not installed/u, kind);
    assert.equal(
      /ask the person|bun\.com\/install|ad\.ts bun no/iu.test(out),
      false,
      `${kind}: ${out}`
    );
    assert.match(out, /[Dd]o not install it/u, kind);
    assert.match(out, /npm/u, kind);
  }
});

// Catches: the question coming back in every session after the person said no.
test("ad.ts bun no is remembered: later sessions do not ask, and use npm", () => {
  const home = tmp();
  const extra = where(tmp());
  assert.match(load(home, extra), /ask the person/iu);
  const r = ad(["bun", "no"], { home, cwd: repo, extra });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(path.join(home, ".claude", "agenticdaddy", "no-bun")));
  const out = load(home, extra);
  assert.equal(/ask the person|bun\.com\/install/iu.test(out), false, out);
  assert.match(out, /said no/u);
  assert.match(out, /npm/u);
  // And a bot is told the same, not "nobody is here to ask".
  assert.match(load(home, { ...extra, AGENTICDADDY_KIND: "bot" }), /said no/u);
});

test("ad.ts bun ask forgets the no", () => {
  const home = tmp();
  const extra = where(tmp());
  ad(["bun", "no"], { home, cwd: repo, extra });
  const r = ad(["bun", "ask"], { home, cwd: repo, extra });
  assert.equal(r.status, 0, r.stderr);
  assert.match(load(home, extra), /ask the person/iu);
  // Asking twice is not an error.
  assert.equal(ad(["bun", "ask"], { home, cwd: repo, extra }).status, 0);
});

// Catches: a typo ("ad.ts bun nope") read as a recorded answer.
test("ad.ts bun with anything but no or ask exits 2 and stores nothing", () => {
  const home = tmp();
  for (const args of [["bun"], ["bun", "yes"], ["bun", "no", "thanks"]]) {
    const r = ad(args, { home, cwd: repo, extra: where(tmp()) });
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, /Usage: ad\.ts bun/u);
  }
  assert.equal(
    existsSync(path.join(home, ".claude", "agenticdaddy", "no-bun")),
    false
  );
});

// Catches: asking to install a second bun when bun's own installer already put one in ~/.bun/bin,
// which a hook's PATH does not hold until the shell profile is read again.
test("bun in ~/.bun/bin but not on PATH: no question, and the path is given", () => {
  const home = tmp();
  binWithBun(path.join(home, ".bun", "bin"));
  const out = load(home, { PATH: tmp() });
  assert.equal(
    /not installed|ask the person|bun\.com\/install/iu.test(out),
    false,
    out
  );
  assert.ok(out.includes(`${path.join(home, ".bun", "bin", "bun")}`), out);
  assert.match(out, /not on PATH/u);
});

test("bun under BUN_INSTALL but not on PATH is found too", () => {
  const custom = tmp();
  binWithBun(path.join(custom, "bin"));
  const out = load(tmp(), where(tmp(), { BUN_INSTALL: custom }));
  assert.ok(out.includes(path.join(custom, "bin", "bun")), out);
  assert.equal(/not installed/u.test(out), false);
});

// Catches: a folder named bun, or an empty PATH entry, read as bun being installed.
test("a folder named bun on PATH is not bun", () => {
  const dir = tmp();
  write(path.join(dir, "bun", "keep"), "");
  assert.match(load(tmp(), where(`:${dir}`)), /bun is not installed/u);
});

// Catches: every compaction printing the question again.
test("after compaction nothing about bun or the stack is printed", () => {
  const out = load(tmp(), where(tmp()), "compact");
  assert.equal(/bun|React/u.test(out), false, out);
});

// Catches: a long record pushing the question out of the cap.
test("the question survives a long last record, inside the cap", () => {
  const home = tmp();
  const extra = where(tmp());
  load(home, extra);
  const project = path.basename(repo);
  const text = buildRecord({
    session: "earlier",
    kind: "attended",
    project,
    worktree: repo,
    branch: "main",
    start: "2026-12-09T10:00:00.000Z",
    end: "2026-12-09T11:00:00.000Z",
    prompts: Array.from({ length: 40 }, (_, i) => `${i} ${"p".repeat(198)}`),
    lastMessage: "m".repeat(1000),
  });
  write(
    path.join(
      home,
      ".claude",
      "agenticdaddy",
      "sessions",
      project,
      "2026-12-09-earlier.md"
    ),
    text
  );
  const out = load(home, extra);
  assert.ok(out.length <= 6000, `${out.length}`);
  assert.ok(out.includes(INSTALL));
  assert.match(out, /record trimmed/u);
});

// Catches: a hook or the CLI writing outside the home it was given.
test("the only thing bun no writes is the marker under the given home", () => {
  const home = tmp();
  ad(["bun", "no"], { home, cwd: repo, extra: where(tmp()) });
  assert.deepEqual(readdirSync(path.join(home, ".claude", "agenticdaddy")), [
    "no-bun",
  ]);
});

// Catches: one PATH folder this user may not search (EACCES) throwing in the lookup, so the
// dispatcher drops the whole session-start text: rules, verbs and record.
test(
  "a PATH folder that cannot be searched is skipped, and the rest of PATH is still looked in",
  { skip: process.getuid?.() === 0 },
  () => {
    const locked = tmp();
    chmodSync(locked, 0o000);
    try {
      const found = load(tmp(), where(`${locked}:${binWithBun()}`));
      assert.match(found, /agenticDaddy working rules:/u);
      assert.equal(/not installed/u.test(found), false, found);
      const missing = load(tmp(), where(locked));
      assert.match(missing, /agenticDaddy working rules:/u);
      assert.match(missing, /bun is not installed/u);
    } finally {
      chmodSync(locked, 0o700);
    }
  }
);
