// What starts learning: three signals in a stretch of the transcript, found with no model.
//   debugging    a check failed three times and passed after an edit, or the person reported a
//                fault, something was edited, and a check passed or the person went on.
//   research     four lookups, and then an edit or another prompt: it was used or decided.
//   correction   the person corrected what the assistant understood or how it works.
// A signal only decides whether a run is paid for. Whether there is a pattern is the run's to
// say. The numbers were set on a month of real transcripts (plan 2026-12-15-learning-automatic.md).
// ponytail: word lists and counts, English only. A correction in other words waits for the next
// signal in the session. Ask a small model when that turns out to miss too much.
import { typedText } from './transcript.mjs';
import { parts, words } from './shell.mjs';

const FAILURES = 3;
const LOOKUPS = 4;
const OPENING = 600; // a correction is said at the start of a prompt, and a long prompt is a new job
// Records kept on both sides of what a signal is about: what the assistant said before and after it.
const NEARBY = 6;
const REPORT_LENGTH = 1500; // a brief for a whole job names errors too

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const LOOKUP_TOOL = /^(?:WebSearch|WebFetch)$|query-docs|tavily|web_search|web_fetch/i;
const RESEARCH_AGENT = /research|web-fetch|docs-lookup|guide/i;
const FILE_WRITE = /\bsed\s+-i|\btee\s|\bgit apply\b|\bpatch\s|writeFileSync|\.write_text\(|>\s*[\w./~$"{}-]+\.\w+/;
// First words that say nothing about the work: shell plumbing, searches, version control.
const PLUMBING = new Set(('cd export set source echo printf ls cat grep rg find head tail sed awk wc which test true false sleep mkdir rm cp mv touch '
  + 'diff cmp jq ps kill pkill pgrep stat file for if while do then done fi read open until local return sort uniq cut tr xargs tee date trap wait '
  + 'type env printenv chmod else case esac exit git gh glab ad.mjs orca').split(' '));
// Programs that check something with no argument. Another one alone, such as the python3 of a heredoc, is no check.
const RUNS_ALONE = new Set(['pytest', 'tsc', 'jest', 'vitest', 'eslint', 'make']);
const PROGRAM = /^[A-Za-z][\w.-]*$/;
// A heredoc's body is text. The rest of its first line still belongs to the command.
const HEREDOC = /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g;
// What a failed check prints. A command that ends in "| tail" exits 0 whatever the check did.
const FAILED_OUTPUT = /\b[1-9]\d* (?:tests? )?(?:failed|failing|failures?)\b|^(?:ℹ|#) fail [1-9]|\bTraceback \(most recent|\berror TS\d+|^(?:✖|FAIL)\s|^\w*Error: /m;
const OUTPUT_END = 3000;

const FAULT = /\b(?:bugs?|broken|breaks|crash\w*|fail(?:s|ed|ing)?|errors?|exception|does(?:n't| not) work|not working|wrong (?:value|result|output|number)|(?:the|root|its) cause|find out why|reproduce|troubleshoot|debug\w*)\b/i;
const CORRECTION = new RegExp([
  // "No, …" at the start of a prompt, a line or a sentence. "2. No, 8 is fine" answers a numbered question.
  '(?:^|\\n|[^\\d\\s][.!?]\\s+(?:but )?)(?:no|nope|wrong|stop|wait)\\b(?! (?:need|problem|rush|worries))[ ,.!]',
  '\\b(?:but|please) stop\\b',
  "\\b(?:that(?:'s| is)|this is|it(?:'s| is)|you(?:'re| are)) (?:not (?:what|right|correct|how)|wrong|incorrect)\\b",
  '\\bnot what i\\b',
  "\\bi (?:meant|said|already told you|never (?:said|asked)|did(?:n't| not) (?:ask|say|mean|want)|do want)\\b",
  '\\bmis+(?:understood|understand\\w*|read)\\b',
  "\\byou (?:missed|forgot|ignored|misread|should(?:n't| not)? have|did(?:n't| not))\\b",
  '\\bactually,? (?:i|we|it|no|the)\\b',
  "\\bwhy (?:did|are|would|didn't) you\\b",
].join('|'), 'i');

const AGENT_MESSAGE = /^─{2,} ?From:/; // a message from another agent (Orca)
const ORCA_NOTE = /^\[Orca:[\s\S]*?\](?=\s*(?:\n|$))\s*/; // what Orca puts in front of a prompt

// What a person typed in this prompt: empty when it came from another agent or from Orca.
const fromPerson = (text) => (AGENT_MESSAGE.test(text) ? '' : text.replace(ORCA_NOTE, '').replace(/’/g, "'"));

// The check a command runs, as "node --test" or "npx tsc": its first program that is not
// plumbing, with its first argument. Null when there is none.
function checkOf(command) {
  for (const { text } of parts(command.replace(HEREDOC, ' $3'))) {
    const [first = '', ...args] = words(text);
    const program = first.split('/').at(-1);
    if (!PROGRAM.test(program) || PLUMBING.has(program)) continue;
    const target = args.includes('--test') ? '--test' : args.find((arg) => !/^[-\d>&]/.test(arg))?.split('/').at(-1) ?? '';
    if (target || RUNS_ALONE.has(program)) return `${program} ${target}`.trim();
  }
  return null;
}

const resultText = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => part?.text ?? '').join('\n') : '');

// One tool call as what the signals need: { check, isEdit, isLookup, failed }. `failed` is
// null when the call has no result yet, or was refused and so never ran.
function step({ name, input }, result) {
  const command = name === 'Bash' && typeof input?.command === 'string' ? input.command : '';
  const output = resultText(result?.content);
  const isError = Boolean(result?.is_error);
  const ran = result && !(isError && command && !/^Exit code \d+/.test(output));
  return {
    check: command ? checkOf(command) : null,
    isEdit: !isError && (EDIT_TOOLS.has(name) || FILE_WRITE.test(command)),
    isLookup: !isError && (LOOKUP_TOOL.test(name) || (name === 'Agent' && RESEARCH_AGENT.test(input?.subagent_type ?? ''))),
    failed: ran ? isError || FAILED_OUTPUT.test(output.slice(-OUTPUT_END)) : null,
  };
}

// The stretch in order: { prompt } for what a person typed, and one step for each tool call.
// `at` is the record it came from.
function stepsOf(records) {
  const main = records.map((record, at) => ({ ...record, at })).filter((record) => record.message && !record.isSidechain);
  const blocks = (record) => (Array.isArray(record.message.content) ? record.message.content.filter(Boolean) : []);
  const results = new Map(main.filter((record) => record.type === 'user').flatMap(blocks).filter((block) => block.type === 'tool_result').map((block) => [block.tool_use_id, block]));
  return main.flatMap((record) => {
    if (record.type === 'user') {
      const text = record.isMeta || record.isCompactSummary ? null : typedText(record.message.content);
      return text ? [{ prompt: fromPerson(text), at: record.at }] : [];
    }
    if (record.type !== 'assistant') return [];
    return blocks(record).filter((block) => block.type === 'tool_use' && typeof block.name === 'string').map((block) => ({ ...step(block, results.get(block.id)), at: record.at }));
  });
}

// { seen, isOpen, spans }: the signals of the stretch, whether the last thing the person typed
// corrects something, and for each signal the records it is about. While it is open the next
// try may be wrong too, so a run would read half of the story. `ending` is for a compaction or
// an end, after which nobody answers: what waits counts.
export function signals(records, { ending = false } = {}) {
  const failing = new Map(); // check -> { times, edits, from } since it last passed
  const spans = [];
  const find = (name, from, to) => spans.push({ name, from, to });
  let reported = null; // { edits, from } since the person reported a fault
  let lookups = []; // the records of the lookups nothing was made of yet
  let asked = 0; // the last prompt: what a correction is about starts there
  let correctedFrom = null; // the prompt that was misread
  let hasWork = false;
  for (const { prompt, at, check, isEdit, isLookup, failed } of stepsOf(records)) {
    if (prompt !== undefined) {
      if (!prompt) continue;
      const corrects = hasWork && CORRECTION.test(prompt.slice(0, OPENING));
      const reports = prompt.length <= REPORT_LENGTH && FAULT.test(prompt);
      if (reported?.edits && !corrects && !reports) find('debugging', reported.from, at);
      if (lookups.length >= LOOKUPS) find('research', lookups[0], at);
      if (lookups.length >= LOOKUPS) lookups = [];
      if (corrects) correctedFrom ??= asked;
      else if (correctedFrom !== null) {
        find('correction', correctedFrom, at);
        correctedFrom = null;
      }
      reported = reports ? { edits: 0, from: at } : corrects ? reported : null;
      asked = at;
      hasWork = true;
      continue;
    }
    hasWork = true;
    if (isLookup) lookups = [...lookups, at];
    if (isEdit) {
      if (lookups.length >= LOOKUPS) {
        find('research', lookups[0], at);
        lookups = [];
      }
      if (reported) reported = { ...reported, edits: reported.edits + 1 };
      for (const [name, entry] of failing) failing.set(name, { ...entry, edits: entry.edits + 1 });
    }
    if (!check || failed === null) continue;
    const before = failing.get(check);
    if (failed) {
      failing.set(check, { times: (before?.times ?? 0) + 1, edits: before?.edits ?? 0, from: before?.from ?? at });
    } else {
      if (before?.times >= FAILURES && before.edits > 0) find('debugging', before.from, at);
      if (reported?.edits) {
        find('debugging', reported.from, at);
        reported = null;
      }
      failing.delete(check);
    }
  }
  if (ending && lookups.length >= LOOKUPS) find('research', lookups[0], records.length);
  if (correctedFrom !== null) find('correction', correctedFrom, records.length);
  const names = new Set(spans.map((span) => span.name));
  return { seen: ['debugging', 'research', 'correction'].filter((name) => names.has(name)), isOpen: correctedFrom !== null && !ending, spans };
}

// The records the signals are about, with what was said around each one and the prompt it
// answers, however far back that is. This is what a run reads of a stretch that is too long to
// send whole.
export function around(records, spans) {
  const prompts = stepsOf(records).filter((step) => step.prompt).map((step) => step.at);
  const asked = new Set(spans.map(({ from }) => prompts.findLast((at) => at <= from)));
  return records.filter((_, i) => asked.has(i) || spans.some(({ from, to }) => i >= from - NEARBY && i <= to + NEARBY));
}
