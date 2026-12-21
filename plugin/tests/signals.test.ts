import assert from "node:assert/strict";
// Tests for the signals that start learning (lib/signals.mjs): found in a stretch of the
// transcript with no model.
import test from "node:test";

import { signals, around } from "../hooks/lib/signals.ts";
import type { SignalName } from "../hooks/lib/signals.ts";
import {
  user,
  says,
  call,
  bash,
  edit,
  search,
  debugging,
  research,
  correction,
  accepted,
  plain,
} from "./stretches.ts";

/** The options of signals(). */
type Options = Parameters<typeof signals>[1];

const seen = (records: readonly unknown[], options?: Options): SignalName[] =>
  signals(records, options).seen;
const red = (output = "Exit code 1\nℹ fail 1") =>
  bash("node --test", output, true);
const green = () => bash("node --test", "ℹ pass 1\nℹ fail 0");

test("a check that failed three times and passed after edits is debugging", () => {
  const found = signals(debugging());
  assert.deepEqual([found.seen, found.isOpen], [["debugging"], false]);
});

// The entry is ad.ts since the TypeScript port, and ad.mjs in a record written before it.
// Catches: ad.ts missing from the plumbing words, so a task check run through it reads as debugging and starts a paid run.
test("ad.ts done that fails three times and then passes after edits is no debugging, and neither is ad.mjs done", () => {
  for (const entry of ["ad.ts", "ad.mjs", "/Users/dev/plugin/bin/ad.ts"]) {
    const run = (output: string, isError?: boolean) =>
      bash(`${entry} done T1`, output, isError);
    const failed = () =>
      run("Exit code 1\nT1 is not ticked: its check exited 1.", true);
    assert.deepEqual(
      seen([
        ...failed(),
        ...edit(),
        ...failed(),
        ...edit(),
        ...failed(),
        ...edit(),
        ...run("T1 done."),
      ]),
      [],
      entry
    );
  }
});

// Catches: a paid run for every test-first step.
test("a test that is red once or twice and then green is ordinary test-first work, not debugging", () => {
  assert.deepEqual(seen([...red(), ...edit(), ...green()]), []);
  assert.deepEqual(
    seen([...red(), ...edit(), ...red(), ...edit(), ...green()]),
    []
  );
});

test("a check that still fails, one that passed with no edit, and one whose failures belong to two commands are not a fix", () => {
  assert.deepEqual(
    seen([...red(), ...edit(), ...red(), ...edit(), ...red()]),
    []
  );
  assert.deepEqual(seen([...red(), ...red(), ...red(), ...green()]), []);
  assert.deepEqual(
    seen([
      ...red(),
      ...edit(),
      ...bash("npx tsc", "Exit code 2", true),
      ...edit(),
      ...red(),
      ...edit(),
      ...green(),
    ]),
    []
  );
});

// Catches: signals taking timeout for the program, or skipping env as plumbing, so a wrapped check is
// another check than the bare one, or none at all.
const failed = (command: string, output = "Exit code 1\nℹ fail 1") =>
  bash(command, output, true);

test("a check behind timeout, env, nice, nohup, time, sudo or command is the same check as the bare one", () => {
  for (const [first, second, third] of [
    ["timeout 600 bun run test", "env CI=1 bun run test", "nice bun run test"],
    ["nohup bun run test", "time bun run test", "sudo -u ci bun run test"],
    ["command bun run test", "env -i CI=1 bun run test", "bun run test"],
  ] as const) {
    assert.deepEqual(
      seen([
        ...failed(first),
        ...edit(),
        ...failed(second),
        ...edit(),
        ...failed(third),
        ...edit(),
        ...bash("bun run test", "ℹ pass 1\nℹ fail 0"),
      ]),
      ["debugging"],
      first
    );
  }
  assert.deepEqual(
    seen([
      ...failed("env CI=1 node --test"),
      ...edit(),
      ...failed("env CI=1 node --test"),
      ...edit(),
      ...failed("env CI=1 node --test"),
      ...edit(),
      ...bash("env CI=1 node --test", "ℹ pass 1\nℹ fail 0"),
    ]),
    ["debugging"]
  );
});

