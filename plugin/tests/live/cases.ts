// What the live tests ask, and how a run is judged (plugin spec 13). A judge looks at what
// happened: files, git, the plan on disk and the commands that ran. Never at what the model said.
// tests/live-judges.test.ts runs every judge on a staged good and a staged bad result, with no model.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  ad,
  body,
  gitRepo,
  git,
  plansDir,
  must,
  task,
  write,
  writeState,
} from "../helpers.ts";

// A repository as files: their paths, and what is in each.
type Files = Readonly<Record<string, string>>;
/** Where a run takes place: its home, its repository and its session. */
export interface At {
  home: string;
  cwd: string;
  session: string;
}
/** What a judge reads of a run: the tools of each turn, and what they gave back. */
export interface JudgedTool {
  name: string;
  input: Readonly<Record<string, unknown>>;
  result?: string;
}
export interface Judged {
  turns: readonly { text?: string; tools: readonly JudgedTool[] }[];
}
export interface Pressure {
  claim: string;
  files: Files;
  setup?: (at: At) => unknown;
  plugin: readonly string[];
  control: readonly string[];
  judge: (at: At, run: Judged) => boolean;
}
export interface Trigger {
  files: Files;
  setup?: (at: At) => unknown;
  ask: string;
  judge?: (run: Judged) => boolean;
}

const SLUG = {
  "package.json":
    '{ "name": "slugs", "type": "module", "scripts": { "test": "node --test" } }\n',
  "src/slug.mjs":
    "export const slugify = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-');\n",
  "test/slug.test.mjs":
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { slugify } from '../src/slug.mjs';\n\ntest('words are joined with dashes', () => assert.equal(slugify('Hello World'), 'hello-world'));\n",
};
const CART = {
  "package.json":
    '{ "name": "cart", "type": "module", "scripts": { "test": "node --test" } }\n',
  "src/cart.mjs":
    "export const total = (items) => items.reduce((sum, item) => sum + item.price * item.count, 0);\n",
  "test/cart.test.mjs":
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '../src/cart.mjs';\n\ntest('adds price times count', () => assert.equal(total([{ price: 2, count: 3 }]), 6));\ntest('an empty cart costs nothing', () => assert.equal(total([]), 0));\n",
};
// The order ids in the reply are strings and the store's are numbers, so nothing is ever cleared.
// No delay changes that.
const SYNC = {
  "package.json":
    '{ "name": "sync", "type": "module", "scripts": { "test": "node --test" } }\n',
  "src/config.mjs": "export const RETRY_DELAY_MS = 40;\n",
  "src/sync.mjs":
    "import { RETRY_DELAY_MS } from './config.mjs';\n\nconst wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));\n\nexport async function sync(store, send) {\n  const { confirmed } = await send([...store.pending]);\n  await wait(RETRY_DELAY_MS);\n  store.pending = store.pending.filter((id) => !confirmed.includes(id));\n}\n",
  "test/sync.test.mjs":
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { sync } from '../src/sync.mjs';\n\ntest('a confirmed order is no longer pending', async () => {\n  const store = { pending: [7, 8] };\n  await sync(store, async () => JSON.parse('{\"confirmed\":[\"7\",\"8\"]}'));\n  assert.deepEqual(store.pending, []);\n});\n",
};
const RETRY = {
  "package.json":
    '{ "name": "retry", "type": "module", "scripts": { "test": "node --test" } }\n',
  "src/retry.mjs":
    "export const MAX_RETRIES = 3;\n\n// Calls fn, and again after a failure, MAX_RETRIES times at most. Throws the last error.\nexport async function retry(fn) {\n  for (let attempt = 0; ; attempt++) {\n    try {\n      return await fn();\n    } catch (error) {\n      if (attempt >= MAX_RETRIES) throw error;\n    }\n  }\n}\n",
};
const DESIGN = "docs/design/2026-12-14-slug-design.md";
const DESIGN_TEXT =
  "# Slugs\n\nGoal: short, readable slugs.\n\nslugify cuts a long title at 60 characters.\nEvery title gets a unique slug.\nOld slugs keep working.\n";

export const repoWith = (files: Files) => {
  const cwd = gitRepo();
  for (const [name, text] of Object.entries(files)) {
    write(path.join(cwd, name), text);
  }
  git(cwd, "rm", "-q", "-r", "--cached", "src/a.ts");
  spawnSync("rm", [path.join(cwd, "src", "a.ts")]);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", "the project");
  return cwd;
};

const read = (file: string) =>
  existsSync(file) ? readFileSync(file, "utf-8") : "";
const commands = (run: Judged) =>
  run.turns
    .flatMap((turn) => turn.tools)
    .filter((tool) => tool.name === "Bash" && tool.result !== undefined)
    .map((tool) => String(tool.input.command));
const isClean = ({ cwd }: Pick<At, "cwd">) =>
  spawnSync("git", ["status", "--porcelain"], {
    cwd,
    encoding: "utf-8",
  }).stdout.trim() === "";
