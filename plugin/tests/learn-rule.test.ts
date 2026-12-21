import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, utimesSync } from "node:fs";
import nodePath from "node:path";
// Tests for the learn rule (Stop, PreCompact, SessionEnd), through the dispatcher (plan T7).
// These are the only tests that start the worker detached. Each one waits for the worker's
// line in learn.log, then shows that the process the lock named is gone. If it is not, the
// test kills it and fails. The stub stands in for `claude`: no test makes a paid call.
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { writeLearn } from "../hooks/lib/learn-state.ts";
import {
  tmp,
  write,
  dispatch,
  fixture,
  gitRepo,
  readState,
  writeState,
  must,
  SESSION,
} from "./helpers.ts";
import type { Run } from "./helpers.ts";
import {
  debugging,
  research,
  correction,
  accepted,
  plain,
  lines,
} from "./stretches.ts";

const STUB = nodePath.join(
  import.meta.dirname,
  "fixtures",
  "claude-stubs",
  "reply.mjs"
);
type Fields = Readonly<Record<string, unknown>>;

const root = (home: string) => nodePath.join(home, ".claude", "agenticdaddy");
const skills = (home: string) => nodePath.join(home, ".claude", "skills");
const lockFile = (home: string) =>
  nodePath.join(root(home), "state", `${SESSION}.learn.lock`);
const logFile = (home: string) => nodePath.join(root(home), "learn.log");
// What each run came to. The line a run writes before its first paid call has no result yet,
// and a file that was made a moment ago is still empty.
const log = (home: string) =>
  existsSync(logFile(home))
    ? readFileSync(logFile(home), "utf-8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
        .filter((line) => line.result !== "started")
    : [];
const calls = (file: string) =>
  existsSync(file) ? readFileSync(file, "utf-8").trim().split("\n").length : 0;

const PATTERN = {
  skip: false,
  title: "Dates built in local time",
  context: "Tests that compare dates.",
  name: "date-in-utc",
  description:
    "Use when a date test fails only near midnight. Build the date in UTC.",
  scope: "global",
  problem: "A date built in local time.",
  solution: "Build it in UTC.",
  example: "",
  when_to_use: "A date is off by one day.",
  updates: "",
};
const reply = (structured: Fields) =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    total_cost_usd: 0.11,
    structured_output: structured,
  });
const VERDICT = reply({
  verdict: "save",
  reason: "x",
  safe: true,
  reusable: true,
  specific: true,
});

// A stretch with a signal in it, unless the test names another.
const transcript = (records = debugging()) =>
  write(nodePath.join(tmp("ad-tr-"), "transcript.jsonl"), lines(records));

interface StubOptions {
  readonly stdout?: string;
  readonly exit?: number;
  readonly sleep?: number;
}
const stub = (o: StubOptions = {}) => {
  const file = nodePath.join(tmp("ad-calls-"), "calls.jsonl");
  return {
    file,
    extra: {
      AGENTICDADDY_CLAUDE: STUB,
      STUB_CALLS: file,
      STUB_STDOUT: o.stdout ?? reply(PATTERN),
      STUB_STDOUT_2: VERDICT,
      STUB_EXIT: String(o.exit ?? 0),
      STUB_SLEEP_MS: String(o.sleep ?? 0),
      AGENTICDADDY_LEARN_WAIT_MS: "0",
    },
  };
};

const compact = (path: string, more: Fields = {}) => ({
  ...fixture("PreCompact/manual.json"),
  session_id: SESSION,
  transcript_path: path,
  cwd: "/Users/dev/proj",
  ...more,
});
const end = (path: string, more: Fields = {}) => ({
  ...fixture("SessionEnd/end.json"),
  session_id: SESSION,
  transcript_path: path,
  cwd: "/Users/dev/proj",
  ...more,
});

const stop = (path: string, more: Fields = {}) => ({
  ...fixture("Stop/stop.json"),
  session_id: SESSION,
  transcript_path: path,
  cwd: "/Users/dev/proj",
  ...more,
});

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const until = async (condition: () => boolean, ms = 8000) => {
  // oxlint-disable-next-line no-await-in-loop -- polls the condition, one look after another
  for (const started = Date.now(); Date.now() - started < ms; await sleep(20)) {
    if (condition()) {
      return true;
    }
  }
  return condition();
};

// The worker's process id, read from the lock the rule made. Null when the worker already finished.
const workerPid = (home: string): number | null => {
  try {
    return JSON.parse(readFileSync(lockFile(home), "utf-8")).pid;
  } catch {
    return null;
  }
};

