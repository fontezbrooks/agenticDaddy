// What a lens loop spends (RSI design 3.10, decision 3; Fontez's answer A on card 6jG7xMcwc57cPFwC).
// Each paid lens run, the draft of a proposal, a try of the gate and the numbers of a current version,
// holds its place in learn.log before it pays, as a learning run does (startRun), and ends with one
// line: the run, the loop, the lens, the part, what came of it and what it cost. So the $20 month
// counts it with no change, and the new loops together stay inside their $5 share.
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";

import type { Env } from "../../hooks/lib/flags.ts";
import { logPath } from "../../hooks/lib/learn-state.ts";
import { pastShare } from "../../hooks/lib/learn-trigger.ts";
import { startRun } from "../../hooks/lib/learned.ts";
import { LOOP } from "../../hooks/lib/lens-loop.ts";
import { root } from "../../hooks/lib/state.ts";

export type Part = "draft" | "gate" | "numbers";

export interface Held {
  readonly run: string;
  readonly session: unknown;
  readonly lens: string;
  readonly part: Part;
}

export interface End {
  readonly result: string;
  readonly cost: number;
  readonly detail?: string;
}

// The log keeps a cost to a hundredth of a cent, as the learning worker does.
const rounded = (cost: number): number => Math.round(cost * 10_000) / 10_000;

// The last line of a held run: what it came to. Its `run` ends the hold.
export const endLensRun = (
  held: Held,
  end: End,
  env: Env = process.env
): void => {
  mkdirSync(root(env), { recursive: true });
  appendFileSync(
    logPath(env),
    `${JSON.stringify({
      at: new Date().toISOString(),
      session: held.session,
      run: held.run,
      loop: LOOP,
      lens: held.lens,
      part: held.part,
      result: end.result,
      cost: rounded(end.cost),
      detail: end.detail ?? "",
    })}\n`
  );
};

// Holds a paid lens run, or says why it may not start: the month, or the share of the new loops.
// A refused run ends its own line at once, so it holds nothing.
export const holdLensRun = (
  lens: string,
  part: Part,
  session: unknown,
  env: Env = process.env
): Held | string => {
  const held: Held = {
    run: `lens-${part}-${randomBytes(6).toString("hex")}`,
    session,
    lens,
    part,
  };
  const why =
    startRun(held.run, session, env, LOOP) || pastShare(held.run, env);
  if (why) {
    endLensRun(held, { result: "limit", cost: 0, detail: why }, env);
    return why;
  }
  return held;
};
