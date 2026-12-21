import assert from "node:assert/strict";
import {
  openSync,
  writeSync,
  closeSync,
  rmSync,
  statSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import path from "node:path";
// A very long session: a transcript larger than one string can hold (V8's limit is about
// 512 MB). The save rule reads it at every Stop, so it must be read in pieces.
// This file generates 560 MB in a temporary folder and removes it at the end.
import test, { after } from "node:test";

import { readTranscript } from "../hooks/lib/transcript.ts";
import {
  tmp,
  write,
  dispatch,
  fixture,
  gitRepo,
  must,
  SESSION,
} from "./helpers.ts";

const MB = 1024 * 1024;
const FILLER_LINES = 560;
// the Stop registration's own timeout in hooks.json
const STOP_TIMEOUT_MS = 10_000;
const dir = tmp("ad-long-");
const LONG = path.join(dir, "long.jsonl");
after(() => rmSync(dir, { recursive: true, force: true }));

const line = (record: unknown) => `${JSON.stringify(record)}\n`;
const user = (text: string, timestamp?: string) =>
  line({
    parentUuid: null,
    isSidechain: false,
    type: "user",
    timestamp,
    message: { role: "user", content: text },
  });

// What a real transcript is mostly made of: request bodies of about a megabyte, one a line.
const generate = () => {
  const fd = openSync(LONG, "w");
  writeSync(
    fd,
    user("first prompt of a long session", "2026-12-15T08:00:00.000Z")
  );
  const filler = Buffer.from(
    line({
      type: "api-request-blob",
      sessionId: SESSION,
      message: "x".repeat(MB),
    })
  );
  for (let i = 0; i < FILLER_LINES; i += 1) {
    writeSync(fd, filler);
  }
  writeSync(fd, user("last prompt 🚀", "2026-12-15T17:00:00.000Z"));
  writeSync(
    fd,
    line({
      type: "assistant",
      timestamp: "2026-12-15T17:00:05.000Z",
      message: {
        content: [
          {
            type: "tool_use",
            id: "t",
            name: "Skill",
            input: { skill: "ad:verify" },
          },
          { type: "text", text: "the last thing said" },
        ],
      },
    })
  );
  closeSync(fd);
};
generate();

// Catches: the record of a long session going empty and never updating again, because the
// whole file was read as one string.
test("readTranscript reads a transcript larger than one string can hold", () => {
  assert.ok(
    statSync(LONG).size > 536_870_888,
    "the file must be past the longest string"
  );
  const t = readTranscript(LONG);
  assert.deepEqual(t.prompts, [
    "first prompt of a long session",
    "last prompt 🚀",
  ]);
  assert.deepEqual(t.skills, ["ad:verify"]);
  assert.equal(t.lastAssistant, "the last thing said");
  assert.equal(t.start, "2026-12-15T08:00:00.000Z");
  assert.equal(t.end, "2026-12-15T17:00:05.000Z");
});

// Catches: a line or a character split where two reads meet.
test("readTranscript gives the same result whatever the size of a piece", () => {
  const lines = Array.from({ length: 12 }, (_, i) =>
    user(
      `prompt ${i} 🚀 ${"é".repeat(i * 3)}`,
      `2026-12-15T09:00:${String(i).padStart(2, "0")}.000Z`
    )
  );
  const file = write(
    path.join(tmp(), "t.jsonl"),
    `${lines.join("")}not json\n${user("half").slice(0, 30)}`
  );
  const whole = readTranscript(file);
  assert.equal(whole.prompts.length, 12);
  for (const chunk of [7, 64, 1000]) {
    assert.deepEqual(readTranscript(file, { chunk }), whole, `chunk ${chunk}`);
  }
});

// The Stop registration for save is async with a timeout of ten seconds. Past it the hook is
// killed and the record stops updating, so one Stop on a transcript this long must fit.
test("one Stop on that transcript writes the record inside the hook's timeout", () => {
  const home = tmp();
  const repo = gitRepo();
  const started = Date.now();
  const r = dispatch(
    ["Stop", "save"],
    {
      ...fixture("Stop/stop.json"),
      session_id: SESSION,
      cwd: repo,
      transcript_path: LONG,
    },
    home
  );
  const took = Date.now() - started;
  assert.equal(r.status, 0, r.stderr);
  const folder = path.join(home, ".claude", "agenticdaddy", "sessions");
  const project = must(readdirSync(folder)[0], "the project folder");
  const name = must(
    readdirSync(path.join(folder, project)).find((n) => n.endsWith(".md")),
    "the record"
  );
  const record = readFileSync(path.join(folder, project, name), "utf-8");
  assert.match(record, /## First prompt\nfirst prompt of a long session\n/u);
  assert.match(record, /- last prompt 🚀\n/u);
  console.log(
    `one Stop on ${Math.round(statSync(LONG).size / MB)} MB: ${took} ms`
  );
  assert.ok(took < STOP_TIMEOUT_MS, `${took} ms`);
});
