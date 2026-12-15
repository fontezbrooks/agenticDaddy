// learn (PreCompact, SessionEnd): start the detached worker that turns this stretch of the
// session into a draft of a learned skill, and return (plugin spec 10.3, hooks spec 5.6).
// It can't block and it prints nothing: Claude Code uses a PreCompact hook's standard output
// as instructions for the compaction summary, so one character would change the summary.
// Whatever goes wrong, it returns nothing and the dispatcher exits 0.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { read, kind } from '../lib/state.mjs';
import { lockPath, takeLock, releaseLock } from '../lib/learned.mjs';

const WORKER = join(import.meta.dirname, '..', 'learn-worker.mjs');

export default function learn(input, { event, env }) {
  try {
    const { session_id: session, transcript_path: transcript, cwd } = input;
    if (!env.HOME || typeof transcript !== 'string' || !transcript || typeof cwd !== 'string' || !cwd) return null;
    const lock = lockPath(session, env); // throws on a session id that is not one
    // A headless one-shot is not learned from when it ends: there are thousands, and each
    // run is a paid call. Counting its prompts would mean reading the transcript, and
    // SessionEnd hooks share 1.5 seconds, so the worker does that after this hook has gone.
    if (event === 'SessionEnd' && (read(session).kind ?? kind(env)) === 'headless') return null;
    // A run for this session is still going: this stretch waits for the next event.
    if (!takeLock(lock)) return null;
    try {
      const args = [WORKER, JSON.stringify({ session_id: session, transcript_path: transcript, cwd, hook_event_name: event, trigger: input.trigger, reason: input.reason }), '--locked'];
      // Its own process group and no stream shared with this hook. A child that still held
      // the hook's output would make the hook take up to ten seconds to finish (hooks reference).
      const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', env });
      child.on('error', () => releaseLock(lock));
      child.unref();
      if (child.pid) writeFileSync(lock, JSON.stringify({ pid: child.pid, at: new Date().toISOString() })); // the lock names the worker
    } catch {
      releaseLock(lock);
    }
  } catch {
    // never a reason to hold up a compaction or a session's end
  }
  return null;
}
