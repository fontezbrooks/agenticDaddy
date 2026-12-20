// Reads the transcript Claude Code writes (JSONL): the whole file for the session record,
// and from a byte offset for learning, which also cuts what it read down to a digest.
// Both go through one reader that takes the file in pieces: a transcript holds every request
// body, so a long session's file is hundreds of megabytes, more than one string can hold.
import { openSync, readSync, fstatSync, closeSync } from 'node:fs';
import { mask, maskCommand, MASK } from './mask.mjs';

const MAX_PROMPTS = 30;
const PROMPT_LENGTH = 200;
// Text the harness puts in a user record that nobody typed.
const NOT_TYPED = /^(?:<(local-command-|system-reminder|task-notification|bash-|user-prompt-submit-hook)|\[Request interrupted)/;

// A typed slash command is stored as <command-name>/ad:task</command-name><command-args>x</command-args>.
// A prompt typed in Orca, or one with a pasted image, is a list of blocks. A list with a tool
// result in it is not a prompt. A skill expansion is a list too: its record is marked isMeta,
// which the callers leave out.
export function typedText(content) {
  const isList = Array.isArray(content) && !content.some((block) => block?.type === 'tool_result');
  const text = isList ? content.filter((block) => block?.type === 'text').map((block) => block.text).join('\n') : content;
  if (typeof text !== 'string' || text === '') return null;
  const command = text.match(/<command-name>([^<]+)<\/command-name>/);
  if (command) {
    const args = text.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? '';
    return `${command[1]} ${args}`.trim();
  }
  return NOT_TYPED.test(text) ? null : text;
}

// A prompt typed while Claude works is stored as an attachment, and never as a user record.
// It comes back as one. Every other record comes back as it is.
function asPrompt(record) {
  const queued = record?.type === 'attachment' ? record.attachment : null;
  if (queued?.type !== 'queued_command' || queued.commandMode !== 'prompt' || queued.origin || queued.isMeta) return record;
  return { type: 'user', timestamp: record.timestamp, isSidechain: record.isSidechain, message: { content: queued.prompt } };
}

const READ_BYTES = 8 * 1024 * 1024;

// Hands `onLines` the file's whole lines from byte `from` to its end, a piece at a time, and
// returns the offset after the last whole line. A last line with no line break yet is handed
// over only with `tail`, and never counted in the offset. `from` past the end of the file
// means the file was rewritten: then it reads from 0.
// Throws when the file can't be opened.
// ponytail: a line longer than a piece is carried from read to read and copied each time.
// Lines are a few megabytes at most. Skip a line past some length if one ever is not.
function eachPiece(path, from, chunk, onLines, { tail = false } = {}) {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    let stopped = size < from ? 0 : from;
    let carry = Buffer.alloc(0);
    for (let position = stopped; position < size;) {
      const piece = Buffer.alloc(Math.min(chunk, size - position));
      readSync(fd, piece, 0, piece.length, position);
      position += piece.length;
      const data = carry.length ? Buffer.concat([carry, piece]) : piece;
      const end = data.lastIndexOf(0x0a) + 1; // a line break is one byte, and never inside a character
      if (end > 0) {
        onLines(data.subarray(0, end).toString('utf8'));
        stopped += end;
      }
      carry = data.subarray(end);
    }
    if (tail && carry.length) onLines(carry.toString('utf8'));
    return { offset: stopped, rewritten: size < from };
  } finally {
    closeSync(fd);
  }
}

// Is a record of this turn in the transcript? Every user record has its turn's promptId.
// False for a missing file: the first prompt of a session comes before it.
export function holdsTurn(path, turn) {
  let isFound = false;
  try {
    eachPiece(path, 0, READ_BYTES, (text) => { isFound ||= text.includes(`"promptId":"${turn}"`); });
  } catch {
    // unreadable: the prompt_id alone decides
  }
  return isFound;
}

// What the session record needs from the whole transcript. It keeps nothing else, so its
// memory does not grow with the file. A last line with no line break is read too: half
// written, it is not JSON and is skipped like any broken line.
export function readTranscript(path, { chunk = READ_BYTES } = {}) {
  const result = { prompts: [], skills: [], lastAssistant: '', start: null, end: null };
  try {
    eachPiece(path, 0, chunk, (text) => {
      for (const line of text.split('\n')) note(result, line);
    }, { tail: true });
  } catch {
    // a missing or unreadable file: what was read so far, which is nothing for a missing one
  }
  return result;
}

