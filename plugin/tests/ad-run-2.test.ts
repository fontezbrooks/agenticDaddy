// Tests for `ad.ts red`: it counts only a test that ran and failed (plugin spec 6.7). Part 2 of
// ad-run.test.ts, split from it by moving whole tests.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { plan, read, run } from "./ad-run-run.ts";
import {
  ad,
  body,
  task,
  plansDir,
  gitRepo,
  tmp,
  write,
  readState,
  must,
} from "./helpers.ts";

// --- phase 7: red counts only a test that ran and failed ---

// A repo with these files, and red run on a check in it. Returns the result, the plan's text and its text before.
const redOn = (
  check: string,
  files: Readonly<Record<string, string>> = {},
  catches = "the dash between words going missing"
) => {
  const home = tmp();
  const own = gitRepo();
  for (const [name, text] of Object.entries(files)) {
    write(path.join(own, name), text);
  }
  assert.equal(
    ad(["plan", "new", "--size", "small"], {
      home,
      cwd: own,
      input: body([task(1, { test: "new", catches, check })]),
    }).status,
    0
  );
  const dir = plansDir(home, path.basename(own));
  const file = path.join(dir, must(readdirSync(dir)[0], "readdirSync(dir)[0]"));
  const before = read(file);
  return { ...run(home, ["red", "T1"], own), before, after: read(file) };
};

// What redOn gives back.
type Red = ReturnType<typeof redOn>;

const refused = (r: Red, why: RegExp, what: string) => {
  assert.equal(r.status, 1, `${what}: ${r.stdout}${r.stderr}`);
  assert.match(r.stderr, why, what);
  assert.match(r.stderr, /nothing is recorded for T1/u, what);
  assert.equal(r.after, r.before, what);
};

const SLUG = "export const slug = (text) => text;\n";

const test1 = (line: string, text: string) =>
  `import test from 'node:test';\nimport assert from 'node:assert/strict';\n${line}\n${text}\n`;

const ASSERTS =
  "test('slug puts a dash between words', () => assert.equal(slug('a b'), 'a-b'));";

