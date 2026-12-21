// Who wrote the text of a prompt. Claude Code's `source` can't say: a prompt typed in the Orca
// app and one from `claude -p` are both `sdk`. So this goes by the text.
// ponytail: Orca's environment does not mark an automation, and Orca adds nothing to the prompt of
// one that runs on a schedule (Orca 1.4.310). So a scheduled automation is known only when its own
// prompt starts with the sentence below. The README says so. Use the environment when it can tell.
import { typedText } from "./transcript.ts";

// The start of the prompt, after Orca's notes: a person can name an automation in a message.
const AUTOMATION =
  /^(?:(?:You are running as|This is) an unattended Orca automation|Below is a conversation log|Look around: find what is waiting on your owner|Tidy-up: tidy your memory)\b/u;
// The notes Orca puts in front of a turn it starts on an event or at a set time.
const ORCA_STARTED =
  /^\[Orca event: |^\[Orca: (?:it is \S+, the time you were asked to act at|the deadline \S+ came before the event you were waiting for|nothing you were waiting for came within)\b/u;
// Turns Claude Code starts by itself. Any other value, or none, says nothing about who typed.
export const NOT_TYPED: ReadonlySet<unknown> = new Set([
  "system",
  "loop_wakeup",
  "schedule_wakeup",
  "poll_event",
]);
// Orca sends it by itself
const COMPACT = /^\/compact\b/u;
// At the start of any line: Orca puts its own notes in front of a message.
const FROM_AN_AGENT =
  /^─{2,} ?From:|^You are working inside Orca, a multi-agent IDE\b/mu;
// The brief that starts an Orca worker: it opens with this sentence, after Orca's notes.
const WORKER_BRIEF = /^You are working inside Orca, a multi-agent IDE\b/u;
const NOTE_START =
  /^\[(?:Orca(?: rules update)?:|Your (?:SOUL|MEMORY)\.md|Your memory\/)/u;
const [OPEN, CLOSE] = ["<<<\n", "\n>>>"];
const FIRST_TEXT = /\S|$/u;

// Where the block that opens at `from` ends, or -1.
const blockEnd = (text: string, from: number): number => {
  const found = text.indexOf(CLOSE, from + OPEN.length - 1);
  return found === -1 ? -1 : found + CLOSE.length;
};

// Where the note at the start of the text ends: "[Orca: …]", with the ] at the end of a line,
// and often a block between <<< and >>> in it or after it. 0 when there is none.
// One pass, no pattern over the whole text: a person waits for this, and a paste can be long.
const noteEnd = (text: string): number => {
  if (!NOTE_START.test(text)) {
    return 0;
  }
  const next = /<<<\n|\][ \t]*(?=\n|$)/gu;
  for (let found = next.exec(text); found; found = next.exec(text)) {
    if (found[0] !== OPEN) {
      const after =
        next.lastIndex + text.slice(next.lastIndex).search(FIRST_TEXT);
      return text.startsWith(OPEN, after)
        ? Math.max(after, blockEnd(text, after))
        : after;
    }
    next.lastIndex = blockEnd(text, found.index);
    if (next.lastIndex <= found.index) {
      return 0;
    }
  }
  return 0;
};

export const withoutNotes = (prompt: string): string => {
  let text = prompt.trim();
  for (let end = noteEnd(text); end > 0; end = noteEnd(text)) {
    text = text.slice(end).trimStart();
  }
  return text;
};

// Looks at Orca's notes one by one and then at the prompt itself, and never past its start: a
// person can paste an event into a message.
const isAutomation = (prompt: string): boolean => {
  let text = prompt.trim();
  for (
    let end = noteEnd(text);
    end > 0 && !ORCA_STARTED.test(text);
    end = noteEnd(text)
  ) {
    text = text.slice(end).trimStart();
  }
  return ORCA_STARTED.test(text) || AUTOMATION.test(text);
};
const isFromAgent = (prompt: string): boolean => FROM_AN_AGENT.test(prompt);

// The words a person typed, with no note in front. Empty when a program wrote the prompt.
export const typedByPerson = (prompt: unknown): string => {
  if (
    typeof prompt !== "string" ||
    isFromAgent(prompt) ||
    isAutomation(prompt)
  ) {
    return "";
  }
  return withoutNotes(typedText(prompt) ?? "");
};

export type Writer = "automation" | "person";

// 'automation', 'person', or null when the prompt says nothing about who is there: mail from an
// agent, a background task that ended, a wake-up. Those leave things as they were.
export const writerOf = ({
  prompt,
  source,
}: {
  readonly prompt?: unknown;
  readonly source?: unknown;
}): Writer | null => {
  if (typeof prompt !== "string" || NOT_TYPED.has(source)) {
    return null;
  }
  if (isAutomation(prompt)) {
    return "automation";
  }
  const text = typedByPerson(prompt);
  return text === "" || COMPACT.test(text) ? null : "person";
};

// An Orca worker's brief: writerOf() says null for it, as an agent wrote it, but it starts work like
// a person's first prompt does. A turn Claude Code starts by itself is never one.
export const isWorkerBrief = ({
  prompt,
  source,
}: {
  readonly prompt?: unknown;
  readonly source?: unknown;
}): boolean =>
  typeof prompt === "string" &&
  !NOT_TYPED.has(source) &&
  WORKER_BRIEF.test(withoutNotes(prompt));
