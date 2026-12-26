#!/usr/bin/env node
// Stands in for `claude` in a test that wants a reply that depends on what it was sent. Settings,
// all from the environment:
//   STUB_CALLS     a file. Each call adds one JSON line: its arguments, its standard input, its folder and three variables.
//   STUB_BY_INPUT  a JSON list of [text, reply]: the first reply whose text is in standard input is printed.
//                  A text of parts joined by " && " matches when every part is there.
//   STUB_MATCH_ARGS  when set, the arguments are searched too, so a reply can depend on the system prompt.
//   STUB_STDOUT    what it prints when no text matches.
//   STUB_EXIT      its exit code.
//   STUB_SLEEP_MS  how long to wait before it answers.
//   STUB_AGE_FILE  a file. Each call records its age in ms in the call's line, then makes it 11 minutes
//                  old: a lock its caller does not renew goes stale before the next call.
import { appendFileSync, readFileSync, statSync, utimesSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const {
  STUB_CALLS,
  STUB_BY_INPUT = "[]",
  STUB_STDOUT = "",
  STUB_EXIT = "0",
  STUB_SLEEP_MS = "0",
  STUB_MATCH_ARGS,
  STUB_AGE_FILE,
  AGENTICDADDY,
  ECC_HOOKS_ENABLED,
  ECC_SKIP_LLM_SUMMARY,
} = process.env;
const stdin = readFileSync(0, "utf-8");
const ELEVEN_MINUTES_MS = 11 * 60_000;
const ageOf = (file: string | undefined): number | null => {
  const made = file ? statSync(file, { throwIfNoEntry: false }) : undefined;
  return made ? Date.now() - made.mtimeMs : null;
};
const age = ageOf(STUB_AGE_FILE);
if (STUB_AGE_FILE && age !== null) {
  const old = new Date(Date.now() - ELEVEN_MINUTES_MS);
  utimesSync(STUB_AGE_FILE, old, old);
}
if (STUB_CALLS) {
  appendFileSync(
    STUB_CALLS,
    `${JSON.stringify({ args: process.argv.slice(2), stdin, cwd: process.cwd(), age, env: { AGENTICDADDY, ECC_HOOKS_ENABLED, ECC_SKIP_LLM_SUMMARY } })}\n`
  );
}
const replies: [string, string][] = JSON.parse(STUB_BY_INPUT);
const haystack = STUB_MATCH_ARGS
  ? `${stdin}\n${process.argv.slice(2).join("\n")}`
  : stdin;
const match = replies.find(([text]) =>
  text.split(" && ").every((part) => haystack.includes(part))
);
await sleep(Number(STUB_SLEEP_MS));
process.stdout.write(match ? match[1] : STUB_STDOUT);
process.exit(Number(STUB_EXIT));
