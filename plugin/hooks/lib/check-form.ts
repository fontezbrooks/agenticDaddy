// The form a check must have for its exit code to prove something, as the gate's check 4 of the
// check facts reads it (RSI design 4, stage 4): one command standing alone. The gate
// (bin/commands/proposal-gate.ts) and the stage 4 trigger (lib/triggers.ts) share it.
import { parts } from "./shell.ts";

// A quoted part, closed or running to the end, as parts() reads it.
const QUOTED = /'[^']*'?|"[^"]*"?/gu;
// Outside quotes: a ( or ), or a { or } that stands as a word.
const GROUPING = /[()]|(?:^|[\s;&|])[{}](?=[\s;&|]|$)/u;

// Shell grouping: the gate can't read inside a group, and `(! false)` exits 0 although false failed.
export const isGrouped = (command: string): boolean =>
  GROUPING.test(command.replaceAll(QUOTED, "''"));

// &> outside quotes. bash reads it as a redirection of both outputs. sh as dash reads `false &>/dev/null`
// as `false &` and then `>/dev/null`, which exits 0 although false failed.
export const hasAmpersandRedirect = (command: string): boolean =>
  command.replaceAll(QUOTED, "''").includes("&>");

// One command with nothing after it: a trailing & sends it to the background, and its exit proves nothing.
export const standsAlone = (command: string): boolean => {
  const all = parts(command);
  return (
    all.length === 1 && all[0]?.separator === "" && !command.startsWith("!")
  );
};
