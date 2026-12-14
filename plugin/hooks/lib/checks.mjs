// The one place a check's result goes into the session state. The edits rule calls it
// for a check the model ran through Bash, and `ad.mjs done` calls it for a task's check.
import { update } from './state.mjs';

const MAX_CHECKS = 20;

// A passed check clears `unverified`. A failed one leaves it as it was.
export function recordCheck(sessionId, command, exit) {
  const lastCheck = { command, exit };
  update(sessionId, (s) => ({
    ...s,
    unverified: exit === 0 ? false : s.unverified,
    lastCheck,
    checks: [...s.checks, lastCheck].slice(-MAX_CHECKS),
  }));
}