// Catches: "command not found" kept as proof that a test failed first. Proven on main, pull request 15.
test("red refuses a command that is not found (127) and one that can't be run (126)", () => {
  refused(
    redOn("no-such-runner --test"),
    /was not found \(exit 127\).*no-such-runner/u,
    "127"
  );
  // dash exits 2
  refused(
    redOn("sh tests/missing.sh"),
    /was not found \(exit 127\)|without running the test: sh: 0: cannot open/u,
    "a script that is not there"
  );
  refused(redOn("./src/a.ts"), /can't be run \(exit 126\).*a\.ts/u, "126");
  // The last command's exit code hides the first one's.
  refused(
    redOn("no-such-runner; exit 1"),
    /without running the test.*no-such-runner/u,
    "127, then exit 1"
  );
});

// What a node test that never ran looks like: no such file, a module or an export that is not
// there, a file that does not parse. One test per kind, so that one that fails hides no other.
const NEVER_RAN_FILE = "test/slug.test.mjs";
const NEVER_RAN = [
  ["no test file", `node --test ${NEVER_RAN_FILE}`, {}],
  ["no script", "node test/slug.mjs", {}],
  [
    "no module",
    `node --test ${NEVER_RAN_FILE}`,
    {
      [NEVER_RAN_FILE]: test1(
        "import { slug } from '../src/slug.mjs';",
        ASSERTS
      ),
    },
  ],
  [
    "no export",
    `node --test ${NEVER_RAN_FILE}`,
    {
      [NEVER_RAN_FILE]: test1(
        "import { slug } from '../src/slug.mjs';",
        ASSERTS
      ),
      "src/slug.mjs": "export const other = 1;\n",
    },
  ],
  [
    "does not parse",
    `node --test ${NEVER_RAN_FILE}`,
    {
      [NEVER_RAN_FILE]: test1(
        "import { slug } from '../src/slug.mjs';",
        'test("slug", () => {'
      ),
      "src/slug.mjs": SLUG,
    },
  ],
  // Node 20 and 22 print TAP when nobody watches: what the test file itself wrote stands behind "# ".
  [
    "no module, in TAP",
    `node --test --test-reporter=tap ${NEVER_RAN_FILE}`,
    {
      [NEVER_RAN_FILE]: test1(
        "import { slug } from '../src/slug.mjs';",
        ASSERTS
      ),
    },
  ],
  [
    "no export, in TAP",
    `node --test --test-reporter=tap ${NEVER_RAN_FILE}`,
    {
      [NEVER_RAN_FILE]: test1(
        "import { slug } from '../src/slug.mjs';",
        ASSERTS
      ),
      "src/slug.mjs": "export const other = 1;\n",
    },
  ],
  [
    "does not parse, in TAP",
    `node --test --test-reporter=tap ${NEVER_RAN_FILE}`,
    {
      [NEVER_RAN_FILE]: test1(
        "import { slug } from '../src/slug.mjs';",
        'test("slug", () => {'
      ),
      "src/slug.mjs": SLUG,
    },
  ],
  [
    "a package that is not there",
    "node check.mjs",
    { "check.mjs": "import 'package-that-is-gone';\n" },
  ],
  [
    "a CommonJS module that is not there",
    "node check.cjs",
    { "check.cjs": "const { slug } = require('./src/slug.cjs');\nslug();\n" },
  ],
  [
    "a script that does not parse",
    "node check.mjs",
    { "check.mjs": "const a = ;\n" },
  ],
  [
    "a CommonJS script that does not parse",
    "node check.cjs",
    { "check.cjs": "const a = ;\n" },
  ],
  ["no such npm script", "npm run unit", { "package.json": "{}" }],
] as const;
for (const [what, check, files] of NEVER_RAN) {
  test(`red refuses a node test that never ran: ${what}`, () => {
    const r = redOn(check, files);
    refused(r, /exited \d+ without running the test: \S/u, what);
    assert.match(r.stderr, /does not exist yet, add it empty first/u, what);
  });
}

// F10 of the port spec. Catches: red reading only Node's message for a JavaScript file that does
// not parse, so that a TypeScript test file that does not parse (ERR_INVALID_TYPESCRIPT_SYNTAX), or
// that holds what type stripping can't take (ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX), counts as a test
// that ran and failed.
for (const [what, text] of [
  ["does not parse", 'test("slug", () => {'],
  ["holds an enum", 'enum Case { Lower }\ntest("slug", () => {});'],
] as const) {
  test(`F10: red refuses a .ts test file that ${what}`, () => {
    const t = "test/slug.test.ts";
    const r = redOn(`node --test ${t}`, {
      [t]: test1("import { slug } from '../src/slug.ts';", text),
      "src/slug.ts": "export const slug = (text: string): string => text;\n",
    });
    refused(
      r,
      /exited \d+ without running the test: SyntaxError \[ERR_(?:INVALID|UNSUPPORTED)_TYPESCRIPT_SYNTAX\]/u,
      `${what}, .ts`
    );
  });
}

// Catches: the rule above refusing a real failing test, so that the model can't get past red.
test("red records a test that ran and failed, also when the code it tests could not find a module or parse a text", () => {
  const t = "test/slug.test.mjs";
  const imports = "import { slug } from '../src/slug.mjs';";
  for (const [what, files] of [
    ["an assertion", { "src/slug.mjs": SLUG }],
    [
      "a function that is not there yet",
      { "src/slug.mjs": "export const slug = undefined;\n" },
    ],
    [
      "a module the code loads late",
      {
        "src/slug.mjs":
          "export const slug = async () => { await import('./plugin-that-is-gone.mjs'); };\n",
        [t]: test1(
          imports,
          "test('slug loads its plugin', async () => { await slug('a'); });"
        ),
      },
    ],
    [
      "a JSON text",
      { "src/slug.mjs": "export const slug = (text) => JSON.parse(text);\n" },
    ],
  ] as const) {
    for (const check of [
      `node --test ${t}`,
      `node --test --test-reporter=tap ${t}`,
    ]) {
      const r = redOn(check, { [t]: test1(imports, ASSERTS), ...files });
      assert.equal(r.status, 0, `${what}: ${r.stderr}`);
      assert.match(
        r.after,
        /^ {2}Red: \S+ exit 1 (?:✖|not ok 1 -) slug /mu,
        what
      );
    }
  }
  // A script with no runner: an uncaught SyntaxError from the code under test is the failure it was written to show.
  const parser =
    // oxlint-disable-next-line no-template-curly-in-string -- JavaScript text of a user's project, not a placeholder
    "export function parse(text) {\n  throw new SyntaxError(`Unexpected ${text}`);\n}\n";
  for (const [what, script] of [
    ["JSON.parse", "JSON.parse('{');\n"],
    [
      "a parser of their own",
      "import { parse } from './src/parse.mjs';\nparse('valid input');\n",
    ],
    ["new RegExp", "new RegExp('(');\n"],
    ["new Function", "new Function('}');\n"],
    [
      "vm.compileFunction",
      "import vm from 'node:vm';\nvm.compileFunction('}');\n",
    ],
  ] as const) {
    const r = redOn("node check.mjs", {
      "check.mjs": script,
      "src/parse.mjs": parser,
    });
    assert.equal(r.status, 0, `${what}: ${r.stderr}`);
    assert.match(r.after, /^ {2}Red: \S+ exit 1 .*SyntaxError/mu, what);
  }
  // The same for a module that the code looks for when it runs.
  const loaders = {
    "src/load.mjs":
      "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nexport const imported = () => import('./gone.mjs');\nexport const required = () => require('./gone.cjs');\n",
    "src/load.cjs":
      "exports.load = function load() { return require('./gone.cjs'); };\n",
  };
  for (const [file, script] of [
    [
      "import.mjs",
      "import { imported } from './src/load.mjs';\nawait imported();\n",
    ],
    [
      "require.mjs",
      "import { required } from './src/load.mjs';\nrequired();\n",
    ],
    ["require.cjs", "require('./src/load.cjs').load();\n"],
  ] as const) {
    const r = redOn(`node ${file}`, { [file]: script, ...loaders });
    assert.equal(r.status, 0, `${file}: ${r.stderr}`);
    assert.match(r.after, /^ {2}Red: \S+ exit 1 .*Cannot find module/mu, file);
  }
  for (const check of [
    "test -f out.txt",
    "grep -q dash src/a.ts",
    "exit 1",
    "exit 2",
    "exit 124",
  ]) {
    assert.equal(redOn(check).status, 0, check);
  }
});

// Catches: a python check that fails in the code it tests taken for one that never started, and the reverse.
test("red tells a python script that did not load from one whose code failed", () => {
  const plugin =
    "def load_plugin():\n    import plugin_that_is_gone\n    return plugin_that_is_gone\n\ndef parse(text):\n    return compile(text, 'x', 'exec')\n";
  for (const [what, script] of [
    [
      "a module it imports when it runs",
      "from load import load_plugin\nassert load_plugin()\n",
    ],
    [
      "a text that does not parse",
      "from load import parse\nassert parse('a b')\n",
    ],
    ["an assertion", "assert 1 == 2\n"],
  ] as const) {
    const r = redOn("python3 check.py", {
      "check.py": script,
      "load.py": plugin,
    });
    assert.equal(r.status, 0, `${what}: ${r.stderr}`);
  }
  for (const [what, script, files] of [
    ["no module", "import load_gone\n"],
    [
      "no module in the module it loads",
      "import outer\n",
      { "outer.py": "import load_gone\n" },
    ],
    ["no such name", "from load import slug\n"],
    ["does not parse", "assert (1 ==\n"],
    ["bad indent", "x = 1\n  y = 2\n"],
  ] as const) {
    refused(
      redOn("python3 check.py", {
        "check.py": script,
        "load.py": plugin,
        ...files,
      }),
      /without running the test: \w+Error: /u,
      what
    );
  }
});

// What each runner printed on this Mac on 2026-12-15 when no test ran, and its exit code.
const NO_TEST_RAN = [
  [
    "vitest, no file",
    1,
    "\n RUN  v5.1.2 /r\n\nNo test files found, exiting with code 1\n\nfilter: a.test.mjs\n",
  ],
  [
    "vitest, no module",
    1,
    " FAIL  a.test.mjs [ a.test.mjs ]\nError: Cannot find module '../src/nope.mjs' imported from /r/a.test.mjs\n Test Files  1 failed (1)\n      Tests  no tests\n",
  ],
  [
    "vitest, does not parse",
    1,
    " FAIL  a.test.mjs [ a.test.mjs ]\nSyntaxError: Unexpected token\n Test Files  1 failed (1)\n      Tests  no tests\n",
  ],
  [
    "jest, no file",
    1,
    "No tests found, exiting with code 1\nRun with `--passWithNoTests` to exit with code 0\n",
  ],
  [
    "jest, no module",
    1,
    "FAIL a.test.cjs\n  ● Test suite failed to run\n\n    Cannot find module '../src/nope.js' from 'a.test.cjs'\n\nTests:       0 total\n",
  ],
  [
    "playwright, no file",
    1,
    "Error: No tests found.\nMake sure that arguments are regular expressions matching test files.\n",
  ],
  [
    "pytest, no file",
    4,
    "ERROR: file or directory not found: py/missing.py\n\n\nno tests ran in 0.00s\n",
  ],
  [
    "pytest, none collected",
    5,
    "============ no tests ran in 0.00s ============\n",
  ],
  [
    "pytest, no module",
    2,
    "E   ModuleNotFoundError: No module named 'nope'\nERROR py/test_a.py\n!!!!!!!!! Interrupted: 1 error during collection !!!!!!!!!\n1 error in 0.04s\n",
  ],
  [
    "pytest is not installed",
    1,
    "/opt/homebrew/bin/python3.15: No module named pytest\n",
  ],
  [
    "unittest, no module",
    1,
    "ERROR: test_u (unittest.loader._FailedTest.test_u)\nImportError: Failed to import test module: test_u\nModuleNotFoundError: No module named 'nope'\n\nRan 1 test in 0.000s\n\nFAILED (errors=1)\n",
  ],
  ["unittest, none", 5, "Ran 0 tests in 0.000s\n\nNO TESTS RAN\n"],
  [
    "python, no file",
    2,
    "/x/MacOS/Python: can't open file '/r/missing.py': [Errno 2] No such file or directory\n",
  ],
  [
    "python, no module",
    1,
    "Traceback (most recent call last):\n  File \"/r/a.py\", line 1, in <module>\nModuleNotFoundError: No module named 'nope'\n",
  ],
  [
    "npm, no package.json",
    254,
    "npm error code ENOENT\nnpm error syscall open\n",
  ],
  [
    "bun, no file",
    1,
    'bun test v1.4.5 (a7733435c)\nThe following filters did not match any test files in --cwd="/r":\n zz\n',
  ],
  ["bun, no script", 1, 'error: Script not found "nope"\n'],
  ["make, no target", 2, "make: *** No rule to make target `nope'.  Stop.\n"],
  [
    "bun, no module",
    1,
    "error: Cannot find module './nope' from '/r/a.test.ts'\n",
  ],
  // Debian and Ubuntu: sh is dash.
  ["dash, no script", 2, "sh: 0: cannot open tests/missing.sh: No such file\n"],
  [
    "dash, does not parse",
    2,
    'sh: 2: Syntax error: end of file unexpected (expecting "then")\n',
  ],
  ["dash, not found and then exit 1", 1, "sh: 1: no-such-runner: not found\n"],
  [
    "shell, does not parse",
    2,
    "bash: -c: line 2: syntax error: unexpected end of file from `if' command on line 1\n",
  ],
] as const;

const printed = (
  text: string,
  exit: number
): [string, Record<string, string>] => [
  `cat out.txt; exit ${exit}`,
  { "out.txt": text },
];

test("red refuses what other runners print when no test ran", () => {
  for (const [what, exit, text] of NO_TEST_RAN) {
    refused(
      redOn(...printed(text, exit)),
      new RegExp(`exited ${exit} without running the test`, "u"),
      what
    );
  }
});

test("red records what other runners print when a test ran and failed", () => {
  for (const [what, exit, text] of [
    [
      "vitest",
      1,
      " FAIL  a.test.mjs > slug puts a dash\nAssertionError: expected 'a b' to be 'a-b'\n Test Files  1 failed (1)\n      Tests  1 failed (1)\n",
    ],
    [
      "vitest, a module missing in the test",
      1,
      " FAIL  a.test.mjs > slug loads its plugin\nError: Cannot find module './gone.mjs'\n Test Files  1 failed (1)\n      Tests  1 failed (1)\n",
    ],
    [
      "jest",
      1,
      'FAIL a.test.js\n  ● slug puts a dash\n\n    Expected: "a-b"\n    Received: "a b"\n\nTests:       1 failed, 1 total\n',
    ],
    [
      "pytest",
      1,
      "E       AssertionError: assert 'a b' == 'a-b'\nFAILED py/test_a.py::test_a - AssertionError\n1 failed in 0.02s\n",
    ],
    [
      "pytest, a module missing in the test",
      1,
      "E       ModuleNotFoundError: No module named 'nope'\nFAILED py/test_a.py::test_a - ModuleNotFoundError\n1 failed in 0.02s\n",
    ],
    [
      "unittest, a module missing in the test",
      1,
      "ERROR: test_a (test_a.T.test_a)\nTraceback (most recent call last):\n  File \"/r/test_a.py\", line 4, in test_a\n    import nope\nModuleNotFoundError: No module named 'nope'\n\nRan 1 test in 0.001s\n\nFAILED (errors=1)\n",
    ],
    [
      "npm test",
      1,
      "not ok 1 - slug puts a dash\nnpm error Lifecycle script `test` failed with error:\nnpm error code 1\n",
    ],
  ] as const) {
    assert.equal(redOn(...printed(text, exit)).status, 0, what);
  }
});

// Catches: a run that somebody or the Bash tool's timeout stopped, kept as a failing test.
test("red refuses a run that was stopped from outside", () => {
  for (const [signal, exit] of [
    ["INT", 130],
    ["KILL", 137],
    ["TERM", 143],
  ] as const) {
    refused(
      redOn(`sh -c 'kill -${signal} $$'; exit $?`),
      new RegExp(`was stopped before it finished \\(exit ${exit}\\)`, "u"),
      signal
    );
  }
});

// Catches: a test that fails for another reason than the one it was written for, with nobody looking.
test("red prints the failing lines beside what the test should catch, masked, and keeps the first in the plan", () => {
  const noise = Array.from({ length: 40 }, (_, i) => `✔ other ${i}`).join("\n");
  const r = redOn(
    ...printed(
      `${noise}\n✖ slug puts a dash (1ms)\nℹ fail 1\n  AssertionError: Expected values to be strictly equal:\n  + 'a b'\n  - 'a-b'\n      at x (y.mjs:1:1)\n  token ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 error\n${noise}\n`,
      1
    )
  );
  assert.equal(r.status, 0, r.stderr);
  const said = r.stdout.slice(r.stdout.indexOf("Red recorded"));
  assert.ok(
    said.includes(
      "What failed:\n  ✖ slug puts a dash (1ms)\n  AssertionError: Expected values to be strictly equal:\n  + 'a b'\n  - 'a-b'\n  token [masked] error\nCatches: the dash between words going missing\n"
    ),
    said
  );
  assert.match(said, /ad\.ts done T1/u);
  assert.match(r.after, /^ {2}Red: \S+ exit 1 ✖ slug puts a dash \(1ms\)$/mu);
});

test("with no line that looks like a failure, red prints the last lines", () => {
  const said = redOn('printf "one\\ntwo\\nthree\\n"; exit 1').stdout;
  assert.ok(
    said.includes("What failed:\n  one\n  two\n  three\nCatches: "),
    said
  );
  assert.ok(
    redOn("exit 3").stdout.includes(
      "What failed:\n  nothing was printed (exit 3)\n"
    )
  );
});

// Catches: the command of a task's check kept with its secret. The plan holds it as it was written, because it is run from there.
test("done runs the check as the plan has it, and masks its secret in the state and in `changed`", () => {
  const home = tmp();
  plan(home, [
    task(1, {
      check:
        "API_TOKEN=correcthorse sh -c 'test \"$API_TOKEN\" = correcthorse'",
    }),
  ]);
  const r = run(home, ["done", "T1"]);
  assert.equal(r.status, 0, r.stderr);
  const { command, exit } = readState(home).lastCheck;
  assert.equal(exit, 0);
  assert.ok(command.startsWith("API_TOKEN=[masked] sh -c "), command);
  assert.ok(
    run(home, ["changed"]).stdout.includes("API_TOKEN=[masked] sh -c ")
  );
});
