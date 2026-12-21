// The backends and helpers that ad-memory.test.ts and ad-memory-2.test.ts share. Moved here, as they were,
// when the tests were split in two.
import { memory } from "../memory/index.ts";
import { ad } from "./helpers.ts";
import type { Vars } from "./helpers.ts";

export const BACKENDS = ["files", "serena"];

export const mem = (
  home: string,
  cwd: string,
  args: readonly string[],
  extra: Vars = {}
) => ad(["memory", ...args], { home, cwd, extra });

export const open = (home: string, cwd: string, name: string) =>
  memory({ cwd, env: { HOME: home, AGENTICDADDY_MEMORY: name } });
