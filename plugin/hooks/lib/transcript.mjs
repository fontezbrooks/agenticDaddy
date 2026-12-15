// Reads the transcript Claude Code writes (JSONL): the whole file for the session record,
// and from a byte offset for learning, which also cuts what it read down to a digest.
import { readFileSync, openSync, readSync, fstatSync, closeSync } from 'node:fs';
import { mask } from './mask.mjs';

const MAX_PROMPTS = 30;
const PROMPT_LENGTH = 200;
// Text the harness puts in a user record that nobody typed.
const NOT_TYPED = /^<(local-command-|system-reminder|task-notification|bash-|user-prompt-submit-hook)/;

// A typed slash command is stored as <command-name>/ad:task</command-name><command-args>x</command-args>.
function typedText(content) {
  const text = typeof content === 'string' ? content : null;
  if (text === null) return null; // an array is a tool result or a skill expansion
  const command = text.match(/<command-name>([^<]+)<\/command-name>/);
  if (command) {
    const args = text.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? '';
    return `${command[1]} ${args}`.trim();
  }
  return NOT_TYPED.test(text) ? null : text;
}

export function readTranscript(path) {
  const result = { prompts: [], skills: [], lastAssistant: '', start: null, end: null };
  let lines;
  try {
    lines = readFileSync(path, 'utf8').split('\n');
  } catch {
    return result;
  }
  for (const line of lines) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (!record || record.isSidechain) continue;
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
  return result;
}

// The records learning reads. The rest of a transcript is most of its bytes: request bodies,
// attachments, file snapshots.
const KEPT = new Set(['user', 'assistant', 'system']);
const READ_BYTES = 8 * 1024 * 1024;

function keptRecords(text) {
  return text.split('\n').flatMap((line) => {
    try {
      const record = JSON.parse(line);
      return record && KEPT.has(record.type) ? [record] : [];
    } catch {
      return [];
    }
  });
}

// The user, assistant and system records from byte `offset` to the end of the last whole
// line, and the offset where it stopped. A line with no line break yet is left for the next
// read. The file is read in pieces and only whole lines are decoded: a transcript holds every
// request body, so a long session's stretch can be hundreds of megabytes, which is more than
// one string can hold.
// Claude Code only adds to a transcript (plan, spike S4). If the file is shorter than the
// offset anyway, it was rewritten: then the stretch is what follows the newest compaction
// boundary, or the whole file when it has none.
export function readFrom(path, offset = 0, { chunk = READ_BYTES } = {}) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
    const rewritten = size < offset;
    let records = [];
    let stopped = rewritten ? 0 : offset;
    let carry = Buffer.alloc(0);
    for (let position = stopped; position < size;) {
      const piece = Buffer.alloc(Math.min(chunk, size - position));
      readSync(fd, piece, 0, piece.length, position);
      position += piece.length;
      const data = carry.length ? Buffer.concat([carry, piece]) : piece;
      const end = data.lastIndexOf(0x0a) + 1; // a line break is one byte, and never inside a character
      if (end > 0) {
        records = records.concat(keptRecords(data.subarray(0, end).toString('utf8')));
        stopped += end;
      }
      carry = data.subarray(end);
    }
    const boundary = rewritten ? records.findLastIndex((r) => r.type === 'system' && r.subtype === 'compact_boundary') : -1;
    return { records: records.slice(boundary + 1), offset: stopped };
  } catch {
    return { records: [], offset };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const DIGEST = { prompt: 2000, said: 500, target: 200, error: 300, total: 60000 };
const flat = (value) => String(value ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const resultText = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => part?.text ?? '').join('\n') : '');

// What a tool call was aimed at: the command, the file, the pattern. Never what it returned.
function target(input = {}) {
  const value = input.command ?? input.file_path ?? input.notebook_path ?? input.path ?? input.pattern ?? input.skill ?? input.url ?? input.query ?? '';
  return mask(flat(value)).slice(0, DIGEST.target);
}

// " -> ok", or " -> exit 1: <the first 300 characters of the error>". Empty when the result is not written yet.
function outcome(result) {
  if (!result) return '';
  if (!result.is_error) return ' -> ok';
  const text = resultText(result.content);
  const code = text.match(/^Exit code (\d+)/);
  const error = mask(flat(code ? text.slice(code[0].length) : text)).slice(0, DIGEST.error);
  return ` -> ${code ? `exit ${code[1]}` : 'error'}${error ? `: ${error}` : ''}`;
}

// The stretch as text for the learning run, made with no model (plugin spec 10.3, step 3):
// typed prompts, the model's own text, and one line per tool call. Tool output is dropped
// whole. Each field is masked whole and then cut to its length: a cut can take away the part
// the masker knows a secret by, such as the @ after a URL's password. Then the text is cut to
// the newest 60,000 characters at a line break. `prompts` counts
// the typed prompts of the whole stretch.
export function digest(records) {
  const main = records.filter((record) => record && !record.isSidechain);
  const results = new Map();
  for (const record of main) {
    if (record.type !== 'user' || !Array.isArray(record.message?.content)) continue;
    for (const block of record.message.content) if (block?.type === 'tool_result') results.set(block.tool_use_id, block);
  }
  const lines = [];
  let prompts = 0;
  for (const record of main) {
    const content = record.message?.content;
    if (record.type === 'user' && !record.isMeta && !record.isCompactSummary) {
      const text = typedText(content);
      if (!text) continue;
      prompts += 1;
      lines.push(`USER: ${mask(text).slice(0, DIGEST.prompt)}`);
    } else if (record.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === 'text' && block.text) lines.push(`CLAUDE: ${mask(block.text).slice(0, DIGEST.said)}`);
        if (block?.type === 'tool_use') lines.push(`TOOL: ${block.name} ${target(block.input)}`.trimEnd() + outcome(results.get(block.id)));
      }
    }
  }
  const text = lines.map((line) => `${line}\n`).join('');
  if (text.length <= DIGEST.total) return { text, prompts };
  const cut = text.length - DIGEST.total;
  return { text: text.slice(text[cut - 1] === '\n' ? cut : text.indexOf('\n', cut) + 1), prompts };
}
