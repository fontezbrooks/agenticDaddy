// The one place a check's result goes into the session state. The edits rule calls it
// for a check the model ran through Bash, and `ad.mjs done` calls it for a task's check.
import { maskCommand } from "./mask.ts";
import { update } from "./state.ts";
import type { Check } from "./state.ts";

const MAX_CHECKS = 20;

// A passed check clears `unverified`. A failed one leaves it as it was. The command is masked
// here, so everything that reads the state gets it without its secrets.
export const recordCheck = (
  sessionId: unknown,
  command: string,
  exit: number
): void => {
  const lastCheck: Check = { command: maskCommand(command), exit };
  update(sessionId, (s) => ({
    ...s,
    unverified: exit === 0 ? false : s.unverified,
    lastCheck,
    checks: [...s.checks, lastCheck].slice(-MAX_CHECKS),
  }));
};