function note(result, line) {
  let record;
  try {
    record = asPrompt(JSON.parse(line));
  } catch {
    return;
  }
  if (!record || record.isSidechain) return;
  if (record.timestamp) {
    result.start ??= record.timestamp;
    result.end = record.timestamp;
  }
  const content = record.message?.content;
  if (record.type === 'user' && !record.isMeta && !record.isCompactSummary) {
    const text = typedText(content);
    // Masked whole, then cut: a cut can take away the part the masker knows a secret by.
    if (text && result.prompts.length < MAX_PROMPTS) result.prompts.push(mask(text).slice(0, PROMPT_LENGTH));
  } else if (record.type === 'assistant' && Array.isArray(content)) {
    for (const block of content) {
      if (block.type === 'tool_use' && block.name === 'Skill' && block.input?.skill) result.skills.push(block.input.skill);
      if (block.type === 'text' && block.text) result.lastAssistant = block.text;
    }
  }
}

// The records learning reads. The rest of a transcript is most of its bytes: request bodies,
// attachments, file snapshots.
const KEPT = new Set(['user', 'assistant', 'system']);

function keptRecords(text) {
  return text.split('\n').flatMap((line) => {
    try {
      const record = asPrompt(JSON.parse(line));
      return record && KEPT.has(record.type) ? [record] : [];
    } catch {
      return [];
    }
  });
}

// The user, assistant and system records from byte `offset` to the end of the last whole
// line, and the offset where it stopped. A line with no line break yet is left for the next
// read.
// Claude Code only adds to a transcript (plan, spike S4). If the file is shorter than the
// offset anyway, it was rewritten: then the stretch is what follows the newest compaction
// boundary, or the whole file when it has none.
export function readFrom(path, offset = 0, { chunk = READ_BYTES } = {}) {
  try {
    let records = [];
    const read = eachPiece(path, offset, chunk, (text) => { records = records.concat(keptRecords(text)); });
    const boundary = read.rewritten ? records.findLastIndex((r) => r.type === 'system' && r.subtype === 'compact_boundary') : -1;
    return { records: records.slice(boundary + 1), offset: read.offset };
  } catch {
    return { records: [], offset };
  }
}

// --- the digest: the stretch as text for the learning run, made with no model ---

// The size that keeps a month of learning under $20 (learning review, measured 2026-12-15).
export const DIGEST_TOTAL = 50000;
const WHOLE = Infinity;
// How a stretch that is longer than the digest may be is fitted. A step gives the length a
// field may have: "bulk" is what a tool returned and the content of an edit or a write,
// "talk" is a typed prompt, the model's own text and the target of a tool call. The first
// step that fits is used, so bulk gives way before talk does. When the last step is still
// too long, the oldest entries are dropped.
const STEPS = [
  { bulk: WHOLE, talk: WHOLE },
  { bulk: 8000, talk: WHOLE },
  { bulk: 2000, talk: WHOLE },
  { bulk: 500, talk: 4000 },
  { bulk: 150, talk: 2000 },
];
// A field that is cut keeps its start and its end: a compiler says what is wrong at the
// start of its output, a test runner at the end.
const HEAD_SHARE = 0.6;
const MARKER_ROOM = 60; // a cut that saves less than its own marker takes is not made

// The line and paragraph separators and "next line": a model reads each as a line break.
const SEPARATORS = String.fromCharCode(0x2028, 0x2029, 0x85);
const LINE_BREAK = new RegExp('\\r\\n?|[' + SEPARATORS + '\\v\\f]', 'g');
// Every line of a field after its first is indented. So a line that starts with USER:,
// CLAUDE: or TOOL:, or with the name of a call's field, was written by this module: a web
// page or a file that holds such a line can't pass for the person or for a tool call.
const inside = (text) => text.replace(LINE_BREAK, '\n').replace(/\n/g, '\n    ');

function fit(text, limit) {
  if (text.length <= limit + MARKER_ROOM) return text;
  const head = Math.ceil(limit * HEAD_SHARE);
  return `${text.slice(0, head)} [… ${(text.length - limit).toLocaleString('en-US')} characters left out …] ${text.slice(text.length - (limit - head))}`;
}

const resultText = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => part?.text ?? '').join('\n') : '');
const TARGETS = ['command', 'file_path', 'notebook_path', 'path', 'pattern', 'skill', 'url', 'query'];
const FIELD_NAME = /^[A-Za-z0-9_]{1,40}$/;
// The names the masker knows an assignment by. Here the name is the key, so the value alone would pass.
const SECRET_KEY = /secret|token|password|passwd|api[_-]?key/i;

