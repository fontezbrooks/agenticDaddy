// ad.mjs load (plugin spec 6.11, 8.4): what the load rule prints about the last session, on
// request, for the /ad:load skill. The record for this worktree, the handoff, the names of this
// project's memories, the learned skills and the plan line. Not the rules and the verbs: those are in the session.
// It exits 0 whenever it can print.
import path from "node:path";

import { activePlan, planLine } from "../../hooks/lib/plans.ts";
import {
  lastRecord,
  fromMemory,
  memoryText,
  withoutRepeat,
  wrap,
  learnedText,
} from "../../hooks/rules/load.ts";
import { context, UsageError, EXIT } from "./context.ts";

// It is asked for, not injected, so it gets more room than the session-start text.
const CAP = 8000;

const load = async (_name: string, args: string[]): Promise<number> => {
  const ctx = context(args);
  if (ctx.positionals.length) {
    throw new UsageError(
      "Usage: ad.mjs load. To search every record: ad.mjs search <words>"
    );
  }
  const kept = await fromMemory(process.cwd(), process.env);
  const learned = learnedText({
    env: process.env,
    projectName: ctx.project,
    projectDir: ctx.git
      ? path.join(ctx.git.root, ".claude", "skills")
      : undefined,
  });
  const tail = [
    memoryText(kept),
    learned,
    planLine(
      activePlan(ctx.state ?? { activePlan: null }, ctx.project, ctx.worktree)
    ),
  ]
    .filter(Boolean)
    .join("\n\n");
  // The record is the part that is cut when the whole is too long.
  const record = wrap(
    withoutRepeat(lastRecord(ctx.project, ctx.worktree), kept.handoff),
    CAP - tail.length - 3
  );
  console.log([record || "Record: none", tail].join("\n\n"));
  return EXIT.ok;
};

export default load;