// Catches: a wrapper that runs nothing (command -v) read as the program it names.
test("a wrapper that runs nothing, or runs plumbing, is no check", () => {
  assert.deepEqual(
    seen([
      ...failed("command -v pytest"),
      ...edit(),
      ...failed("command -v pytest"),
      ...edit(),
      ...failed("timeout 5 cat pytest.ini"),
      ...edit(),
      ...bash("pytest", "4 passed"),
    ]),
    []
  );
});

const piped = (output: string) =>
  bash("cd /repo && node --test 2>&1 | tail -5", output);

const none = () => bash("grep -rn toRegion src", "Exit code 1", true);

const refused = () =>
  call("Edit", { file_path: "/a" }, "File has not been read yet", true);

const denied = () => bash("node --test", "The user denied this command", true);

test("a failure that the command hid behind a pipe counts, and a search that found nothing, a refused edit and a denied command do not", () => {
  assert.deepEqual(
    seen([
      ...piped("ℹ fail 2"),
      ...edit(),
      ...piped("ℹ fail 1"),
      ...edit(),
      ...piped("ℹ fail 1"),
      ...edit(),
      ...piped("ℹ fail 0"),
    ]),
    ["debugging"]
  );
  assert.deepEqual(
    seen([
      ...none(),
      ...edit(),
      ...none(),
      ...none(),
      ...edit(),
      ...bash("grep -rn toRegion src", "src/a.mjs:1"),
    ]),
    []
  );
  assert.deepEqual(
    seen([...refused(), ...refused(), ...refused(), ...edit(), ...green()]),
    []
  );
  assert.deepEqual(
    seen([
      ...denied(),
      ...edit(),
      ...denied(),
      ...denied(),
      ...edit(),
      ...green(),
    ]),
    []
  );
});

const script = (result: string, isError?: boolean) =>
  bash("cat > /repo/a.mjs <<'EOF'\nnode --test\nEOF", result, isError);

test("a program inside a heredoc is text, not a command that failed", () => {
  assert.deepEqual(
    seen([
      ...script("Exit code 1", true),
      ...script("Exit code 1", true),
      ...script("Exit code 1", true),
      ...edit(),
      ...script(""),
    ]),
    []
  );
});

const both = (output: string, isError?: boolean) =>
  bash("python3 - <<'PY'\nprint('patch')\nPY\nnode --test", output, isError);

test("a command that first patches a file with a script and then runs the tests is that test run", () => {
  assert.deepEqual(
    seen([
      ...both("Exit code 1", true),
      ...edit(),
      ...red(),
      ...edit(),
      ...both("Exit code 1", true),
      ...edit(),
      ...green(),
    ]),
    ["debugging"]
  );
  assert.deepEqual(
    seen([
      ...bash("pytest", "Exit code 1", true),
      ...edit(),
      ...bash("pytest", "Exit code 1", true),
      ...bash("pytest", "Exit code 1", true),
      ...edit(),
      ...bash("pytest", "4 passed"),
    ]),
    ["debugging"]
  );
});

test("a fault the person reported is debugging once an edit and a passing check, or the person going on, followed it", () => {
  const report = user("The export is broken: it crashes on an empty list.");
  assert.deepEqual(seen([report, says("Looking."), ...edit()]), []);
  assert.deepEqual(seen([report, says("Looking."), ...edit(), ...green()]), [
    "debugging",
  ]);
  assert.deepEqual(
    seen([report, says("Looking."), ...edit(), user("Good. Next, the mail.")]),
    ["debugging"]
  );
  assert.deepEqual(
    seen([
      report,
      says("Looking."),
      ...edit(),
      user("It still fails on an empty list."),
    ]),
    []
  );
  // A fault described without a word for one (live check).
  for (const text of [
    "A name with a comma makes one column too many. Reproduce it, then fix it.",
    "The total is one cent off. Find the cause and fix it.",
    "Find out why the second row is empty.",
  ]) {
    assert.deepEqual(
      seen([user(text), ...edit(), ...green()]),
      ["debugging"],
      text
    );
  }
  assert.deepEqual(
    seen([user("Fix the typo in the README."), ...edit(), ...green()]),
    []
  );
  // asked, nothing fixed
  assert.deepEqual(
    seen([report, says("An empty list has no first row."), user("Thanks.")]),
    []
  );
});

