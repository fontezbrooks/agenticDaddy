// Reads the transcript Claude Code writes (JSONL): the whole file for the session record,
// and from a byte offset for learning, which also cuts what it read down to a digest.
// Both go through one reader that takes the file in pieces: a transcript holds every request
// body, so a long session's file is hundreds of megabytes, more than one string can hold.
// A line is JSON from outside: it is parsed into unknown and read with read.ts.
import { closeSync, fstatSync, openSync, readSync } from "node:fs";

import { MASK, mask, maskCommand } from "./mask.ts";
import { at, isRecord, textAt } from "./read.ts";
import type { UnknownRecord } from "./read.ts";

// A character beyond U+FFFF is two UTF-16 units. A cut between them keeps half of it, so a start
// that would end inside one ends before it, and an end that would start inside one starts after it.
const isPairAt = (text: string, index: number): boolean =>
  (text.codePointAt(index) ?? 0) > 0xff_ff;
const headOf = (text: string, end: number): string =>
  text.slice(0, isPairAt(text, end - 1) ? end - 1 : end);
const tailOf = (text: string, start: number): string =>
  text.slice(isPairAt(text, start - 1) ? start + 1 : start);

const MAX_PROMPTS = 30;
const PROMPT_LENGTH = 200;
// Text the harness puts in a user record that nobody typed.
const NOT_TYPED =
  /^(?:<(?:local-command-|system-reminder|task-notification|bash-|user-prompt-submit-hook)|\[Request interrupted)/u;
const COMMAND_NAME = /<command-name>(?<name>[^<]+)<\/command-name>/u;
const COMMAND_ARGS = /<command-args>(?<args>[\s\S]*?)<\/command-args>/u;

// A record of the transcript: one parsed line that is an object.
export type TranscriptRecord = UnknownRecord;

// A typed slash command is stored as <command-name>/ad:task</command-name><command-args>x</command-args>.
// A prompt typed in Orca, or one with a pasted image, is a list of blocks. A list with a tool
// result in it is not a prompt. A skill expansion is a list too: its record is marked isMeta,
// which the callers leave out.
export const typedText = (content: unknown): string | null => {
  const isList =
    Array.isArray(content) &&
    !content.some((block: unknown) => at(block, "type") === "tool_result");
  const text: unknown = isList
    ? content
        .filter((block: unknown) => at(block, "type") === "text")
        .map((block: unknown) => at(block, "text"))
        .join("\n")
    : content;
  if (typeof text !== "string" || text === "") {
    return null;
  }
  const name = text.match(COMMAND_NAME)?.groups?.name;
  if (name !== undefined) {
    const args = text.match(COMMAND_ARGS)?.groups?.args ?? "";
    return `${name} ${args}`.trim();
  }
  return NOT_TYPED.test(text) ? null : text;
};

// A prompt typed while Claude works is stored as an attachment, and never as a user record.
// It comes back as one. Every other record comes back as it is.
const asPrompt = (record: unknown): unknown => {
  const queued =
    at(record, "type") === "attachment" ? at(record, "attachment") : null;
  if (
    at(queued, "type") !== "queued_command" ||
    at(queued, "commandMode") !== "prompt" ||
    at(queued, "origin") ||
    at(queued, "isMeta")
  ) {
    return record;
  }
  return {
    type: "user",
    timestamp: at(record, "timestamp"),
    isSidechain: at(record, "isSidechain"),
    message: { content: at(queued, "prompt") },
  };
};

const READ_BYTES = 8 * 1024 * 1024;
const LINE_FEED = 0x0a;

interface Piece {
  readonly offset: number;
  readonly isRewritten: boolean;
}

// Hands `onLines` the file's whole lines from byte `from` to its end, a piece at a time, and
// returns the offset after the last whole line. A last line with no line break yet is handed
// over only with `tail`, and never counted in the offset. `from` past the end of the file
// means the file was rewritten: then it reads from 0.
// Throws when the file can't be opened, also when the path is not text.
// ponytail: a line longer than a piece is carried from read to read and copied each time.
// Lines are a few megabytes at most. Skip a line past some length if one ever is not.
const eachPiece = (
  file: unknown,
  from: number,
  chunk: number,
  onLines: (text: string) => void,
  { tail = false }: { readonly tail?: boolean } = {}
): Piece => {
  if (typeof file !== "string") {
    throw new TypeError("the transcript path is not text");
  }
  const fd = openSync(file, "r");
  try {
    const { size } = fstatSync(fd);
    let stopped = size < from ? 0 : from;
    let carry = Buffer.alloc(0);
    for (let position = stopped; position < size;) {
      const piece = Buffer.alloc(Math.min(chunk, size - position));
      readSync(fd, piece, 0, piece.length, position);
      position += piece.length;
      const data = carry.length > 0 ? Buffer.concat([carry, piece]) : piece;
      // a line break is one byte, and never inside a character
      const end = data.lastIndexOf(LINE_FEED) + 1;
      if (end > 0) {
        onLines(data.subarray(0, end).toString("utf-8"));
        stopped += end;
      }
      carry = data.subarray(end);
    }
    if (tail && carry.length > 0) {
      onLines(carry.toString("utf-8"));
    }
    return { offset: stopped, isRewritten: size < from };
  } finally {
    closeSync(fd);
  }
};

// Is a record of this turn in the transcript? Every user record has its turn's promptId.
// False for a missing file: the first prompt of a session comes before it.
export const holdsTurn = (file: unknown, turn: string): boolean => {
  let isFound = false;
  try {
    eachPiece(file, 0, READ_BYTES, (text) => {
      isFound ||= text.includes(`"promptId":"${turn}"`);
    });
  } catch {
    // unreadable: the prompt_id alone decides
  }
  return isFound;
};

export interface TranscriptSummary {
  readonly prompts: string[];
  readonly skills: string[];
  // The text of the last assistant text block, as it is in the transcript.
  lastAssistant: unknown;
  // The timestamps of the first and the last record, as they are in the transcript.
  start: unknown;
  end: unknown;
}

const noteAssistant = (result: TranscriptSummary, content: unknown[]): void => {
  for (const block of content) {
    const type = at(block, "type");
    const skill = textAt(block, "input", "skill");
    if (type === "tool_use" && at(block, "name") === "Skill" && skill) {
      result.skills.push(skill);
    }
    const text = at(block, "text");
    if (type === "text" && text) {
      result.lastAssistant = text;
    }
  }
};

const note = (result: TranscriptSummary, line: string): void => {
  let record: unknown;
  try {
    record = asPrompt(JSON.parse(line));
  } catch {
    return;
  }
  if (!isRecord(record) || record.isSidechain) {
    return;
  }
  if (record.timestamp) {
    result.start ??= record.timestamp;
    result.end = record.timestamp;
  }
  const content = at(record, "message", "content");
  if (record.type === "user" && !record.isMeta && !record.isCompactSummary) {
    const text = typedText(content);
    // Masked whole, then cut: a cut can take away the part the masker knows a secret by.
    if (text && result.prompts.length < MAX_PROMPTS) {
      result.prompts.push(headOf(mask(text), PROMPT_LENGTH));
    }
  } else if (record.type === "assistant" && Array.isArray(content)) {
    noteAssistant(result, content);
  }
};

// What the session record needs from the whole transcript. It keeps nothing else, so its
// memory does not grow with the file. A last line with no line break is read too: half
// written, it is not JSON and is skipped like any broken line.
export const readTranscript = (
  file: unknown,
  { chunk = READ_BYTES }: { readonly chunk?: number } = {}
): TranscriptSummary => {
  const result: TranscriptSummary = {
    prompts: [],
    skills: [],
    lastAssistant: "",
    start: null,
    end: null,
  };
  try {
    eachPiece(
      file,
      0,
      chunk,
      (text) => {
        for (const line of text.split("\n")) {
          note(result, line);
        }
      },
      { tail: true }
    );
  } catch {
    // a missing or unreadable file: what was read so far, which is nothing for a missing one
  }
  return result;
};

// The records learning reads. The rest of a transcript is most of its bytes: request bodies,
// attachments, file snapshots.
const KEPT: ReadonlySet<unknown> = new Set(["user", "assistant", "system"]);

const keptRecords = (text: string): TranscriptRecord[] =>
  text.split("\n").flatMap((line) => {
    try {
      const record = asPrompt(JSON.parse(line));
      return isRecord(record) && KEPT.has(record.type) ? [record] : [];
    } catch {
      return [];
    }
  });

export interface Stretch {
  readonly records: TranscriptRecord[];
  readonly offset: number;
}

// The user, assistant and system records from byte `offset` to the end of the last whole
// line, and the offset where it stopped. A line with no line break yet is left for the next
// read.
// Claude Code only adds to a transcript (plan, spike S4). If the file is shorter than the
// offset anyway, it was rewritten: then the stretch is what follows the newest compaction
// boundary, or the whole file when it has none.
export const readFrom = (
  file: unknown,
  offset = 0,
  { chunk = READ_BYTES }: { readonly chunk?: number } = {}
): Stretch => {
  try {
    const records: TranscriptRecord[] = [];
    const read = eachPiece(file, offset, chunk, (text) => {
      for (const record of keptRecords(text)) {
        records.push(record);
      }
    });
    const boundary = read.isRewritten
      ? records.findLastIndex(
          (r) => r.type === "system" && r.subtype === "compact_boundary"
        )
      : -1;
    return { records: records.slice(boundary + 1), offset: read.offset };
  } catch {
    return { records: [], offset };
  }
};

// --- the digest: the stretch as text for the learning run, made with no model ---

// The size that keeps a month of learning under $20 (learning review, measured 2026-12-15).
export const DIGEST_TOTAL = 50_000;
const WHOLE = Number.POSITIVE_INFINITY;

type FieldKind = "bulk" | "talk";
type Limits = Readonly<Record<FieldKind, number>>;

// How a stretch that is longer than the digest may be is fitted. A step gives the length a
// field may have: "bulk" is what a tool returned and the content of an edit or a write,
// "talk" is a typed prompt, the model's own text and the target of a tool call. The first
// step that fits is used, so bulk gives way before talk does. When the last step is still
// too long, the oldest entries are dropped.
const STEPS: readonly [Limits, ...Limits[]] = [
  { bulk: WHOLE, talk: WHOLE },
  { bulk: 8000, talk: WHOLE },
  { bulk: 2000, talk: WHOLE },
  { bulk: 500, talk: 4000 },
  { bulk: 150, talk: 2000 },
];
// A field that is cut keeps its start and its end: a compiler says what is wrong at the
// start of its output, a test runner at the end.
const HEAD_SHARE = 0.6;
// a cut that saves less than its own marker takes is not made
const MARKER_ROOM = 60;

// The line and paragraph separators and "next line": a model reads each as a line break.
const SEPARATORS = String.fromCodePoint(0x20_28, 0x20_29, 0x85);
const LINE_BREAK = new RegExp(String.raw`\r\n?|[${SEPARATORS}\v\f]`, "gu");
const NEW_LINE = /\n/gu;
// Every line of a field after its first is indented. So a line that starts with USER:,
// CLAUDE: or TOOL:, or with the name of a call's field, was written by this module: a web
// page or a file that holds such a line can't pass for the person or for a tool call.
const inside = (text: string): string =>
  text.replaceAll(LINE_BREAK, "\n").replaceAll(NEW_LINE, "\n    ");

const fit = (text: string, limit: number): string => {
  if (text.length <= limit + MARKER_ROOM) {
    return text;
  }
  const head = Math.ceil(limit * HEAD_SHARE);
  return `${headOf(text, head)} [… ${(text.length - limit).toLocaleString("en-US")} characters left out …] ${tailOf(text, text.length - (limit - head))}`;
};

const resultText = (content: unknown): string => {
  if (typeof content === "string") {
    return content;
  }
  return Array.isArray(content)
    ? content.map((part: unknown) => at(part, "text") ?? "").join("\n")
    : "";
};
const TARGETS = [
  "command",
  "file_path",
  "notebook_path",
  "path",
  "pattern",
  "skill",
  "url",
  "query",
];
const FIELD_NAME = /^[A-Za-z0-9_]{1,40}$/u;
// The names the masker knows an assignment by. Here the name is the key, so the value alone would pass.
// oxlint-disable-next-line require-unicode-regexp -- i flag: with u, ſ (U+017F) and K (U+212A) would match s and k
const SECRET_KEY = /secret|token|password|passwd|api[_-]?key/i;
const EXIT_CODE = /^Exit code (?<code>\d+)/u;

// " -> ok", " -> exit 1" or " -> error". Empty when the result is not written yet.
const outcome = (result: unknown): string => {
  if (!result) {
    return "";
  }
  if (!at(result, "is_error")) {
    return " -> ok";
  }
  const code = resultText(at(result, "content")).match(EXIT_CODE)?.groups?.code;
  return code === undefined ? " -> error" : ` -> exit ${code}`;
};

interface Field {
  readonly label: string;
  readonly kind: FieldKind;
  readonly text: string;
  readonly after?: string;
}

// The own fields of a tool call's input, in their order. Not an object: none.
const inputEntries = (input: unknown): [string, unknown][] =>
  typeof input === "object" && input !== null ? Object.entries(input) : [];

// Each string of a list or an object masked, for its JSON.
const maskStrings = (_: string, part: unknown): unknown =>
  typeof part === "string" ? mask(part) : part;

// One tool call as fields: its name and what it was aimed at, every other text it was given
// (the old and new text of an edit, the content of a write), and what it returned. Each field
// is masked whole here, before anything is cut: a cut can take away the part the masker
// knows a secret by, such as the @ after a URL's password.
const toolFields = (block: unknown, result: unknown): Field[] => {
  const entries = inputEntries(at(block, "input"));
  const input = new Map(entries);
  const targetKey = TARGETS.find(
    (key) => input.get(key) !== undefined && input.get(key) !== null
  );
  const masker = targetKey === "command" ? maskCommand : mask;
  const target = targetKey ? input.get(targetKey) : "";
  const fields: Field[] = [
    {
      label: "TOOL: ",
      kind: "talk",
      text: masker(`${String(at(block, "name"))} ${String(target)}`.trim()),
      after: outcome(result),
    },
  ];
  for (const [key, value] of entries) {
    if (
      key === targetKey ||
      value === null ||
      (typeof value !== "string" && typeof value !== "object")
    ) {
      continue;
    }
    // A list or an object is masked string by string first: in its JSON every quote has a backslash, which hides an assignment.
    const text =
      typeof value === "string" ? value : JSON.stringify(value, maskStrings);
    if (text) {
      fields.push({
        label: `  ${FIELD_NAME.test(key) ? key : "input"}: `,
        kind: "bulk",
        text: SECRET_KEY.test(key) ? MASK : mask(text),
      });
    }
  }
  const returned = result ? resultText(at(result, "content")) : "";
  if (returned) {
    fields.push({ label: "  result: ", kind: "bulk", text: mask(returned) });
  }
  return fields;
};

export interface Digest {
  readonly text: string;
  readonly prompts: number;
  readonly talk: number;
  readonly leftOut: {
    readonly step: number;
    readonly fields: number;
    readonly characters: number;
    readonly entries: number;
  };
}

// The tool results of a stretch by the id of their call.
const resultsOf = (
  main: readonly TranscriptRecord[]
): Map<unknown, unknown> => {
  const results = new Map<unknown, unknown>();
  for (const record of main) {
    const content = at(record, "message", "content");
    if (record.type !== "user" || !Array.isArray(content)) {
      continue;
    }
    for (const block of content) {
      if (at(block, "type") === "tool_result") {
        results.set(at(block, "tool_use_id"), block);
      }
    }
  }
  return results;
};

// The entries of a stretch, each a list of fields, and the count of typed prompts in it.
const entriesOf = (
  main: readonly TranscriptRecord[]
): { entries: Field[][]; prompts: number } => {
  const results = resultsOf(main);
  const entries: Field[][] = [];
  let prompts = 0;
  for (const record of main) {
    const content = at(record, "message", "content");
    if (record.type === "user" && !record.isMeta && !record.isCompactSummary) {
      const text = typedText(content);
      if (!text) {
        continue;
      }
      prompts += 1;
      entries.push([{ label: "USER: ", kind: "talk", text: mask(text) }]);
    } else if (record.type === "assistant" && Array.isArray(content)) {
      for (const block of content) {
        const text = at(block, "text");
        if (at(block, "type") === "text" && text) {
          entries.push([{ label: "CLAUDE: ", kind: "talk", text: mask(text) }]);
        }
        if (at(block, "type") === "tool_use") {
          entries.push(toolFields(block, results.get(at(block, "id"))));
        }
      }
    }
  }
  return { entries, prompts };
};

// The entries as text with the limits of one step, and how many fields were cut.
const render = (
  entries: readonly Field[][],
  limits: Limits
): { texts: string[]; fields: number } => {
  let fields = 0;
  const texts = entries.map((entry) =>
    entry
      .map((field) => {
        const text = fit(field.text, limits[field.kind]);
        if (text !== field.text) {
          fields += 1;
        }
        return `${field.label}${inside(text)}${field.after ?? ""}\n`;
      })
      .join("")
  );
  return { texts, fields };
};

const lengthOf = (texts: readonly string[]): number => {
  let sum = 0;
  for (const text of texts) {
    sum += text.length;
  }
  return sum;
};

// The first step that fits, or the last one when none does. `whole` is the length with no cut.
const fitted = (
  entries: readonly Field[][],
  total: number
): { step: number; texts: string[]; fields: number; whole: number } => {
  const [first, ...rest] = STEPS;
  let chosen = { step: 0, ...render(entries, first) };
  const whole = lengthOf(chosen.texts);
  for (const [index, limits] of rest.entries()) {
    if (lengthOf(chosen.texts) <= total) {
      break;
    }
    chosen = { step: index + 1, ...render(entries, limits) };
  }
  return { ...chosen, whole };
};

// The stretch as text for the learning run: what the person typed, what the model said, and
// each tool call with what it was given and what it returned. Left out: the model's thinking,
// images, hook output, attachments and the records of sub-agents.
// Returns the text, the count of typed prompts in the whole stretch, `talk` (the characters
// of prompts, the model's text and tool-call lines, before any cut), and `leftOut`: the step
// that was used, how many fields were cut, how many characters did not go in, and how many of
// the oldest entries were dropped. All four are 0 when the stretch went in whole.
export const digest = (
  records: readonly unknown[],
  { total = DIGEST_TOTAL }: { readonly total?: number } = {}
): Digest => {
  const main = records.filter(
    (record): record is TranscriptRecord =>
      isRecord(record) && !record.isSidechain
  );
  const { entries, prompts } = entriesOf(main);
  let talk = 0;
  for (const field of entries.flat()) {
    talk += field.kind === "talk" ? field.text.length : 0;
  }
  const { step, texts, fields, whole } = fitted(entries, total);
  // The newest entries that fit, each whole.
  let first = texts.length;
  for (
    let size = 0;
    first > 0 && size + (texts[first - 1] ?? "").length <= total;
    first -= 1
  ) {
    size += (texts[first - 1] ?? "").length;
  }
  // One entry longer than the whole digest: its start is kept.
  const isOneTooLong = first === texts.length && texts.length > 0;
  const text = isOneTooLong
    ? headOf(texts.at(-1) ?? "", total)
    : texts.slice(first).join("");
  const dropped = isOneTooLong ? texts.length - 1 : first;
  return {
    text,
    prompts,
    talk,
    leftOut: {
      step,
      fields,
      characters: Math.max(0, whole - text.length),
      entries: dropped,
    },
  };
};
