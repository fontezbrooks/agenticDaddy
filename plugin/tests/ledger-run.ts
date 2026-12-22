// Shared by the ledger tests: the lines of a temporary home, and the id a plan file has in them.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export interface Line {
  readonly [key: string]: unknown;
  readonly event?: unknown;
}

export const outcomesDir = (home: string): string =>
  path.join(home, ".claude", "agenticdaddy", "outcomes");

// Every line of every month file, in the order they were written.
export const ledgerOf = (home: string): Line[] => {
  const dir = outcomesDir(home);
  return existsSync(dir)
    ? readdirSync(dir)
        .toSorted()
        .flatMap((name) =>
          readFileSync(path.join(dir, name), "utf-8")
            .split("\n")
            .filter(Boolean)
            .map((line): Line => JSON.parse(line))
        )
    : [];
};

// The raw text of the ledger, for a test that looks for a value anywhere in it.
export const ledgerText = (home: string): string => {
  const dir = outcomesDir(home);
  return existsSync(dir)
    ? readdirSync(dir)
        .map((name) => readFileSync(path.join(dir, name), "utf-8"))
        .join("")
    : "";
};

// The lines of one event, with the fields a test compares: no time, session or project.
export const eventsOf = (home: string, event?: string): Line[] =>
  ledgerOf(home)
    .filter((line) => event === undefined || line.event === event)
    .map(({ at: _at, session: _s, project: _p, ...rest }) => rest);

// The id of a plan file in the ledger, worked out here by hand: sha256 of the path, 12 characters.
export const idOf = (file: string): string =>
  createHash("sha256").update(path.resolve(file)).digest("hex").slice(0, 12);
