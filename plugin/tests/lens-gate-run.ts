// What the lens gate tests share: a copy of the shipped planted documents in a temporary folder, a
// way to change one fault list there, the outputs of a lens built from the lists, and the stored
// numbers of a lens in the test's temporary home. The shipped lists are never changed.
import { cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { PLUGIN, tmp, write } from "./helpers.ts";

export const SHIPPED = path.join(PLUGIN, "planted");
export const ROSTER_NAMES = ["spec", "business"] as const;
const MD = /\.md$/u;

export interface ListPlace {
  line: number;
  quote: string;
}
export interface ListFault {
  id: string;
  lens: unknown;
  type: string;
  where: ListPlace[];
  what: string;
  trap?: unknown;
}
export interface ListClean {
  lens: unknown;
  where: ListPlace[];
  what: string;
}
export interface FaultList {
  document: string;
  roster: string;
  source: string;
  draftedBy: string;
  drafted: string;
  approved: unknown;
  approvedBy: unknown;
  faults: ListFault[];
  clean: ListClean[];
}

const listFile = (dir: string, roster: string, document: string): string =>
  path.join(dir, roster, document.replace(MD, ".faults.json"));

// The fault list files of a roster, by name.
export const listFiles = (dir: string, roster: string): string[] =>
  readdirSync(path.join(dir, roster))
    .filter((name) => name.endsWith(".faults.json"))
    .toSorted();

export const readList = (
  dir: string,
  roster: string,
  document: string
): FaultList =>
  JSON.parse(readFileSync(listFile(dir, roster, document), "utf-8"));

export const listsOf = (dir: string, roster: string): FaultList[] =>
  listFiles(dir, roster).map((name) =>
    JSON.parse(readFileSync(path.join(dir, roster, name), "utf-8"))
  );

// Writes a list to the file of its roster and document, or to `file` when the list was changed.
export const writeList = (
  dir: string,
  list: FaultList,
  file = listFile(dir, list.roster, list.document)
): void => {
  writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`);
};

// Changes one list of the copy: `change` gets a parsed copy and returns the new list.
export const editList = (
  dir: string,
  roster: string,
  document: string,
  change: (list: FaultList) => FaultList
): void => {
  writeList(
    dir,
    change(readList(dir, roster, document)),
    listFile(dir, roster, document)
  );
};

// A copy of the shipped planted folder. With `approved`, every list of the copy says a person
// approved it: a test stands in for the person, in the copy only.
export const copyPlanted = (approved = false): string => {
  const dir = path.join(tmp("ad-planted-"), "planted");
  cpSync(SHIPPED, dir, { recursive: true });
  if (approved) {
    for (const roster of ROSTER_NAMES) {
      for (const list of listsOf(dir, roster)) {
        writeList(dir, { ...list, approved: true, approvedBy: "a test" });
      }
    }
  }
  return dir;
};

export interface Finding {
  quote: string;
}
// What a lens said on each document of a roster: document name, then its findings.
export type Outputs = Record<string, Finding[]>;

type Item = ListFault | ListClean;

// The first quote of each fault and clean passage that `pick` keeps, on each document of the roster.
export const outputsFrom = (
  dir: string,
  roster: string,
  pick: (item: Item, kind: "fault" | "clean") => boolean
): Outputs =>
  Object.fromEntries(
    listsOf(dir, roster).map((list) => [
      list.document,
      [
        ...list.faults.filter((f) => pick(f, "fault")),
        ...list.clean.filter((c) => pick(c, "clean")),
      ].map((item) => ({ quote: item.where[0]?.quote ?? "" })),
    ])
  );

export interface Numbers {
  own: number;
  clean: number;
  others: number;
  trap: boolean;
}

export const lensDir = (home: string, lens: string): string =>
  path.join(home, ".claude", "agenticdaddy", "panel", lens);

// The numbers a lens has on record, in the test's home: by version, and the planted set they were
// worked out on.
export const writeNumbers = (
  home: string,
  lens: string,
  planted: string,
  versions: Record<string, Numbers>
): string =>
  write(
    path.join(lensDir(home, lens), "numbers.json"),
    `${JSON.stringify({ planted, versions }, null, 2)}\n`
  );

export const writeLessons = (
  home: string,
  lens: string,
  text: string
): string => write(path.join(lensDir(home, lens), "lessons.md"), text);
