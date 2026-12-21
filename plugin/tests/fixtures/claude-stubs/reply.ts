#!/usr/bin/env node
// Stands in for `claude` in a test that wants a reply. Settings, all from the environment:
//   STUB_CALLS     a file. Each call adds one JSON line: its arguments, its standard input, its folder and three variables.
//   STUB_SLEEP_MS  how long to wait before it answers.
//   STUB_STDOUT    what it prints.
//   STUB_EXIT      its exit code.
//   STUB_STDOUT_2, STUB_EXIT_2   the same two for a second look: a call whose standard input starts with its tag.
import { appendFileSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const {
  STUB_CALLS,
  STUB_SLEEP_MS = "0",
  STUB_STDOUT = "",
  STUB_EXIT = "0",
  AGENTICDADDY,
  ECC_HOOKS_ENABLED,
  ECC_SKIP_LLM_SUMMARY,
} = process.env;
const stdin = readFileSync(0, "utf-8");
const isSecond = stdin.startsWith("<draft-and-overlap-");
if (STUB_CALLS) {
  appendFileSync(
    STUB_CALLS,
    `${JSON.stringify({ args: process.argv.slice(2), stdin, cwd: process.cwd(), env: { AGENTICDADDY, ECC_HOOKS_ENABLED, ECC_SKIP_LLM_SUMMARY } })}\n`
  );
}
await sleep(Number(STUB_SLEEP_MS));
process.stdout.write(
  isSecond ? (process.env.STUB_STDOUT_2 ?? STUB_STDOUT) : STUB_STDOUT
);
process.exit(
  Number(isSecond ? (process.env.STUB_EXIT_2 ?? STUB_EXIT) : STUB_EXIT)
);
