// What starts learning: three signals in a stretch of the transcript, found with no model.
//   debugging    a check failed three times and passed after an edit, or the person reported a
//                fault, something was edited, and a check passed or the person went on.
//   research     four lookups, and then an edit or another prompt: it was used or decided.
//   correction   the person corrected what the assistant understood or how it works.
// A signal only decides whether a run is paid for. Whether there is a pattern is the run's to
// say. The numbers were set on a month of real transcripts (plan 2026-12-15-learning-automatic.md).
// ponytail: word lists and counts, English only. A correction in other words waits for the next
// signal in the session. Ask a small model when that turns out to miss too much.
//
// The patterns with the i flag keep it without u: with u and i, ſ (U+017F) matches s and the
// Kelvin sign (U+212A) matches k, so a pattern would match text it does not match today.
import { at, isRecord } from "./read.ts";
import type { UnknownRecord } from "./read.ts";
import { commandOf, parts } from "./shell.ts";
import { typedText } from "./transcript.ts";

const FAILURES = 3;
const LOOKUPS = 4;
// a correction is said at the start of a prompt, and a long prompt is a new job
const OPENING = 600;
// Records kept on both sides of what a signal is about: what the assistant said before and after it.
const NEARBY = 6;
// a brief for a whole job names errors too
const REPORT_LENGTH = 1500;

const EDIT_TOOLS: ReadonlySet<unknown> = new Set([
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
]);
const LOOKUP_TOOL =
  // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
  /^(?:WebSearch|WebFetch)$|query-docs|tavily|web_search|web_fetch/i;
// oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
const RESEARCH_AGENT = /research|web-fetch|docs-lookup|guide/i;
const FILE_WRITE =
  /\bsed\s+-i|\btee\s|\bgit apply\b|\bpatch\s|writeFileSync|\.write_text\(|>\s*[\w./~$"{}-]+\.\w+/u;
// First words that say nothing about the work: shell plumbing, searches, version control.
const PLUMBING: ReadonlySet<string> = new Set(
  [
    "cd export set source echo printf ls cat grep rg find head tail sed awk wc which test true false sleep mkdir rm cp mv touch",
    "diff cmp jq ps kill pkill pgrep stat file for if while do then done fi read open until local return sort uniq cut tr xargs tee date trap wait",
    // ad.mjs: the name of ad.ts before the TypeScript port, in an old record
    "type env printenv chmod else case esac exit git gh glab ad.ts ad.mjs orca",
  ]
    .join(" ")
    .split(" ")
);
// Programs that check something with no argument. Another one alone, such as the python3 of a heredoc, is no check.
const RUNS_ALONE: ReadonlySet<string> = new Set([
  "pytest",
  "tsc",
  "jest",
  "vitest",
  "eslint",
  "make",
]);
const PROGRAM = /^[A-Za-z][\w.-]*$/u;
// A heredoc's body is text. The rest of its first line still belongs to the command.
const HEREDOC =
  /<<-?\s*(?<quote>['"]?)(?<tag>\w+)\k<quote>(?<rest>[^\n]*)\n[\s\S]*?\n\s*\k<tag>(?=\n|$)/gu;
// What a failed check prints. A command that ends in "| tail" exits 0 whatever the check did.
const FAILED_OUTPUT =
  /\b[1-9]\d* (?:tests? )?(?:failed|failing|failures?)\b|^(?:ℹ|#) fail [1-9]|\bTraceback \(most recent|\berror TS\d+|^(?:✖|FAIL)\s|^\w*Error: /mu;
const OUTPUT_END = 3000;
const NOT_A_TARGET = /^[-\d>&]/u;
const EXIT_CODE = /^Exit code \d+/u;

const FAULT =
  // oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
  /\b(?:bugs?|broken|breaks|crash\w*|fail(?:s|ed|ing)?|errors?|exception|does(?:n't| not) work|not working|wrong (?:value|result|output|number)|(?:the|root|its) cause|find out why|reproduce|troubleshoot|debug\w*)\b/i;
// oxlint-disable-next-line require-unicode-regexp -- i flag: u would add ſ and K (see the top)
const CORRECTION = new RegExp(
  [
    // "No, …" at the start of a prompt, a line or a sentence. "2. No, 8 is fine" answers a numbered question.
    String.raw`(?:^|\n|[^\d\s][.!?]\s+(?:but )?)(?:no|nope|wrong|stop|wait)\b(?! (?:need|problem|rush|worries))[ ,.!]`,
    String.raw`\b(?:but|please) stop\b`,
    String.raw`\b(?:that(?:'s| is)|this is|it(?:'s| is)|you(?:'re| are)) (?:not (?:what|right|correct|how)|wrong|incorrect)\b`,
    String.raw`\bnot what i\b`,
    String.raw`\bi (?:meant|said|already told you|never (?:said|asked)|did(?:n't| not) (?:ask|say|mean|want)|do want)\b`,
    String.raw`\bmis+(?:understood|understand\w*|read)\b`,
    String.raw`\byou (?:missed|forgot|ignored|misread|should(?:n't| not)? have|did(?:n't| not))\b`,
    String.raw`\bactually,? (?:i|we|it|no|the)\b`,
    String.raw`\bwhy (?:did|are|would|didn't) you\b`,
  ].join("|"),
  "i"
);

// a message from another agent (Orca)
const AGENT_MESSAGE = /^─{2,} ?From:/u;
// what Orca puts in front of a prompt
const ORCA_NOTE = /^\[Orca:[\s\S]*?\](?=\s*(?:\n|$))\s*/u;
const CURLY_APOSTROPHE = /’/gu;

// What a person typed in this prompt: empty when it came from another agent or from Orca.
const fromPerson = (text: string): string =>
  AGENT_MESSAGE.test(text)
    ? ""
    : text.replace(ORCA_NOTE, "").replaceAll(CURLY_APOSTROPHE, "'");

// The last part of a path, as "tsc" of "node_modules/.bin/tsc".
const lastPart = (path: string): string =>
  path.slice(path.lastIndexOf("/") + 1);

// The check a command runs, as "node --test" or "npx tsc": its first program that is not
// plumbing, with its first argument. Read past timeout, env and the other wrappers in front, so
// "timeout 600 npm test" is the same check as "npm test". Null when there is none.
const checkOf = (command: string): string | null => {
  for (const { text } of parts(command.replaceAll(HEREDOC, " $<rest>"))) {
    const [first = "", ...args] = commandOf(text).words;
    const program = lastPart(first);
    if (!PROGRAM.test(program) || PLUMBING.has(program)) {
      continue;
    }
    const argument = args.find((arg) => !NOT_A_TARGET.test(arg)) ?? "";
    const target = args.includes("--test") ? "--test" : lastPart(argument);
    if (target || RUNS_ALONE.has(program)) {
      return `${program} ${target}`.trim();
    }
  }
  return null;
};

const resultText = (content: unknown): string => {
  if (typeof content === "string") {
    return content;
  }
  return Array.isArray(content)
    ? content.map((part: unknown) => at(part, "text") ?? "").join("\n")
    : "";
};

// What a person typed, at the record it came from.
interface PromptStep {
  readonly prompt: string;
  readonly at: number;
}

// One tool call as what the signals need. `failed` is null when the call has no result yet,
// or was refused and so never ran.
interface ToolStep {
  readonly check: string | null;
  readonly isEdit: boolean;
  readonly isLookup: boolean;
  readonly failed: boolean | null;
  readonly at: number;
}

type Step = PromptStep | ToolStep;

const step = (
  name: string,
  input: unknown,
  result: unknown,
  index: number
): ToolStep => {
  const given = at(input, "command");
  const command = name === "Bash" && typeof given === "string" ? given : "";
  const output = resultText(at(result, "content"));
  const isError = Boolean(at(result, "is_error"));
  const ran = result && !(isError && command && !EXIT_CODE.test(output));
  const agent = String(at(input, "subagent_type") ?? "");
  return {
    check: command ? checkOf(command) : null,
    isEdit: !isError && (EDIT_TOOLS.has(name) || FILE_WRITE.test(command)),
    isLookup:
      !isError &&
      (LOOKUP_TOOL.test(name) ||
        (name === "Agent" && RESEARCH_AGENT.test(agent))),
    failed: ran
      ? isError || FAILED_OUTPUT.test(output.slice(-OUTPUT_END))
      : null,
    at: index,
  };
};

// The blocks of a record's content, with the empty ones left out.
const blocksOf = (record: UnknownRecord): unknown[] => {
  const content = at(record, "message", "content");
  return Array.isArray(content) ? content.filter(Boolean) : [];
};

interface Indexed {
  readonly record: UnknownRecord;
  readonly index: number;
}

const resultsOf = (main: readonly Indexed[]): Map<unknown, unknown> => {
  const results = new Map<unknown, unknown>();
  for (const { record } of main) {
    if (record.type !== "user") {
      continue;
    }
    for (const block of blocksOf(record)) {
      if (at(block, "type") === "tool_result") {
        results.set(at(block, "tool_use_id"), block);
      }
    }
  }
  return results;
};

const toolSteps = (
  { record, index }: Indexed,
  results: ReadonlyMap<unknown, unknown>
): ToolStep[] =>
  blocksOf(record).flatMap((block) => {
    const name = at(block, "name");
    return at(block, "type") === "tool_use" && typeof name === "string"
      ? [step(name, at(block, "input"), results.get(at(block, "id")), index)]
      : [];
  });

// The stretch in order: { prompt } for what a person typed, and one step for each tool call.
// `at` is the record it came from.
const stepsOf = (records: readonly unknown[]): Step[] => {
  const main = records.flatMap((record, index): Indexed[] =>
    isRecord(record) && record.message && !record.isSidechain
      ? [{ record, index }]
      : []
  );
  const results = resultsOf(main);
  return main.flatMap((item): Step[] => {
    const { record, index } = item;
    if (record.type === "user") {
      const text =
        record.isMeta || record.isCompactSummary
          ? null
          : typedText(at(record, "message", "content"));
      return text ? [{ prompt: fromPerson(text), at: index }] : [];
    }
    return record.type === "assistant" ? toolSteps(item, results) : [];
  });
};

export type SignalName = "debugging" | "research" | "correction";

export interface Span {
  readonly name: SignalName;
  readonly from: number;
  readonly to: number;
}

export interface Signals {
  readonly seen: SignalName[];
  readonly isOpen: boolean;
  readonly spans: Span[];
}

interface Failing {
  readonly times: number;
  readonly edits: number;
  readonly from: number;
}

interface Reported {
  readonly edits: number;
  readonly from: number;
}

// The state of one pass over the steps of a stretch.
interface Pass {
  // check -> { times, edits, from } since it last passed
  readonly failing: Map<string, Failing>;
  readonly spans: Span[];
  // { edits, from } since the person reported a fault
  reported: Reported | null;
  // the records of the lookups nothing was made of yet
  lookups: readonly number[];
  // the last prompt: what a correction is about starts there
  asked: number;
  // the prompt that was misread
  correctedFrom: number | null;
  hasWork: boolean;
}

const find = (pass: Pass, name: SignalName, from: number, to: number): void => {
  pass.spans.push({ name, from, to });
};

// The first lookup nothing was made of yet. Only read when there are LOOKUPS of them.
const firstLookup = (pass: Pass): number => pass.lookups[0] ?? 0;

const onPrompt = (pass: Pass, { prompt, at: index }: PromptStep): void => {
  if (!prompt) {
    return;
  }
  const corrects = pass.hasWork && CORRECTION.test(prompt.slice(0, OPENING));
  const reports = prompt.length <= REPORT_LENGTH && FAULT.test(prompt);
  if (pass.reported?.edits && !corrects && !reports) {
    find(pass, "debugging", pass.reported.from, index);
  }
  if (pass.lookups.length >= LOOKUPS) {
    find(pass, "research", firstLookup(pass), index);
    pass.lookups = [];
  }
  if (corrects) {
    pass.correctedFrom ??= pass.asked;
  } else if (pass.correctedFrom !== null) {
    find(pass, "correction", pass.correctedFrom, index);
    pass.correctedFrom = null;
  }
  if (reports) {
    pass.reported = { edits: 0, from: index };
  } else if (!corrects) {
    pass.reported = null;
  }
  pass.asked = index;
  pass.hasWork = true;
};

const onEdit = (pass: Pass, index: number): void => {
  if (pass.lookups.length >= LOOKUPS) {
    find(pass, "research", firstLookup(pass), index);
    pass.lookups = [];
  }
  if (pass.reported) {
    pass.reported = { ...pass.reported, edits: pass.reported.edits + 1 };
  }
  for (const [name, entry] of pass.failing) {
    pass.failing.set(name, { ...entry, edits: entry.edits + 1 });
  }
};

const onCheck = (
  pass: Pass,
  check: string,
  failed: boolean,
  index: number
): void => {
  const before = pass.failing.get(check);
  if (failed) {
    pass.failing.set(check, {
      times: (before?.times ?? 0) + 1,
      edits: before?.edits ?? 0,
      from: before?.from ?? index,
    });
    return;
  }
  if (before !== undefined && before.times >= FAILURES && before.edits > 0) {
    find(pass, "debugging", before.from, index);
  }
  if (pass.reported?.edits) {
    find(pass, "debugging", pass.reported.from, index);
    pass.reported = null;
  }
  pass.failing.delete(check);
};

const onTool = (pass: Pass, tool: ToolStep): void => {
  pass.hasWork = true;
  if (tool.isLookup) {
    pass.lookups = [...pass.lookups, tool.at];
  }
  if (tool.isEdit) {
    onEdit(pass, tool.at);
  }
  if (tool.check && tool.failed !== null) {
    onCheck(pass, tool.check, tool.failed, tool.at);
  }
};

const NAMES: readonly SignalName[] = ["debugging", "research", "correction"];

// { seen, isOpen, spans }: the signals of the stretch, whether the last thing the person typed
// corrects something, and for each signal the records it is about. While it is open the next
// try may be wrong too, so a run would read half of the story. `ending` is for a compaction or
// an end, after which nobody answers: what waits counts.
export const signals = (
  records: readonly unknown[],
  { ending = false }: { readonly ending?: boolean } = {}
): Signals => {
  const pass: Pass = {
    failing: new Map(),
    spans: [],
    reported: null,
    lookups: [],
    asked: 0,
    correctedFrom: null,
    hasWork: false,
  };
  for (const item of stepsOf(records)) {
    if ("prompt" in item) {
      onPrompt(pass, item);
    } else {
      onTool(pass, item);
    }
  }
  if (ending && pass.lookups.length >= LOOKUPS) {
    find(pass, "research", firstLookup(pass), records.length);
  }
  if (pass.correctedFrom !== null) {
    find(pass, "correction", pass.correctedFrom, records.length);
  }
  const names = new Set(pass.spans.map((span) => span.name));
  return {
    seen: NAMES.filter((name) => names.has(name)),
    isOpen: pass.correctedFrom !== null && !ending,
    spans: pass.spans,
  };
};

// The records the signals are about, with what was said around each one and the prompt it
// answers, however far back that is. This is what a run reads of a stretch that is too long to
// send whole.
export const around = (
  records: readonly unknown[],
  spans: readonly Span[]
): unknown[] => {
  const prompts = stepsOf(records).flatMap((item) =>
    "prompt" in item && item.prompt ? [item.at] : []
  );
  const asked = new Set(
    spans.map(({ from }) => prompts.findLast((index) => index <= from))
  );
  return records.filter(
    (_, i) =>
      asked.has(i) ||
      spans.some(({ from, to }) => i >= from - NEARBY && i <= to + NEARBY)
  );
};
