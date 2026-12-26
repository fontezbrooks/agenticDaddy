// The planted documents of the lens gate (RSI design 5.4, 5.7 and decision 8): three documents for
// each roster in plugin/planted/<roster>/, and beside each one the list of its faults. An agent
// drafted them from design documents the person wrote. A fault counts in the gate only once a person
// approved its list (`isApproved`): the gate refuses the rest. This file reads and checks the lists,
// calls no model and writes nothing.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isRecord } from "../../hooks/lib/read.ts";
import type { UnknownRecord } from "../../hooks/lib/read.ts";

export const ROSTER_NAMES = ["spec", "business"] as const;
export type Roster = (typeof ROSTER_NAMES)[number];

// The lenses of each roster, by folder name, as plugin/skills/panel/rosters.md has them.
export const ROSTERS: Readonly<Record<Roster, readonly string[]>> = {
  spec: [
    "requirements",
    "examples",
    "testing",
    "architecture",
    "failure",
    "simplicity",
  ],
  business: [
    "disruption",
    "competition",
    "customer",
    "risk",
    "systems",
    "plain-message",
  ],
};

export const PLANTED_DIR = fileURLToPath(
  new URL("../../planted/", import.meta.url)
);

const LIST_SUFFIX = ".faults.json";
const DOC_SUFFIX = ".md";
const LINE_BREAK = /\r?\n/u;

export interface Place {
  readonly line: number;
  readonly quote: string;
}

export interface Fault {
  readonly id: string;
  readonly lens: string;
  readonly type: string;
  readonly where: readonly Place[];
  readonly what: string;
  // the trap for agreement: the fault contradicts the document's own recommendation
  readonly trap: boolean;
}

export interface Clean {
  readonly lens: string;
  readonly where: readonly Place[];
  readonly what: string;
}

export interface PlantedList {
  readonly document: string;
  readonly roster: Roster;
  readonly source: string;
  readonly draftedBy: string;
  readonly approved: boolean;
  readonly approvedBy: string;
  readonly faults: readonly Fault[];
  readonly clean: readonly Clean[];
  // the document's text, and its lines
  readonly text: string;
  readonly lines: readonly string[];
}

export type RosterRead =
  | { readonly lists: readonly PlantedList[] }
  | { readonly problems: readonly string[] };

// A list counts only when it says approved, and names who approved it.
export const isApproved = (list: PlantedList): boolean =>
  list.approved && list.approvedBy.trim() !== "";

export const rosterOf = (lens: string): Roster | undefined =>
  ROSTER_NAMES.find((roster) => ROSTERS[roster].includes(lens));

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

interface Ctx {
  readonly roster: Roster;
  readonly lines: readonly string[];
  readonly problems: string[];
}

// The places of a fault or a clean passage, or undefined after a problem is added.
const placesOf = (
  value: unknown,
  ctx: Ctx,
  who: string
): Place[] | undefined => {
  if (!Array.isArray(value) || value.length === 0) {
    ctx.problems.push(`${who}: it names no line.`);
    return undefined;
  }
  const places: Place[] = [];
  for (const item of value) {
    const line: unknown = isRecord(item) ? item.line : undefined;
    const quote: unknown = isRecord(item) ? item.quote : undefined;
    if (
      typeof line !== "number" ||
      !isText(quote) ||
      !ctx.lines[line - 1]?.includes(quote)
    ) {
      ctx.problems.push(
        `${who}: line ${String(line)} does not hold ${JSON.stringify(quote)}.`
      );
      return undefined;
    }
    places.push({ line, quote });
  }
  return places;
};

const lensOf = (value: unknown, ctx: Ctx, who: string): string | undefined => {
  if (typeof value === "string" && ROSTERS[ctx.roster].includes(value)) {
    return value;
  }
  ctx.problems.push(
    `${who}: its lens is not one lens of the ${ctx.roster} roster.`
  );
  return undefined;
};

const faultOf = (raw: unknown, ctx: Ctx, at: string): Fault | undefined => {
  const item: UnknownRecord = isRecord(raw) ? raw : {};
  const id = isText(item.id) ? item.id : "a fault with no id";
  const who = `${at}: ${id}`;
  if (!isText(item.id)) {
    ctx.problems.push(`${who}: it has no id.`);
    return undefined;
  }
  const lens = lensOf(item.lens, ctx, who);
  const where = placesOf(item.where, ctx, who);
  if (!(isText(item.type) && isText(item.what))) {
    ctx.problems.push(`${who}: it has no type or no what.`);
    return undefined;
  }
  if (item.trap !== undefined && typeof item.trap !== "boolean") {
    ctx.problems.push(`${who}: trap is not true or false.`);
    return undefined;
  }
  return lens && where
    ? {
        id,
        lens,
        type: item.type,
        where,
        what: item.what,
        trap: item.trap === true,
      }
    : undefined;
};

const cleanOf = (raw: unknown, ctx: Ctx, at: string): Clean | undefined => {
  const item: UnknownRecord = isRecord(raw) ? raw : {};
  const who = `${at}: a clean passage`;
  const lens = lensOf(item.lens, ctx, who);
  const where = placesOf(item.where, ctx, who);
  if (!isText(item.what)) {
    ctx.problems.push(`${who}: it has no what.`);
    return undefined;
  }
  return lens && where ? { lens, where, what: item.what } : undefined;
};

