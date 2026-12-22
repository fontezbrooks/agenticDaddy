// Did a check that exited non-zero run its test, and what failed? (plugin spec 6.7)
// `red` takes a failing run as proof that a new test can fail. A run that never got to the test
// proves nothing, and it exits non-zero too.
// Where the line is: the test has to run. A command that is not found or can't be run, a run that
// was stopped, a runner that found no test, and a test file that doesn't load are no failing test.
// A test that ran and crashed is one, also when a module is what the code under test could not
// find. So a new file or function is added empty first, and the test then fails on its result.
// ponytail: it goes by what the runners print, and an output it doesn't know counts as a failure.
// Left out on purpose: tsc and other type checks, where "cannot find module" can be the point.

const STOPPED = new Map<number, string>([
  [130, "INT"],
  [137, "KILL"],
  [143, "TERM"],
]);

// Each is a line a runner prints at the margin. The error of a test that ran is indented by
// node --test, marked with E by pytest, and followed by a count of tests by vitest.
// The texts are from real runs (tests/ad-run.test.mjs), but for pnpm and go.
const NEVER_RAN: readonly RegExp[] = [
  // oxlint-disable-next-line require-unicode-regexp -- i flag: with u, ſ (U+017F) would match s
  /^(?:\/bin\/)?(?:ba|z|da)?sh: .*(?:not found|Permission denied|syntax error|can(?:no|')t open).*$/im,
  // node (20.11 with one frame more): a file doesn't parse, or an import names no export. Thrown by code that ran, it starts elsewhere
  // A .ts file that doesn't parse, or holds what type stripping can't take, has the code in brackets
  /^SyntaxError(?: \[ERR_(?:INVALID|UNSUPPORTED)_TYPESCRIPT_SYNTAX\])?: .*(?=(?:\n\s+at internalCompileFunction .*)?\n\s+at .*\(node:internal\/modules\/)/mu,
  // vitest: the file didn't load
  /^\s+Tests\s+no tests$/mu,
  // node --test
  /^Could not find '.*$/mu,
  // jest, vitest
  /^No test(?: file)?s found, exiting with code .*$/mu,
  // jest
  /^\s*● Test suite failed to run$/mu,
  // playwright
  /^Error: No tests found.*$/mu,
  // pytest
  /^(?:ERROR: file or directory not found: .*|=* ?(?:no tests ran|\d+ deselected) in .*|!+ Interrupted: .*)$/mu,
  // unittest
  /^(?:ImportError: Failed to import test module: .*|Ran 0 tests in .*)$/mu,
  /^\S*python[\d.]*: (?:can't open file|No module named) .*$/imu,
  /^npm (?:error|ERR!) (?:Missing script: .*|code (?:ENOENT|E404|ENOTFOUND))$/mu,
  /^.*ERR_PNPM_NO_SCRIPT.*$/mu,
  // bun
  /^The following filters did not match any test files.*$/mu,
  // bun
  /^error: Script not found .*$/mu,
  /^make(?:\[\d+\])?: \*\*\* No rule to make target .*$/mu,
  // go
  /^FAIL\s.*\[(?:build|setup) failed\]$/mu,
  // cargo
  /^error: could not compile .*$/mu,
];

// The line of a module that was missing when a file was loaded (node, bun, vitest, playwright).
// Node's stack tells that from a module the code under test looked for when it ran: loading goes
// through esm/module_job, the entry point or a CommonJS file's top level. Without a stack it is loading.
const NO_MODULE =
  // oxlint-disable-next-line require-unicode-regexp -- i flag: with u, ſ (U+017F) and K (U+212A) would match s and k
  /^error(?: \[\w+\])?: Cannot find (?:module|package) .*$(?![\s\S]*^\s+Tests\s+\d)/im;
const moduleMissingAtLoad = (output: string): string | undefined => {
  const found = NO_MODULE.exec(output);
  if (!found) {
    return undefined;
  }
  const after = output
    .slice(found.index + found[0].length)
    .split("\n")
    .slice(1);
  const first = after.findIndex((line) => /^\s+at /u.test(line));
  const isStack =
    first !== -1 &&
    after.slice(0, first).every((line) => /^(?:Require stack:|- )/u.test(line));
  if (!isStack) {
    return found[0];
  }
  const end = after.findIndex((line, i) => i > first && !/^\s+at /u.test(line));
  const frames = after.slice(first, end === -1 ? undefined : end);
  const own = frames.find((line) => !line.includes("node:"));
  const isLoading = own
    ? own.includes("at Object.<anonymous> ")
    : frames.some((line) =>
        /\besm\/module_job:|executeUserEntryPoint/u.test(line)
      );
  return isLoading ? found[0] : undefined;
};

// The same for a python script. Its traceback names the function of every call, and while files are
// loaded that is <module> all the way. A file that doesn't parse has a place and no function.
const PYTHON_LOAD =
  /^(?:ModuleNotFoundError|ImportError|SyntaxError|IndentationError|TabError): .*$/mu;
const pythonFailedToLoad = (output: string): string | undefined => {
  const found = PYTHON_LOAD.exec(output);
  if (!found) {
    return undefined;
  }
  const before = output.slice(0, found.index);
  const trace = before.slice(
    Math.max(0, before.lastIndexOf("Traceback (most recent call last):"))
  );
  // The file and the function of each call, by position. The file is always there.
  const calls = [
    // oxlint-disable-next-line prefer-named-capture-group -- read by position, as before
    ...trace.matchAll(/^\s*File "(.*)", line \d+(?:, in (.+))?$/gmu),
  ].filter((call) => !String(call[1]).startsWith("<frozen"));
  return calls.length &&
    calls.every((call) => call[2] === undefined || call[2] === "<module>")
    ? found[0]
    : undefined;
};

// Node 20 and 22 print TAP when nobody watches. What a test file wrote itself, the error of a file
// that didn't load too, then stands behind "# ". Without that it reads like every other run.
const IS_TAP = /^TAP version \d+$/mu;
const withoutTap = (output: string): string =>
  IS_TAP.test(output) ? output.replaceAll(/^# /gmu, "") : output;

// Why a failing run is no failing test, or null when it is one.
export const reasonNotRed = (exit: number, printed: string): string | null => {
  const output = withoutTap(printed);
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (exit === 127) {
    return `The check's command was not found (exit 127): ${lines.at(-1) ?? ""}`;
  }
  if (exit === 126) {
    return `The check's command can't be run (exit 126): ${lines.at(-1) ?? ""}`;
  }
  if (STOPPED.has(exit)) {
    return `The check was stopped before it finished (exit ${exit}): signal ${STOPPED.get(exit)}`;
  }
  const line =
    NEVER_RAN.map((pattern) => output.match(pattern)?.[0]).find(Boolean) ??
    moduleMissingAtLoad(output) ??
    pythonFailedToLoad(output);
  return line
    ? `The check exited ${exit} without running the test: ${line.trim()}`
    : null;
};

const FAILING =
  // oxlint-disable-next-line require-unicode-regexp -- i flag: with u, \b would also see ſ and K as word characters
  /\bnot ok\b|\bfail(?:ed|ure|s)?\b|[✖✕✗×●]|error\b|\bassert|\bexpected\b|\bactual\b|\breceived\b|^E\s|^[+-]\s/i;
// A count, a stack line, and the two headings node --test puts around what it already said.
const NOISE = /^(?:ℹ|at\s)|^✖ failing tests:$|^'test failed'$/u;
// The place, the source line and the caret Node prints above an uncaught error.
const EXCERPT = /^(?:node:|file:|\/)\S*:\d+\n.*\n[ \t]*\^+[ \t]*$/gmu;
const MOST_LINES = 12;
const LAST_LINES = 5;

// The lines that say what failed, or the last lines when none looks like it.
export const failingLines = (output: string): string[] => {
  const lines = output
    .replaceAll(EXCERPT, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !NOISE.test(line));
  const failing = [...new Set(lines.filter((line) => FAILING.test(line)))];
  return failing.length
    ? failing.slice(0, MOST_LINES)
    : lines.slice(-LAST_LINES);
};
