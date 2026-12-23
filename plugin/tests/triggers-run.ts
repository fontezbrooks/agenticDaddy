// Shared by the trigger tests: ledger lines staged by hand, days before a fixed now.
import type { LedgerLine } from "../hooks/lib/ledger.ts";
import { gitRepo } from "./helpers.ts";

export const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const DAY = 86_400_000;
export const repo = gitRepo();
export const PROJECT = "proj";

let tick = 0;

// One ledger line `days` days before NOW. Lines made one after the other keep their order.
export const line = (
  days: number,
  session: string,
  event: LedgerLine["event"],
  fields: Partial<LedgerLine> = {}
): LedgerLine => {
  tick += 1;
  return {
    at: new Date(NOW - days * DAY + tick).toISOString(),
    session,
    project: PROJECT,
    person: true,
    stage: 0,
    event,
    ...fields,
  };
};

export const pass = (days: number, session: string, check = "npm test") =>
  line(days, session, "check", { exit: 0, check });

export const fail = (days: number, session: string, check = "npm test") =>
  line(days, session, "check", { exit: 1, check });

export const edit = (days: number, session: string) =>
  line(days, session, "edit");