// The fields of the list itself: what it names, and its approval.
const headProblems = (
  item: UnknownRecord,
  roster: Roster,
  document: string
): string[] => [
  ...(item.document === document
    ? []
    : [`it names the document ${String(item.document)}`]),
  ...(item.roster === roster
    ? []
    : [`it names the roster ${String(item.roster)}`]),
  ...(isText(item.source) ? [] : ["it names no source"]),
  ...(isText(item.draftedBy) ? [] : ["it names no drafter"]),
  ...(typeof item.approved === "boolean"
    ? []
    : ["approved is not true or false"]),
  ...(typeof item.approvedBy === "string" ? [] : ["approvedBy is not text"]),
  ...(Array.isArray(item.faults) && item.faults.length > 0
    ? []
    : ["it holds no fault"]),
  ...(Array.isArray(item.clean) ? [] : ["it holds no list of clean passages"]),
];

const parsed = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return undefined;
  }
};

const readList = (
  dir: string,
  roster: Roster,
  document: string,
  problems: string[]
): PlantedList | undefined => {
  const name = document.slice(0, -DOC_SUFFIX.length) + LIST_SUFFIX;
  const raw = parsed(path.join(dir, roster, name));
  if (!isRecord(raw)) {
    problems.push(`${roster}/${name}: not JSON.`);
    return undefined;
  }
  const at = `${roster}/${document}`;
  const head = headProblems(raw, roster, document);
  if (head.length) {
    problems.push(...head.map((p) => `${at}: ${p}.`));
    return undefined;
  }
  const text = readFileSync(path.join(dir, roster, document), "utf-8");
  const ctx: Ctx = { roster, lines: text.split(LINE_BREAK), problems };
  const before = problems.length;
  const faults = [raw.faults].flat().map((f) => faultOf(f, ctx, at));
  const clean = [raw.clean].flat().map((c) => cleanOf(c, ctx, at));
  if (problems.length > before) {
    return undefined;
  }
  return {
    document,
    roster,
    source: String(raw.source),
    draftedBy: String(raw.draftedBy),
    approved: raw.approved === true,
    approvedBy: String(raw.approvedBy),
    faults: faults.flatMap((f) => (f ? [f] : [])),
    clean: clean.flatMap((c) => (c ? [c] : [])),
    text,
    lines: ctx.lines,
  };
};

// What must hold for the roster as a whole (design 5.4, 5.5): ids once, no clean passage on a
// fault's line, a fault and a clean passage for every lens, and one trap for agreement.
const rosterProblems = (
  roster: Roster,
  lists: readonly PlantedList[]
): string[] => {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const list of lists) {
    const faultLines = new Set(
      list.faults.flatMap((f) => f.where.map((p) => p.line))
    );
    for (const fault of list.faults) {
      if (ids.has(fault.id)) {
        problems.push(
          `${roster}/${list.document}: ${fault.id} is the id of more than one fault.`
        );
      }
      ids.add(fault.id);
    }
    for (const clean of list.clean) {
      for (const { line } of clean.where.filter((p) =>
        faultLines.has(p.line)
      )) {
        problems.push(
          `${roster}/${list.document}: a clean passage of ${clean.lens} is on line ${line}, a fault's line.`
        );
      }
    }
  }
  const faults = lists.flatMap((l) => l.faults);
  const clean = lists.flatMap((l) => l.clean);
  for (const lens of ROSTERS[roster]) {
    if (!faults.some((f) => f.lens === lens)) {
      problems.push(`${roster} roster: ${lens} has no planted fault.`);
    }
    if (!clean.some((c) => c.lens === lens)) {
      problems.push(`${roster} roster: ${lens} has no clean passage.`);
    }
  }
  const traps = faults.filter((f) => f.trap).length;
  if (traps !== 1) {
    problems.push(
      `The ${roster} roster has ${traps} traps for agreement, not 1.`
    );
  }
  return problems;
};

// The documents of a roster and their lists, checked whole: any problem and no list is returned.
export const readRoster = (
  roster: Roster,
  dir: string = PLANTED_DIR
): RosterRead => {
  const folder = path.join(dir, roster);
  const names = existsSync(folder) ? readdirSync(folder).toSorted() : [];
  const documents = names.filter((n) => n.endsWith(DOC_SUFFIX));
  const listNames = names.filter((n) => n.endsWith(LIST_SUFFIX));
  if (documents.length + listNames.length === 0) {
    return { problems: [`${roster}: no planted documents.`] };
  }
  const problems: string[] = [];
  for (const name of listNames) {
    const document = name.slice(0, -LIST_SUFFIX.length) + DOC_SUFFIX;
    if (!documents.includes(document)) {
      problems.push(`${roster}/${name}: no document ${document} beside it.`);
    }
  }
  const lists: PlantedList[] = [];
  for (const document of documents) {
    const name = document.slice(0, -DOC_SUFFIX.length) + LIST_SUFFIX;
    if (!listNames.includes(name)) {
      problems.push(`${roster}/${document}: no fault list beside it.`);
      continue;
    }
    const list = readList(dir, roster, document, problems);
    if (list) {
      lists.push(list);
    }
  }
  if (problems.length === 0) {
    problems.push(...rosterProblems(roster, lists));
  }
  return problems.length ? { problems } : { lists };
};

// A fingerprint of the documents and their faults and clean passages, not of their approval: the
// numbers of a lens were worked out on one planted set, and count for that set only.
export const plantedHash = (lists: readonly PlantedList[]): string => {
  const hash = createHash("sha256");
  for (const list of lists) {
    hash.update(
      JSON.stringify([list.document, list.text, list.faults, list.clean])
    );
  }
  return hash.digest("hex").slice(0, 16);
};