test("four lookups and then an edit, or the person going on, are research, and three are not", () => {
  assert.deepEqual(seen(research()), ["research"]);
  const four = ["a", "b", "c", "d"].flatMap(search);
  assert.deepEqual(
    seen([user("Compare them."), ...four, says("Take the second.")]),
    []
  );
  assert.deepEqual(
    seen([
      user("Compare them."),
      ...four,
      says("Take the second."),
      user("Do that."),
    ]),
    ["research"]
  );
  assert.deepEqual(
    seen([
      user("Compare them."),
      ...four.slice(0, 6),
      says("Take the second."),
      ...edit(),
    ]),
    []
  );
});

test("lookups are web searches, page reads, library docs and research agents, and a failed one does not count", () => {
  const mixed = [
    ...search("a"),
    ...call("WebFetch", { url: "https://example.com" }),
    ...call("mcp__context7__query-docs", { query: "a" }),
    ...call("Agent", { subagent_type: "deep-research", prompt: "a" }),
  ];
  assert.deepEqual(seen([...mixed, ...edit()]), ["research"]);
  assert.deepEqual(
    seen([
      ...mixed.slice(0, 6),
      ...call("WebFetch", { url: "https://example.com" }, "HTTP 403", true),
      ...edit(),
    ]),
    []
  );
  assert.deepEqual(
    seen([
      ...mixed.slice(0, 6),
      ...call("Agent", { subagent_type: "code-reviewer", prompt: "a" }),
      ...edit(),
    ]),
    []
  );
});

const state = (
  records: readonly unknown[],
  options?: Options
): [SignalName[], boolean] => {
  const { seen: names, isOpen } = signals(records, options);
  return [names, isOpen];
};

// The owner's example. Catches: a run that starts in the middle of the back-and-forth and reads half of it.
test("a person who corrects the assistant twice: open after each correction, settled once they go on", () => {
  const all = correction();
  assert.deepEqual(state(all), [["correction"], true]);
  assert.deepEqual(state([...all, ...accepted()]), [["correction"], false]);
  // nobody can go on any more
  assert.deepEqual(state(all, { ending: true }), [["correction"], false]);
});

test("at a compaction or an end nobody can go on any more, so what waits counts as settled", () => {
  const asked = [
    user("Compare them."),
    ...["a", "b", "c", "d"].flatMap(search),
    says("Take the second."),
  ];
  assert.deepEqual(seen(asked, { ending: true }), ["research"]);
  assert.deepEqual(seen(plain(), { ending: true }), []);
});

const corrects = (text: string): boolean =>
  seen([user("Start."), says("Done."), user(text)], {
    ending: true,
  }).includes("correction");

test("words that correct, and words that only look like it", () => {
  for (const text of [
    "No, use the other file.",
    "That's not what I asked for.",
    "I meant the second one.",
    "You misunderstood the request.",
    "Another missunderstanding, I do want it saved.",
    "Wrong file.",
    "You didn't run the tests.",
    "Actually, I want it the other way round.",
    "Why did you delete that?",
    "Good. But stop, leave the old name.",
    "I didn't ask for a rewrite.",
  ]) {
    assert.equal(corrects(text), true, text);
  }
  for (const text of [
    "1. No need. I approved it 2. No, 8 is fine",
    "Yes, go on.",
    "Add a note that says no data.",
    "There is no rush.",
    "Now add the weekly mail.",
    "What is wrong with the build?",
    "Show me what it is not doing.",
  ]) {
    assert.equal(corrects(text), false, text);
  }
});

test("a first prompt corrects nothing, and neither does a message another agent or Orca sent", () => {
  assert.deepEqual(
    seen([user("No, that is wrong."), says("Ok.")], { ending: true }),
    []
  );
  for (const text of [
    "──── From: WORKER-1 (worker_done) ────\nNo, that is not what I meant.",
    "[Orca: Item 9 has no worker. You missed it, start the work.]",
  ]) {
    assert.deepEqual(
      seen([user("Start."), says("Done."), user(text)], { ending: true }),
      [],
      text
    );
  }
  assert.deepEqual(
    seen(
      [
        user("Start."),
        says("Done."),
        user(
          "[Orca: your live work now, as data.]\n\nNo, that is not what I meant."
        ),
      ],
      { ending: true }
    ),
    ["correction"]
  );
});

