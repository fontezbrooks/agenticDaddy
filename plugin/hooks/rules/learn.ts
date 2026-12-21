// learn (Stop, PreCompact, SessionEnd): start the detached worker that learns from this
// stretch of the session, and return (plugin spec 10.3, hooks spec 5.6). At a Stop it starts
// one only when the stretch holds a signal that has settled: a session can stay open for
// days, so its end may never come. A compaction and an end are the catch-all, and there the
// worker looks for the signal itself.
// It can't block and it prints nothing: Claude Code uses a PreCompact hook's standard output
// as instructions for the compaction summary, so one character would change the summary.
// The Stop registration is async, so nobody waits while the transcript is read.
// Whatever goes wrong, it returns nothing and the dispatcher exits 0.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";

import type { Env } from "../lib/flags.ts";
import {
  lockPath,
  takeLock,
  releaseLock,
  readLearn,
} from "../lib/learn-state.ts";
import { reasonNotToRun } from "../lib/learned.ts";
import { at } from "../lib/read.ts";
import { signals } from "../lib/signals.ts";
import { read, update, sessionKind } from "../lib/state.ts";
import { readFrom } from "../lib/transcript.ts";
import type { RuleRun } from "../lib/types.ts";

const WORKER = path.join(import.meta.dirname, "..", "learn-worker.ts");

const hasSettled = (
  session: unknown,
  transcript: string,
  env: Env
): boolean => {
  if (reasonNotToRun(session, env)) {
    return false;
  }
  const { seen, isOpen } = signals(
    readFrom(transcript, readLearn(session, env).offset).records
  );
  return seen.length > 0 && !isOpen;
};

const learn: RuleRun = (input, { event, env }) => {
  try {
    const session = at(input, "session_id");
    const transcript = at(input, "transcript_path");
    const cwd = at(input, "cwd");
    if (
      !env.HOME ||
      typeof transcript !== "string" ||
      !transcript ||
      typeof cwd !== "string" ||
      !cwd
    ) {
      return null;
    }
    // throws on a session id that is not one
    const lock = lockPath(session, env);
    // A headless one-shot is learned from only when it compacts: there are thousands, and each
    // run is a paid call.
    const isHeadless = sessionKind(read(session), env) === "headless";
    if (isHeadless && event !== "PreCompact") {
      return null;
    }
    // What this session learned and did not tell is told in the next one (rules/tell.ts).
    if (event === "SessionEnd") {
      update(session, (s) => ({ ...s, ended: true }));
    }
    if (event === "Stop" && !hasSettled(session, transcript, env)) {
      return null;
    }
    // A run for this session is still going: this stretch waits for the next event.
    if (!takeLock(lock)) {
      return null;
    }
    try {
      const args = [
        WORKER,
        JSON.stringify({
          session_id: session,
          transcript_path: transcript,
          cwd,
          hook_event_name: event,
          trigger: at(input, "trigger"),
          reason: at(input, "reason"),
        }),
        "--locked",
      ];
      // Its own process group and no stream shared with this hook. A child that still held
      // the hook's output would make the hook take up to ten seconds to finish (hooks reference).
      const child = spawn(process.execPath, args, {
        detached: true,
        stdio: "ignore",
        env,
      });
      child.on("error", () => releaseLock(lock));
      child.unref();
      // the lock names the worker
      if (child.pid) {
        writeFileSync(
          lock,
          JSON.stringify({ pid: child.pid, at: new Date().toISOString() })
        );
      }
    } catch {
      releaseLock(lock);
    }
  } catch {
    // never a reason to hold up a compaction or a session's end
  }
  return null;
};

export default learn;
