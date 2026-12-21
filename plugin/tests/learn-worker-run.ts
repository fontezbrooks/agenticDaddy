// The stub, the runner and the readers that learn-worker.test.ts, learn-worker-2.test.ts and
// learn-worker-3.test.ts share. Moved here, as they were, when the tests were split in three.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, appendFileSync } from "node:fs";
import nodePath from "node:path";

import { readLearn } from "../hooks/lib/learn-state.ts";
import { tmp, write, env, must, PLUGIN } from "./helpers.ts";
import type { Vars } from "./helpers.ts";
import { user, says, bash, debugging, lines } from "./stretches.ts";

export const WORKER = nodePath.join(PLUGIN, "hooks", "learn-worker.ts");

export const STUB = nodePath.join(
  import.meta.dirname,
  "fixtures",
  "claude-stubs",
  "reply.mjs"
);

export const SESSION = "worker-session-1";

export type Fields = Readonly<Record<string, unknown>>;

// What the stub records of each call (fixtures/claude-stubs/reply.mjs).
export interface Call {
  readonly args: readonly string[];
  readonly stdin: string;
}

export const root = (home: string) =>
  nodePath.join(home, ".claude", "agenticdaddy");

export const skills = (home: string) =>
  nodePath.join(home, ".claude", "skills");

export const PATTERN = {
  skip: false,
  title: "Dates built in local time shift by a day",
  context:
    "Tests that compare calendar dates on machines in different time zones.",
  name: "date-in-utc",
  description:
    "Use when a date test fails only near midnight. Build the date in UTC.",
  scope: "global",
  problem:
    "A test that builds a date in local time fails for a few hours a day.",
  solution: "Build the date with Date.UTC and compare ZANZIBARWORD strings.",
  example: "",
  when_to_use: "A date assertion is off by one day on some machines.",
  updates: "",
};

// What the second look returns for a pattern it would keep as it is.
export const VERDICT = {
  verdict: "save",
  reason: "VERDICTWORD unique and specific.",
  overlap_skill: "",
  overlap_memory: "",
  safe: true,
  reusable: true,
  specific: true,
  absorb_into: "",
  addition: "",
};

export const SECOND_COST = 0.02;

export const second = (verdict: Fields = {}, more: Fields = {}) =>
  reply({ ...VERDICT, ...verdict }, { total_cost_usd: SECOND_COST, ...more });

// What `claude -p --output-format json` prints (plan, spike S3): the result under structured_output, the cost beside it.
export const reply = (structured: Fields | null, more: Fields = {}) =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    total_cost_usd: 0.1112,
    ...(structured ? { structured_output: structured } : {}),
    ...more,
  });

// A transcript with a typed prompt, a tool call whose output holds OUTPUTWORD, and a stretch of debugging.
export const file = (records: readonly unknown[]) =>
  write(nodePath.join(tmp("ad-tr-"), "transcript.jsonl"), lines(records));

export const transcript = () =>
  file([
    user(`Prompt 0: ${"p".repeat(400)}`),
    says("Reply 0."),
    ...bash("npm test", "OUTPUTWORD from the tool"),
    ...debugging(),
  ]);

// More of it at the end of a transcript: a stretch the next run has not read.
export const more = (path: string) => {
  appendFileSync(
    path,
    lines([user(`Later 0: ${"q".repeat(400)}`), ...debugging()])
  );
  return path;
};

export const eventFields = (name: string) => {
  if (name === "PreCompact") {
    return { trigger: "manual" };
  }
  if (name === "SessionEnd") {
    return { reason: "other" };
  }
  return {};
};

export const event = (name: string, path: string, cwd = "/Users/dev/proj") => ({
  session_id: SESSION,
  transcript_path: path,
  cwd,
  hook_event_name: name,
  ...eventFields(name),
});

// A stub's settings: what it prints, its exit code, how long it sleeps, and the file it records
// each call in. `second` and `exit2` are for the run's second call, the second look.
export interface StubOptions {
  readonly stdout?: string;
  readonly exit?: number;
  readonly sleep?: number;
  readonly second?: string;
  readonly exit2?: number;
}

export const stub = (o: StubOptions = {}) => {
  const calls = nodePath.join(tmp("ad-calls-"), "calls.jsonl");
  return {
    calls,
    extra: {
      AGENTICDADDY_CLAUDE: STUB,
      AGENTICDADDY_MEMORY: "files",
      STUB_CALLS: calls,
      STUB_STDOUT: o.stdout ?? reply(PATTERN),
      STUB_EXIT: String(o.exit ?? 0),
      STUB_SLEEP_MS: String(o.sleep ?? 0),
      STUB_STDOUT_2: o.second ?? second(),
      STUB_EXIT_2: String(o.exit2 ?? 0),
    },
  };
};

export const run = (home: string, ev: unknown, extra: Vars = {}) => {
  const r = spawnSync(process.execPath, [WORKER, JSON.stringify(ev)], {
    env: env(home, { AGENTICDADDY_LEARN_WAIT_MS: "0", ...extra }),
    encoding: "utf-8",
    cwd: home,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

// What each run came to. The line a run writes before its first paid call has no result yet.
export const log = (home: string) =>
  existsSync(nodePath.join(root(home), "learn.log"))
    ? readFileSync(nodePath.join(root(home), "learn.log"), "utf-8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .filter((line) => line.result !== "started")
    : [];

export const calls = (callsFile: string) =>
  existsSync(callsFile)
    ? readFileSync(callsFile, "utf-8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];

export const marker = (home: string) =>
  readLearn(SESSION, { HOME: home }).offset;

export const lock = (home: string) =>
  nodePath.join(root(home), "state", `${SESSION}.learn.lock`);

export const learnedNames = (home: string) =>
  existsSync(skills(home)) ? readdirSync(skills(home)) : [];

export const text = (home: string, name = "learned-date-in-utc") =>
  readFileSync(nodePath.join(skills(home), name, "SKILL.md"), "utf-8");

export const outcome = (home: string) =>
  log(home).map((line) => [line.result, line.name, line.detail]);

export const system = (call: Call) =>
  must(call.args[call.args.indexOf("--system-prompt") + 1], "a system prompt");

export const handWritten = (
  home: string,
  name: string,
  description: string,
  body = "# Mine\n"
) =>
  write(
    nodePath.join(skills(home), name, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n${body}`
  );

export const SAME =
  "Use when a date test fails near midnight, build the date in UTC";

// The four things that must hold when the run itself fails: nothing written, a log line, no lock, the marker where it was.
export const failedRun = (
  home: string,
  s: ReturnType<typeof stub>,
  detail: RegExp,
  made = 1
) => {
  assert.deepEqual(learnedNames(home), []);
  const logged = log(home);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].result, "failed");
  assert.match(logged[0].detail, detail);
  assert.equal(existsSync(lock(home)), false);
  // the next run reads this stretch again
  assert.equal(marker(home), 0);
  assert.equal(calls(s.calls).length, made);
};