test("a stretch with a question, a file read and one edit has no signal, and neither has an empty one", () => {
  assert.deepEqual(signals(plain()), { seen: [], isOpen: false, spans: [] });
  assert.deepEqual(signals([]), { seen: [], isOpen: false, spans: [] });
});

test("records of a sub-agent, records nobody typed and records with a broken shape are skipped", () => {
  const side = debugging().map((record) => ({ ...record, isSidechain: true }));
  assert.deepEqual(seen(side), []);
  assert.deepEqual(
    seen(
      [
        user("Start."),
        says("Done."),
        { ...user("No, that is wrong."), isMeta: true },
      ],
      { ending: true }
    ),
    []
  );
  assert.deepEqual(
    seen([
      null,
      {},
      { type: "assistant" },
      { type: "assistant", message: { content: [null, { type: "tool_use" }] } },
      { type: "user", message: { content: [null] } },
    ]),
    []
  );
});

const texts = (records: readonly unknown[]): string => JSON.stringify(records);

const filler = (word: string) =>
  Array.from({ length: 30 }, (_, i) => [
    user(`${word} ${i}`),
    says(`${word} done.`),
  ]).flat();

// --- the part of a long stretch that a signal is about ---

// Catches: a long session whose debugging was in the half that did not fit, so the run was paid
// for and read something else (live check, two real transcripts).
test("around keeps what led to each signal and what was said after it, and leaves the rest out", () => {
  const all = [
    ...filler("BEFORE"),
    ...debugging(),
    ...filler("BETWEEN"),
    ...correction(),
    ...accepted(),
    ...filler("AFTER"),
  ];
  const kept = texts(around(all, signals(all).spans));
  for (const part of [
    "Add the CA region to the tax table.",
    "The root cause: normalize()",
    "Fixed. All tests pass.",
    "Make the export show only what matters",
    "I read that as: hide the columns",
    "Another misunderstanding. No limit.",
    "My reading: every column stays",
    "Yes, exactly that.",
  ]) {
    assert.ok(kept.includes(part), part);
  }
  for (const word of ["BEFORE 3", "BETWEEN 15", "AFTER 15"]) {
    assert.equal(kept.includes(`"${word}"`), false, word);
  }
  const looked = [...filler("BEFORE"), ...research(), ...filler("AFTER")];
  const found = texts(around(looked, signals(looked).spans));
  for (const part of [
    "Find out how to cache the price feed",
    "Results for http cache",
    "An ETag with If-None-Match fits",
    "The feed now sends",
  ]) {
    assert.ok(found.includes(part), part);
  }
  assert.equal(
    found.includes('"BEFORE 3"') || found.includes('"AFTER 15"'),
    false
  );
});

const work = (word: string) =>
  Array.from({ length: 50 }, (_, i) => [
    says(`${word} ${i}`),
    ...edit(),
  ]).flat();

// An agent's session is often one long prompt and hundreds of calls. Catches: everything since that prompt sent again.
test("in a turn of hundreds of calls, around keeps the prompt and the calls near the signal, not the calls between", () => {
  const [first, ...rest] = debugging();
  for (const records of [
    [first, ...work("EARLY"), ...rest, ...work("LATE")],
    [
      user("Set the cache up."),
      ...work("EARLY"),
      ...research().slice(1),
      ...work("LATE"),
    ],
  ]) {
    const kept = JSON.stringify(around(records, signals(records).spans));
    assert.ok(
      kept.includes("Add the CA region") || kept.includes("Set the cache up.")
    );
    assert.ok(
      kept.includes("The root cause") ||
        kept.includes("An ETag with If-None-Match fits")
    );
    assert.equal(kept.includes("EARLY 20") || kept.includes("LATE 20"), false);
  }
});
