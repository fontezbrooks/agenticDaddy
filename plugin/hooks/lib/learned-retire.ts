// Uses of learned skills and the 90-day rule (plugin spec 10.5), moved whole out of learned.ts
// so that neither file passes 800 lines. A personal learned skill nobody used, revised or
// enabled in 90 days is switched off where it lies, and a person can enable it again.
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { Env } from "./flags.ts";
import { DAY_MS } from "./learn-state.ts";
import { ORIGIN, isInPlace, listLearned, rename } from "./learned.ts";
import type { LearnedSkill } from "./learned.ts";
import { root } from "./state.ts";

const UNUSED_DAYS = 90;
const ENABLED = ".enabled";
const USED_LINE = /^- (?<name>learned-\S+) \((?<count>\d+)\)$/u;
const DATE = /^\d{4}-\d\d-\d\d$/u;

// A session record as readRecords() returns it: its header and its sections by title.
export interface RecordOfUses {
  readonly header?: Readonly<Record<string, string>> | null;
  readonly sections?: Readonly<Record<string, string>> | null;
}

// For each learned skill the records name: how often it was used, and the newest day.
// `records` are session records as readRecords() returns them. Headless records are removed
// after 30 days, so a use in a headless run is forgotten after 30 days.
export const uses = (
  records: readonly RecordOfUses[]
): Map<string, { count: number; last: string }> => {
  const found = new Map<string, { count: number; last: string }>();
  for (const record of records) {
    const date = record.header?.date ?? "";
    for (const line of (record.sections?.["Learned skills used"] ?? "").split(
      "\n"
    )) {
      const { name, count } = line.match(USED_LINE)?.groups ?? {};
      if (!name) {
        continue;
      }
      const seen = found.get(name) ?? { count: 0, last: "" };
      found.set(name, {
        count: seen.count + Number(count),
        last: date > seen.last ? date : seen.last,
      });
    }
  }
  return found;
};

const checkedMarker = (env: Env): string =>
  path.join(root(env), "learned-unused.checked");
// The check reads every record, so it runs at most once a day.
export const retireDue = (env: Env = process.env): boolean =>
  Date.now() -
    (statSync(checkedMarker(env), { throwIfNoEntry: false })?.mtimeMs ?? 0) >=
  DAY_MS;

const enabledOn = (skill: Pick<LearnedSkill, "path">): string =>
  statSync(path.join(skill.path, ENABLED), { throwIfNoEntry: false })
    ?.mtime.toISOString()
    .slice(0, 10) ?? "";

// Switches off each personal learned skill whose newest of four dates is more than 90 days
// ago: the day it was learned, the day it was last revised, the day a person last enabled it,
// and its last use in any record.
// Returns the names. A person can enable one again, and a pattern like it may be learned again.
export const retireUnused = (
  records: readonly RecordOfUses[],
  env: Env = process.env
): string[] => {
  if (!retireDue(env)) {
    return [];
  }
  mkdirSync(root(env), { recursive: true });
  writeFileSync(checkedMarker(env), "");
  const used = uses(records);
  const cutoff = new Date(Date.now() - UNUSED_DAYS * DAY_MS)
    .toISOString()
    .slice(0, 10);
  return listLearned(env)
    .filter(
      (skill) =>
        skill.origin === ORIGIN && DATE.test(skill.learned) && isInPlace(skill)
    )
    .flatMap((skill) => {
      const newest =
        [
          skill.learned,
          skill.revisedOn,
          enabledOn(skill),
          used.get(skill.name)?.last ?? "",
        ]
          .filter((date) => DATE.test(date))
          .toSorted()
          .at(-1) ?? "";
      if (newest >= cutoff) {
        return [];
      }
      try {
        return rename(skill.path, "on", "unused") ? [skill.name] : [];
      } catch {
        return [];
      }
    });
};