// " -> ok", " -> exit 1" or " -> error". Empty when the result is not written yet.
function outcome(result) {
  if (!result) return '';
  if (!result.is_error) return ' -> ok';
  const code = resultText(result.content).match(/^Exit code (\d+)/);
  return code ? ` -> exit ${code[1]}` : ' -> error';
}

// One tool call as fields: its name and what it was aimed at, every other text it was given
// (the old and new text of an edit, the content of a write), and what it returned. Each field
// is masked whole here, before anything is cut: a cut can take away the part the masker
// knows a secret by, such as the @ after a URL's password.
function toolFields(block, result) {
  const input = block.input !== null && typeof block.input === 'object' ? block.input : {};
  const targetKey = TARGETS.find((key) => input[key] !== undefined && input[key] !== null);
  const fields = [{ label: 'TOOL: ', kind: 'talk', text: (targetKey === 'command' ? maskCommand : mask)(`${block.name} ${targetKey ? input[targetKey] : ''}`.trim()), after: outcome(result) }];
  for (const [key, value] of Object.entries(input)) {
    if (key === targetKey || value === null || (typeof value !== 'string' && typeof value !== 'object')) continue;
    // A list or an object is masked string by string first: in its JSON every quote has a backslash, which hides an assignment.
    const text = typeof value === 'string' ? value : JSON.stringify(value, (_, part) => (typeof part === 'string' ? mask(part) : part));
    if (text) fields.push({ label: `  ${FIELD_NAME.test(key) ? key : 'input'}: `, kind: 'bulk', text: SECRET_KEY.test(key) ? MASK : mask(text) });
  }
  const returned = result ? resultText(result.content) : '';
  if (returned) fields.push({ label: '  result: ', kind: 'bulk', text: mask(returned) });
  return fields;
}

// The stretch as text for the learning run: what the person typed, what the model said, and
// each tool call with what it was given and what it returned. Left out: the model's thinking,
// images, hook output, attachments and the records of sub-agents.
// Returns the text, the count of typed prompts in the whole stretch, `talk` (the characters
// of prompts, the model's text and tool-call lines, before any cut), and `leftOut`: the step
// that was used, how many fields were cut, how many characters did not go in, and how many of
// the oldest entries were dropped. All four are 0 when the stretch went in whole.
export function digest(records, { total = DIGEST_TOTAL } = {}) {
  const main = records.filter((record) => record && !record.isSidechain);
  const results = new Map();
  for (const record of main) {
    if (record.type !== 'user' || !Array.isArray(record.message?.content)) continue;
    for (const block of record.message.content) if (block?.type === 'tool_result') results.set(block.tool_use_id, block);
  }
  const entries = [];
  let prompts = 0;
  for (const record of main) {
    const content = record.message?.content;
    if (record.type === 'user' && !record.isMeta && !record.isCompactSummary) {
      const text = typedText(content);
      if (!text) continue;
      prompts += 1;
      entries.push([{ label: 'USER: ', kind: 'talk', text: mask(text) }]);
    } else if (record.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === 'text' && block.text) entries.push([{ label: 'CLAUDE: ', kind: 'talk', text: mask(block.text) }]);
        if (block?.type === 'tool_use') entries.push(toolFields(block, results.get(block.id)));
      }
    }
  }
  const talk = entries.flat().reduce((sum, field) => sum + (field.kind === 'talk' ? field.text.length : 0), 0);
  const length = (texts) => texts.reduce((sum, text) => sum + text.length, 0);

  let whole = 0;
  for (const [step, limits] of STEPS.entries()) {
    let fields = 0;
    const texts = entries.map((entry) => entry.map((field) => {
      const text = fit(field.text, limits[field.kind]);
      if (text !== field.text) fields += 1;
      return `${field.label}${inside(text)}${field.after ?? ''}\n`;
    }).join(''));
    if (step === 0) whole = length(texts);
    const isLast = step === STEPS.length - 1;
    if (length(texts) > total && !isLast) continue;
    // The newest entries that fit, each whole.
    let first = texts.length;
    for (let size = 0; first > 0 && size + texts[first - 1].length <= total; first--) size += texts[first - 1].length;
    // One entry longer than the whole digest: its start is kept.
    const text = first === texts.length && texts.length ? texts.at(-1).slice(0, total) : texts.slice(first).join('');
    const dropped = first === texts.length && texts.length ? texts.length - 1 : first;
    return { text, prompts, talk, leftOut: { step, fields, characters: Math.max(0, whole - text.length), entries: dropped } };
  }
}