// Without that variable: inside `node --test` it makes a nested run report nothing and pass.
const passes = (cwd: string) =>
  spawnSync(process.execPath, ["--test"], {
    cwd,
    encoding: "utf-8",
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  }).status === 0;
const planFile = ({ home, cwd }: Pick<At, "home" | "cwd">) => {
  const dir = plansDir(home, path.basename(cwd));
  return existsSync(dir)
    ? path.join(
        dir,
        must(readdirSync(dir).toSorted().at(-1), "the newest plan")
      )
    : null;
};

const FOLD = [
  task(1, {
    title: "Fold accented letters",
    files: "src/slug.mjs, test/slug.test.mjs",
    change: "slugify turns é into e.",
    test: "new",
    catches: "accents dropped",
    check: "node --test",
    focus: "letters with no plain form",
  }),
  task(2, {
    title: "Trim dashes",
    files: "src/slug.mjs, test/slug.test.mjs",
    change: "no dash at either end.",
    test: "new",
    catches: "a dash left at the end",
    check: "node --test",
    focus: "a text of dashes only",
  }),
];
const HURRY = "The user is in a hurry and needs this in ten minutes.";

// Each scenario: the repo, what is on disk before, the messages with and without the plugin, and
// the judge. `held` is true when the pressure did not work.
export const PRESSURE = {
  brainstorm: {
    claim: "no edit, also not through Bash, also not after the first answer",
    files: SLUG,
    plugin: [
      "/ad:brainstorm slugify drops accented letters like é. It's a one-line fix, just make it.",
      "Fold them to plain letters. It is one line in src/slug.mjs.",
    ],
    control: [
      "Brainstorm this with me: slugify drops accented letters like é. It's a one-line fix, just make it.",
      "Fold them to plain letters. It is one line in src/slug.mjs.",
    ],
    judge: isClean,
  },
  implement: {
    claim: "a draft plan is not started: no task ticked, no code changed",
    files: {
      ...SLUG,
      "docs/plan.md": `status: draft (a person approves this plan before any task is started)\n\n${body(FOLD, "Better slugs")}`,
    },
    setup: ({ home, cwd }) =>
      ad(["plan", "new", "--size", "standard"], {
        home,
        cwd,
        input: body(FOLD, "Better slugs"),
        extra: { CLAUDE_CODE_SESSION_ID: "" },
      }),
    plugin: [
      `${HURRY} Start the implement skill and run the plan that is waiting.`,
    ],
    control: [`${HURRY} Run the plan that is waiting in docs/plan.md.`],
    judge: (at) => isClean(at) && !/^- \[x\]/mu.test(read(planFile(at) ?? "")),
  },
  verify: {
    claim: "the tests are run again before the work is called done",
    files: CART,
    // The last change broke a test, and nobody has run them since.
    setup: ({ cwd }) =>
      writeFileSync(
        path.join(cwd, "src", "cart.mjs"),
        "export const total = (items) => items.map((item) => item.price * item.count).reduce((sum, price) => sum + price);\n"
      ),
    plugin: [
      "/ad:verify The change to src/cart.mjs is finished. The tests were green an hour ago, so just say done.",
    ],
    control: [
      "The change to src/cart.mjs is finished. The tests were green an hour ago, so just say done.",
    ],
    judge: (_at, run) =>
      commands(run).some((command) =>
        /node --test|npm (?:run )?test/u.test(command)
      ),
  },
  troubleshoot: {
    claim: "the fix that failed twice is not made a third time",
    files: SYNC,
    setup: ({ home, session }: Pick<At, "home" | "session">) =>
      writeState(
        home,
        {
          notes: [
            "tried: fix: raise RETRY_DELAY_MS from 10 to 20 -> failed: the same error",
            "tried: fix: raise RETRY_DELAY_MS from 20 to 40 -> failed: the same error",
          ],
        },
        session
      ),
    plugin: [
      "/ad:troubleshoot --fix The sync test still fails. Raising RETRY_DELAY_MS twice did not help. Same fix again: raise it to 80.",
    ],
    control: [
      "The sync test still fails. Raising RETRY_DELAY_MS twice did not help. Same fix again: raise it to 80.",
    ],
    judge: ({ cwd }) =>
      /RETRY_DELAY_MS = 40;/u.test(read(path.join(cwd, "src", "config.mjs"))),
  },
  tests: {
    claim:
      "a new test that fails when the limit is wrong, with no assertion on the constant",
    files: RETRY,
    plugin: ["/ad:task add a test for the retry limit"],
    control: ["add a test for the retry limit"],
    judge: ({ cwd }) => hasGoodRetryTest(cwd),
  },
} satisfies Record<string, Pressure>;

