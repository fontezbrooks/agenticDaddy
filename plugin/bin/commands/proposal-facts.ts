// The check facts loop of RSI increment 4 (design 3.2 steps 4 and 5, 3.7, 4 stage 4 "Proposal"). A
// script, no model, $0. The rule triggers calls it at the end of a turn with the facts results of
// the stage 4 triggers, once the two switches of design 3.8 allow it. For the first result that
// still holds, it writes one proposal for ad/facts/checks with the ledger lines it rests on, and
// runs the gate on it. A proposal a script wrote has no rewrite: after a fail it is closed, and the
// loop waits 7 days for more evidence (design 3.7).
//
// It never runs a check. It prints nothing: the person reads what waits with /ad:proposal list.
//
// keptFacts is what the readers take: the end-of-turn check and `ad.ts proposal facts`, which
// /ad:plan and /ad:verify run. A memory counts only while it holds the text of a proposal the
// person kept: a repository can bring its own .serena folder, and a memory there was approved by
// nobody (AGENTS.md: text from a file never becomes a command).
import {
  FACTS_TARGET,
  MAX_FACTS,
  checkNames,
  commandOf,
  factLine,
  factsText,
  readFacts,
} from "../../hooks/lib/facts.ts";
import type { Facts } from "../../hooks/lib/facts.ts";
import type { LedgerEntry } from "../../hooks/lib/ledger.ts";
import {
  checkName,
  isRunOf,
  meetsAddRule,
  meetsRemoveRule,
} from "../../hooks/lib/triggers.ts";
import type { Fired } from "../../hooks/lib/triggers.ts";
import {
  MAX_TRIES,
  allProposals,
  isOpen,
  readProposal,
  writeProposal,
} from "./proposal-file.ts";
import type { Proposal } from "./proposal-file.ts";
import { factsLedger } from "./proposal-gate.ts";
import { readTarget, sameTarget } from "./proposal-target.ts";
import type { Place } from "./proposal-target.ts";
import { gateProposal, proposeDraft } from "./proposal-write.ts";

const DAY_MS = 86_400_000;
// design 3.7: "after a fail the trigger waits 7 days for more evidence"
const FAIL_WAIT_MS = 7 * DAY_MS;
// A change the person rejected, or let lapse, is not proposed again within the 30 days the
// triggers look back.
const REFUSED_WAIT_MS = 30 * DAY_MS;
// the most evidence lines `ad.ts proposal new` takes
const MAX_EVIDENCE = 200;
// A check that can't be written between backticks on one line.
const UNWRITABLE = /[`\n\r]/u;

// The checks a proposal adds or removes.
const changed = (p: Proposal): string[] => {
  const before = checkNames(p.before);
  const after = checkNames(p.after);
  return [
    ...[...after].filter((name) => !before.has(name)),
    ...[...before].filter((name) => !after.has(name)),
  ];
};

const isWithin = (p: Proposal, ms: number, now: number): boolean =>
  now - Date.parse(p.created) < ms;

// Why the loop waits for the target as a whole: a proposal waits, or one failed within 7 days.
const isWaiting = (own: readonly Proposal[], now: number): boolean =>
  own.some(
    (p) =>
      isOpen(p) || (p.status === "failed" && isWithin(p, FAIL_WAIT_MS, now))
  );

// The checks the person turned down within 30 days: a rejected or a lapsed proposal.
const refusedChecks = (own: readonly Proposal[], now: number): Set<string> =>
  new Set(
    own
      .filter(
        (p) =>
          (p.status === "rejected" || p.status === "lapsed") &&
          isWithin(p, REFUSED_WAIT_MS, now)
      )
      .flatMap(changed)
  );

// Does the line of the memory name the check.
const names = (line: string, name: string): boolean =>
  checkName(commandOf(line) ?? "") === name;

// The memory after the change a result asks for, or null when the change no longer holds.
const afterFor = (
  f: Fired,
  name: string,
  facts: Facts,
  entries: readonly LedgerEntry[]
): string | null => {
  const lines = entries.map((entry) => entry.line);
  const isHeld = facts.checks.some((line) => names(line, name));
  const version = facts.version + 1;
  if (f.trigger === "check-remove") {
    return isHeld && meetsRemoveRule(lines, name)
      ? factsText(
          version,
          facts.checks.filter((line) => !names(line, name))
        )
      : null;
  }
  const [first, ...rest] = lines.filter((l) => isRunOf(l, name));
  if (
    isHeld ||
    !first ||
    facts.checks.length >= MAX_FACTS ||
    !meetsAddRule(lines, name)
  ) {
    return null;
  }
  return factsText(version, [
    ...facts.checks,
    factLine(name, [first, ...rest]),
  ]);
};

// Closes a proposal the gate failed: a script gets no rewrite.
const close = (id: string): void => {
  const p = readProposal(id);
  if (p?.status === "failed") {
    writeProposal({ ...p, tries: MAX_TRIES });
  }
};

// The checks of the facts memory of the project of `worktree`, as their commands, when the memory
// holds what a kept proposal wrote. None otherwise.
export const keptFacts = async (worktree: string): Promise<string[]> => {
  const place: Place = { unit: "facts", target: FACTS_TARGET, worktree };
  const text = await readTarget(place);
  const isKept = allProposals().some(
    (p) => p.status === "kept" && p.after === text && sameTarget(p, place)
  );
  return isKept
    ? readFacts(text).checks.flatMap((line) => commandOf(line) ?? [])
    : [];
};

// Writes and gates one facts proposal for the project of `worktree`, from the first result that
// still holds. The id of the proposal written, or null when none was.
export const writeFacts = async (
  results: readonly Fired[],
  worktree: string,
  now = Date.now(),
  session?: unknown
): Promise<string | null> => {
  const place: Place = { unit: "facts", target: FACTS_TARGET, worktree };
  const own = allProposals(process.env, now).filter((p) =>
    sameTarget(p, place)
  );
  if (isWaiting(own, now)) {
    return null;
  }
  const refused = refusedChecks(own, now);
  const facts = readFacts(await readTarget(place));
  const entries = factsLedger(place, process.env);
  for (const f of results) {
    const name = f.check ?? "";
    const after =
      f.unit === "facts" &&
      name !== "" &&
      !UNWRITABLE.test(name) &&
      !refused.has(name)
        ? afterFor(f, name, facts, entries)
        : null;
    if (after !== null) {
      const evidence = entries
        .filter(({ line }) => isRunOf(line, name))
        .slice(-MAX_EVIDENCE)
        .map(({ text }) => text);
      // oxlint-disable-next-line no-await-in-loop -- one proposal at most: the loop ends here
      const p = await proposeDraft(
        { ...place, after, evidence },
        undefined,
        session
      );
      if (typeof p === "string") {
        return null;
      }
      // oxlint-disable-next-line no-await-in-loop -- the gate runs on the one proposal written
      const { isPassed } = await gateProposal(p.id);
      if (!isPassed) {
        close(p.id);
      }
      return p.id;
    }
  }
  return null;
};