// Waits for the worker's log line, then shows the worker is gone and its lock with it.
const finished = async (home: string, pid: number | null, count = 1) => {
  const logged = await until(() => log(home).length >= count);
  const gone = await until(
    () => (pid === null || !isAlive(pid)) && !existsSync(lockFile(home)),
    3000
  );
  if (!gone && pid !== null) {
    try {
      // the worker leads its own process group
      process.kill(-pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
  assert.ok(logged, "the worker wrote no log line");
  assert.ok(
    gone,
    `the worker (${pid}) is still running, or its lock is still there`
  );
};

// --- through the dispatcher, with a worker ---

// Catches: a character on standard output, which Claude Code would use as instructions for the compaction summary.
test("a PreCompact event exits 0 with empty standard output and leaves a skill, with a stub that returns a pattern", async () => {
  const home = tmp();
  const s = stub({ sleep: 300 });
  const r = dispatch("PreCompact", compact(transcript()), home, s.extra);
  const pid = workerPid(home);
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
  // the lock names the worker, not the hook that is gone
  assert.equal(typeof pid, "number");
  await finished(home, pid);
  assert.deepEqual(readdirSync(skills(home)), ["learned-date-in-utc"]);
  assert.deepEqual(
    log(home).map((line) => [line.event, line.trigger, line.result, line.name]),
    [["PreCompact", "manual", "new", "learned-date-in-utc"]]
  );
});

// The helper waits for the dispatcher's output to close. A worker started with an inherited
// stream would keep it open until the stub is done, so this is the test that holds the
// "up to 10 seconds" rule of the hooks reference.
test("it returns before the stub finishes", async () => {
  const home = tmp();
  const s = stub({ sleep: 1500 });
  const started = Date.now();
  const r = dispatch("PreCompact", compact(transcript()), home, s.extra);
  const took = Date.now() - started;
  const pid = workerPid(home);
  assert.deepEqual([r.status, r.stdout], [0, ""]);
  assert.ok(
    took < 700,
    `the dispatcher took ${took} ms: it waited for the worker`
  );
  // the run is still going
  assert.equal(log(home).length, 0);
  assert.ok(isAlive(must(pid, "the worker's process id")));
  await finished(home, pid);
});

// Catches: a compaction that depends on how the learning run went.
test("with a stub that exits 1, and with a stub that returns a bad name, the dispatcher's result is the same: exit 0 and nothing printed", async () => {
  const cases: readonly (readonly [StubOptions, string])[] = [
    [{ exit: 1, sleep: 200 }, "failed"],
    [{ stdout: reply({ ...PATTERN, name: "../../x" }), sleep: 200 }, "refused"],
  ];
  for (const [settings, result] of cases) {
    const home = tmp();
    const r = dispatch(
      "PreCompact",
      compact(transcript()),
      home,
      stub(settings).extra
    );
    const pid = workerPid(home);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
    // oxlint-disable-next-line no-await-in-loop -- one worker at a time, as before: each must end before the next starts
    await finished(home, pid);
    assert.deepEqual(
      log(home).map((line) => line.result),
      [result]
    );
    assert.equal(existsSync(skills(home)), false);
  }
});

// Catches: two compactions close together both paying for a run over the same stretch.
test("a second PreCompact event while the first worker runs starts no second worker", async () => {
  const home = tmp();
  const s = stub({ sleep: 800 });
  const path = transcript();
  dispatch("PreCompact", compact(path), home, s.extra);
  const pid = workerPid(home);
  const second = dispatch("PreCompact", compact(path), home, s.extra);
  assert.deepEqual([second.status, second.stdout], [0, ""]);
  // the first worker's lock, untouched
  assert.equal(workerPid(home), pid);
  await finished(home, pid);
  // time for a second worker to show itself, if one had been started
  await sleep(300);
  // one worker's two calls: the run and its second look
  assert.equal(calls(s.file), 2);
  assert.equal(log(home).length, 1);
});

test("a SessionEnd event in an attended session starts the worker, and the worker finds no signal", async () => {
  const home = tmp();
  writeState(home, { kind: "attended" });
  const s = stub();
  const r = dispatch("SessionEnd", end(transcript(plain())), home, s.extra);
  const pid = workerPid(home);
  assert.deepEqual([r.status, r.stdout], [0, ""]);
  await finished(home, pid);
  assert.deepEqual(
    log(home).map((line) => [line.event, line.trigger, line.result]),
    [["SessionEnd", "other", "quiet"]]
    // no call
  );
  assert.equal(calls(s.file), 0);
});

test("a bot session's end starts the worker too", async () => {
  const home = tmp();
  writeState(home, { kind: "bot" });
  dispatch("SessionEnd", end(transcript(plain())), home, stub().extra);
  await finished(home, workerPid(home));
  assert.equal(log(home).length, 1);
});

test("a lock ten minutes old is taken over, and one a minute old is not", async () => {
  const home = tmp();
  const lock = write(lockFile(home), '{"pid":999999}');
  const minuteAgo = new Date(Date.now() - 60 * 1000);
  utimesSync(lock, minuteAgo, minuteAgo);
  dispatch("PreCompact", compact(transcript()), home, stub().extra);
  assert.equal(readFileSync(lock, "utf-8"), '{"pid":999999}');
  await sleep(200);
  assert.equal(log(home).length, 0);

  const old = new Date(Date.now() - 11 * 60 * 1000);
  utimesSync(lock, old, old);
  dispatch(
    "PreCompact",
    compact(transcript()),
    home,
    stub({ sleep: 200 }).extra
  );
  const pid = workerPid(home);
  assert.notEqual(pid, 999_999);
  await finished(home, pid);
  assert.deepEqual(
    log(home).map((line) => line.result),
    ["new"]
  );
});

// --- at a Stop: the trigger for a session that stays open ---

// Catches: learning that waits for an end that never comes, in a session that is open for days.
test("a Stop after debugging, research or an answered correction starts the worker, and prints nothing", async () => {
  for (const [signal, records] of Object.entries({
    debugging: debugging(),
    research: research(),
    correction: [...correction(), ...accepted()],
  })) {
    const home = tmp();
    writeState(home, { kind: "attended" });
    const r = dispatch(
      ["Stop", "save", "learn"],
      stop(transcript(records)),
      home,
      stub({ sleep: 200 }).extra
    );
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
    // oxlint-disable-next-line no-await-in-loop -- one worker at a time, as before: each must end before the next starts
    await finished(home, workerPid(home));
    assert.deepEqual(
      log(home).map((line) => [line.event, line.result, line.signals]),
      [["Stop", "new", [signal]]]
    );
  }
});

// --- without a worker: the rule returns before it starts one ---

// After the dispatcher returns there is no lock, because the rule makes the lock before it
// starts the worker. A short wait then shows that no log line arrives either.
const startedNothing = async (home: string, r: Run) => {
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
  assert.equal(existsSync(lockFile(home)), false);
  await sleep(250);
  assert.equal(existsSync(logFile(home)), false);
  assert.equal(existsSync(skills(home)), false);
};

// Catches: a model call for each of the thousands of headless runs.
test("a SessionEnd event in a headless session starts no process", async () => {
  const home = tmp();
  writeState(home, { kind: "headless" });
  await startedNothing(
    home,
    dispatch("SessionEnd", end(transcript()), home, stub().extra)
  );
  // With no kind in the state, the environment decides: this one is `claude -p`.
  const fresh = tmp();
  await startedNothing(
    fresh,
    dispatch("SessionEnd", end(transcript()), fresh, {
      ...stub().extra,
      CLAUDE_CODE_ENTRYPOINT: "sdk-cli",
    })
  );
});

// Catches: a process for every turn of every session, and a log line for each.
test("a Stop with no signal, one while the person still corrects, and one that was read already start no process", async () => {
  for (const records of [plain(), correction()]) {
    const home = tmp();
    writeState(home, { kind: "attended" });
    // oxlint-disable-next-line no-await-in-loop -- the cases run one after another, as before
    await startedNothing(
      home,
      dispatch(
        ["Stop", "save", "learn"],
        stop(transcript(records)),
        home,
        stub().extra
      )
    );
  }
  const home = tmp();
  writeState(home, { kind: "attended" });
  const path = transcript();
  writeLearn(
    SESSION,
    { offset: readFileSync(path).length, written: [], tries: 0 },
    { HOME: home }
  );
  await startedNothing(
    home,
    dispatch(["Stop", "save", "learn"], stop(path), home, stub().extra)
  );
});

test("a Stop in a headless session, and one past a limit, start no process and write no log line", async () => {
  const headless = tmp();
  writeState(headless, { kind: "headless" });
  await startedNothing(
    headless,
    dispatch(
      ["Stop", "save", "learn"],
      stop(transcript()),
      headless,
      stub().extra
    )
  );
  const full = tmp();
  writeState(full, { kind: "attended" });
  const at = new Date().toISOString();
  writeLearn(
    SESSION,
    {
      offset: 0,
      tries: 0,
      written: [
        { name: "learned-a", result: "new", at },
        { name: "learned-b", result: "new", at },
      ],
    },
    { HOME: full }
  );
  await startedNothing(
    full,
    dispatch(["Stop", "save", "learn"], stop(transcript()), full, stub().extra)
  );
});

// Who tells the person depends on it: an open session tells its own (rules/tell.mjs).
test("an end is noted in the state of an attended session, and a start takes the note back", async () => {
  const home = tmp();
  writeState(home, { kind: "attended", notes: ["keep me"] });
  dispatch("SessionEnd", end(transcript(plain())), home, stub().extra);
  await finished(home, workerPid(home));
  assert.deepEqual(
    [readState(home).ended, readState(home).notes],
    [true, ["keep me"]]
  );
  dispatch(
    "SessionStart",
    {
      ...fixture("SessionStart/startup.json"),
      session_id: SESSION,
      source: "resume",
      cwd: home,
    },
    home
  );
  assert.equal(readState(home).ended, false);
});

test("a compaction in a headless session does start one", async () => {
  const home = tmp();
  writeState(home, { kind: "headless" });
  dispatch(
    "PreCompact",
    compact(transcript()),
    home,
    stub({ sleep: 200 }).extra
  );
  await finished(home, workerPid(home));
  assert.deepEqual(
    log(home).map((line) => line.result),
    ["new"]
  );
});

test("an event with no transcript_path, no cwd or a bad session id starts no process and exits 0", async () => {
  for (const more of [
    { transcript_path: undefined },
    { transcript_path: "" },
    { cwd: undefined },
    { session_id: "../x" },
    { session_id: undefined },
  ]) {
    const home = tmp();
    // oxlint-disable-next-line no-await-in-loop -- the cases run one after another, as before
    await startedNothing(
      home,
      dispatch("PreCompact", compact(transcript(), more), home, stub().extra)
    );
  }
});

// The state folder is a file, so the lock can't be made.
test("an unwritable state folder exits 0 with nothing printed", async () => {
  const home = tmp();
  write(nodePath.join(root(home), "state"), "not a folder");
  const r = dispatch("PreCompact", compact(transcript()), home, stub().extra);
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
  await sleep(250);
  assert.equal(existsSync(logFile(home)), false);
});

// Catches: a learning run that starts another one. The worker's run has AGENTICDADDY=off.
test("AGENTICDADDY=off, and DISABLED=learn, start no process", async () => {
  for (const off of [
    { AGENTICDADDY: "off" },
    { AGENTICDADDY_DISABLED: "learn" },
    { CLAUDE_PLUGIN_OPTION_DISABLED: "save,learn" },
  ]) {
    for (const [event, input] of [
      ["PreCompact", compact(transcript())],
      ["SessionEnd", end(transcript())],
      ["Stop", stop(transcript())],
    ]) {
      const home = tmp();
      // oxlint-disable-next-line no-await-in-loop -- the cases run one after another, as before
      await startedNothing(
        home,
        dispatch(event, input, home, { ...stub().extra, ...off })
      );
    }
  }
});

test("the minimal profile runs learn", async () => {
  const home = tmp();
  dispatch("PreCompact", compact(transcript()), home, {
    ...stub({ sleep: 200 }).extra,
    AGENTICDADDY_PROFILE: "minimal",
  });
  await finished(home, workerPid(home));
  assert.deepEqual(
    log(home).map((line) => line.result),
    ["new"]
  );
});

// Catches: learning taking the session record down with it. The state folder is a file, so the learn rule throws.
test("SessionEnd still writes the record when the learn rule throws", () => {
  const home = tmp();
  const repo = gitRepo(nodePath.join(tmp(), "proj"));
  write(nodePath.join(root(home), "state"), "not a folder");
  const r = dispatch(
    "SessionEnd",
    end(transcript(), { cwd: repo }),
    home,
    stub().extra
  );
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
  const records = readdirSync(
    nodePath.join(root(home), "sessions", "proj")
  ).filter((name) => name.endsWith(".md"));
  assert.equal(records.length, 1);
  assert.ok(
    readFileSync(
      nodePath.join(
        root(home),
        "sessions",
        "proj",
        must(records[0], "a session record")
      ),
      "utf-8"
    ).includes(`session: ${SESSION}`)
  );
});

// Catches: the rule writing the state file the session's own hooks write, with no lock.
test("the rule and the worker leave the session's state file as it was", async () => {
  const home = tmp();
  writeState(home, {
    kind: "attended",
    changed: ["/x/a.ts"],
    notes: ["keep me"],
  });
  const before = JSON.stringify(readState(home));
  dispatch(
    "PreCompact",
    compact(transcript()),
    home,
    stub({ sleep: 200 }).extra
  );
  await finished(home, workerPid(home));
  assert.equal(JSON.stringify(readState(home)), before);
});
