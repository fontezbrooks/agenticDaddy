// Loaded before the dispatcher by learn-rule.test.ts, with --import in NODE_OPTIONS. It writes
// one JSON line to SPAWN_LOG for each process this one starts with spawn, before it starts it:
// the process id of the one that starts it, and the arguments. So a test reads, as soon as the
// dispatcher has exited, whether it started a worker, with no wait for one to show itself.
// The worker gets NODE_OPTIONS too, so what it starts is written down as well.
import childProcess from "node:child_process";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const file = process.env.SPAWN_LOG;
if (file) {
  const { spawn } = childProcess;
  const logged = (
    ...args: Parameters<typeof spawn>
  ): ReturnType<typeof spawn> => {
    appendFileSync(
      file,
      `${JSON.stringify({ from: process.pid, command: args[0], args: args[1] })}\n`
    );
    return spawn(...args);
  };
  Reflect.set(childProcess, "spawn", logged);
  // the named export `spawn` that `import { spawn } from "node:child_process"` reads
  syncBuiltinESMExports();
}
