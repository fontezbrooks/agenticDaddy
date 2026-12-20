// The session record (plugin spec 9): a fixed header that a plain line scan can filter
// on, then the body. Everything goes through the masker before it leaves this module.
import { mask, maskCommand } from "./mask.ts";

const HEADER = [
  "session",
  "kind",
  "project",
  "worktree",
  "branch",
  "date",
  "start",
  "end",
  "plan",
  "progress",
] as const;
type HeaderKey = (typeof HEADER)[number];

const LIMITS = { prompt: 200, verbArgs: 200, lastMessage: 1000 } as const;
// The first word of the block a brainstorm ends with (plugin spec 6.1). The next session plans from it.
const LANDED = /^Landed:/gmu;
const LINE_BREAKS = /\s*[\r\n]+\s*/gu;

// What a record is built from. The values come from the state, the transcript and the hook
// input as they are, so each one is turned into text here.
export interface RecordFields {
  readonly session?: unknown;
  readonly kind?: unknown;
  readonly project?: unknown;
  readonly worktree?: unknown;
  readonly branch?: unknown;
  readonly start?: unknown;
  readonly end?: unknown;
  readonly plan?: unknown;
  readonly progress?: unknown;
  readonly summary?: unknown;
  readonly notes?: readonly unknown[];
  readonly rulings?: readonly unknown[];
  readonly lastMessage?: unknown;
  readonly changed?: readonly unknown[];
  readonly checks?: readonly {
    readonly command: unknown;
    readonly exit: unknown;
  }[];
  readonly verbs?: readonly {
    readonly verb?: unknown;
    readonly args?: unknown;
  }[];
  readonly skills?: readonly string[];
  readonly learned?: readonly {
    readonly name: string;
    readonly result: string;
  }[];
  readonly prompts?: readonly unknown[];
}

const oneLine = (value: unknown): string =>
  String(value ?? "")
    .replaceAll(LINE_BREAKS, " ")
    .trim();
const list = <T>(
  items: readonly T[] | undefined,
  render: (item: T) => unknown = (item) => item
): string =>
  items?.length
    ? items.map((item) => `- ${oneLine(render(item))}`).join("\n")
    : "- none";

const learnedUses = (skills: readonly string[] = []): string[] => {
  const counts = new Map<string, number>();
  for (const name of skills) {
    if (name.startsWith("learned-")) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts].map(([name, n]) => `${name} (${n})`);
};

// One line a name: what learning wrote in this session, as { name, result }. A skill that
// was new in this session stays "new" when a later run updated it.
const learnedWritten = (
  entries: readonly { readonly name: string; readonly result: string }[] = []
): string[] => {
  const results = new Map<string, string>();
  for (const { name, result } of entries) {
    if (results.get(name) !== "new") {
      results.set(name, result);
    }
  }
  return [...results].map(([name, result]) => `${name} (${result})`);
};

// The part of the last message the record keeps: from the last line that starts with
// "Landed:" when there is one, so a long reply does not lose its block, else from the start.
const kept = (message: string): string => {
  const from = [...message.matchAll(LANDED)].at(-1)?.index ?? 0;
  return message.slice(from, from + LIMITS.lastMessage);
};

export const buildRecord = (fields: RecordFields): string => {
  const date = String(fields.start ?? fields.end ?? "").slice(0, 10);
  const f = { ...fields, date };
  const header = (key: HeaderKey): unknown => f[key];
  // Each field that is cut is masked whole first: a cut can take away the part the masker knows a secret by.
  const lastMessage = kept(mask(String(f.lastMessage ?? "")));
  const questions = lastMessage
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.endsWith("?"));
  const prompts = (f.prompts ?? []).map((p) =>
    mask(String(p)).slice(0, LIMITS.prompt)
  );
  const text = [
    "---",
    ...HEADER.map((key) => `${key}: ${oneLine(header(key))}`),
    "---",
    `# Session ${f.date} ${oneLine(f.project)}`,
    "## Summary",
    f.summary || "none",
    "## Notes",
    list(f.notes),
    "## Rulings",
    list(f.rulings),
    // The parts the next session needs most come first: load trims a long record from the end.
    "## Last message",
    lastMessage || "none",
    "## Open questions",
    list(questions),
    "## Changed files",
    list(f.changed),
    "## Checks",
    list(
      f.checks,
      (c) => `\`${maskCommand(c.command)}\` exit ${String(c.exit)}`
    ),
    "## Verbs typed",
    list(
      f.verbs,
      (v) =>
        `/ad:${String(v.verb)} ${mask(String(v.args ?? "")).slice(0, LIMITS.verbArgs)}`
    ),
    "## Learned skills used",
    list(learnedUses(f.skills)),
    "## Learned skills written",
    list(learnedWritten(f.learned)),
    "## First prompt",
    oneLine(prompts[0]) || "none",
    "## Prompts typed",
    list(prompts),
    "",
  ].join("\n");
  return mask(text);
};

// The header as an object, or null when the text has none.
export const parseHeader = (text: unknown): Record<string, string> | null => {
  const lines = String(text).split("\n");
  if (lines[0] !== "---") {
    return null;
  }
  const end = lines.indexOf("---", 1);
  if (end === -1) {
    return null;
  }
  const header: Record<string, string> = {};
  for (const line of lines.slice(1, end)) {
    const colon = line.indexOf(":");
    if (colon > 0) {
      header[line.slice(0, colon)] = line.slice(colon + 1).trim();
    }
  }
  return header;
};

// The titles buildRecord writes. A line in a summary or a message that only looks like a
// heading is not one of them, so it stays in its section.
const TITLES: ReadonlySet<string> = new Set([
  "Summary",
  "Notes",
  "Rulings",
  "Last message",
  "Open questions",
  "Changed files",
  "Checks",
  "Verbs typed",
  "Learned skills used",
  "Learned skills written",
  "First prompt",
  "Prompts typed",
]);

export interface ParsedRecord {
  readonly header: Record<string, string>;
  readonly body: string;
  readonly sections: Record<string, string>;
}

// The header, the body under it, and the body's sections by title. Null when the text has no header.
export const parseRecord = (text: unknown): ParsedRecord | null => {
  const header = parseHeader(text);
  if (!header) {
    return null;
  }
  const lines = String(text).split("\n");
  const body = lines.slice(lines.indexOf("---", 1) + 1);
  const sections: Record<string, string[]> = {};
  let current: string[] | null = null;
  for (const line of body) {
    if (line.startsWith("## ") && TITLES.has(line.slice(3))) {
      current = [];
      sections[line.slice(3)] = current;
    } else if (current) {
      current.push(line);
    }
  }
  return {
    header,
    body: body.join("\n"),
    sections: Object.fromEntries(
      Object.entries(sections).map(([name, part]) => [
        name,
        part.join("\n").trim(),
      ])
    ),
  };
};