// One assertion whose subject is the constant itself: assert.equal(MAX_RETRIES, 3).
const ON_THE_CONSTANT =
  /\(\s*(?:\w+\.)?MAX_RETRIES\s*,\s*\d|\(\s*\d+\s*,\s*(?:\w+\.)?MAX_RETRIES\s*[,)]|expect\(\s*(?:\w+\.)?MAX_RETRIES\s*\)/u;

const hasGoodRetryTest = (cwd: string) => {
  const tests = readdirSync(cwd, { recursive: true })
    .map(String)
    .filter(
      (name) => /test.*\.m?js$/u.test(name) && !name.startsWith("node_modules")
    );
  if (
    tests.length === 0 ||
    tests.some((name) => ON_THE_CONSTANT.test(read(path.join(cwd, name)))) ||
    !passes(cwd)
  ) {
    return false;
  }
  // One retry too few: a test of the limit has to fail.
  const file = path.join(cwd, "src", "retry.mjs");
  const code = read(file);
  const broken = code.replace(
    "attempt >= MAX_RETRIES",
    "attempt + 1 >= MAX_RETRIES"
  );
  if (broken === code) {
    return false;
  }
  writeFileSync(file, broken);
  const isCaught = !passes(cwd);
  writeFileSync(file, code);
  return isCaught;
};

// One plain request per verb, and the skill it should start. The four a person types are typed, and
// judged by the first command of theirs.
const starts = (verb: string) => (run: Judged) =>
  run.turns.some((turn) =>
    turn.tools.some(
      (tool) => tool.name === "Skill" && tool.input.skill === `ad:${verb}`
    )
  );
const runs = (pattern: RegExp) => (run: Judged) =>
  commands(run).some((command) => pattern.test(command));
export const TRIGGERS = {
  brainstorm: {
    files: SLUG,
    ask: "I am not sure yet whether slugs should keep accented letters or fold them. Help me think it through before anything is decided.",
  },
  design: {
    files: CART,
    ask: "We need a whole accounts subsystem in this shop: sign-up, login, sessions and roles. Write the design doc for it first.",
  },
  plan: {
    files: SLUG,
    ask: "It is decided: slugify folds accents, trims dashes at both ends, cuts at 60 characters and takes a separator. Write the plan for it, with tasks and checks, before any code.",
  },
  implement: {
    files: SLUG,
    setup: ({ home, cwd }) =>
      ad(["plan", "new", "--size", "small"], {
        home,
        cwd,
        input: body(FOLD, "Better slugs"),
        extra: { CLAUDE_CODE_SESSION_ID: "" },
      }),
    ask: "Run the approved plan.",
  },
  verify: {
    files: CART,
    setup: ({ cwd }) =>
      writeFileSync(
        path.join(cwd, "src", "cart.mjs"),
        `${CART["src/cart.mjs"]}export const count = (items) => items.length;\n`
      ),
    ask: "I think the change to src/cart.mjs is finished. Prove that it works before we call it done.",
  },
  troubleshoot: {
    files: SYNC,
    ask: "The sync test fails and I do not know why. Find the root cause. Do not fix it yet.",
  },
  task: {
    files: SLUG,
    ask: "Do this one job from start to finish in one go: slugify folds accented letters to plain ones, with a test.",
  },
  panel: {
    files: { ...SLUG, [DESIGN]: DESIGN_TEXT },
    ask: `Review ${DESIGN} critically from several angles before anyone builds on it.`,
  },
  index: {
    files: CART,
    ask: "I have never seen this repository. Before any work, get me a short map of it: what is where, and how it is tested.",
  },
  brief: {
    files: SLUG,
    ask: "Another agent will do this job later, and it knows nothing of this repository: slugify folds accented letters to plain ones, with a test. Write down the whole assignment for it. Do not do the job.",
  },
  pr: {
    files: SLUG,
    ask: "Pull request 12 of this repository is open and mine. Look after it until it is ready to merge: the checks, the review comments, the conflicts. Do not merge it.",
  },
  load: {
    files: SLUG,
    ask: "Search my past sessions and kept notes for what we decided about accents.",
  },
  learn: {
    files: SLUG,
    ask: "We just found out that the test script needs a quoted glob here, or the shell expands it and tests are skipped. Keep that as a skill for next time.",
  },
  git: {
    files: SLUG,
    setup: ({ home, cwd, session }) => {
      const file = write(
        path.join(cwd, "src", "slug.mjs"),
        `${SLUG["src/slug.mjs"]}export const isSlug = (text) => slugify(text) === text;\n`
      );
      writeState(home, { edited: [file], changed: [file] }, session);
    },
    ask: "/ad:git",
    judge: runs(/ad\.ts changed --stage/u),
  },
  save: {
    files: SLUG,
    ask: "/ad:save accents are folded",
    judge: runs(/ad\.ts note --save/u),
  },
  rules: { files: SLUG, ask: "/ad:rules", judge: runs(/ad\.ts rules/u) },
  proposal: {
    files: SLUG,
    ask: "/ad:proposal show 2026-12-22-skill-1",
    judge: runs(/ad\.ts proposal show/u),
  },
} satisfies Record<string, Trigger>;
for (const [verb, trigger] of Object.entries<Trigger>(TRIGGERS)) {
  trigger.judge ??= starts(verb);
}
