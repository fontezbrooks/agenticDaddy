// The session record (plugin spec 9): a fixed header that a plain line scan can filter
// on, then the body. Everything goes through the masker before it leaves this module.
import { mask, maskCommand } from './mask.mjs';

const HEADER = ['session', 'kind', 'project', 'worktree', 'branch', 'date', 'start', 'end', 'plan', 'progress'];
const LIMITS = { prompt: 200, verbArgs: 200, lastMessage: 1000 };
// The first word of the block a brainstorm ends with (plugin spec 6.1). The next session plans from it.
const LANDED = /^Landed:/gm;

const oneLine = (value) => String(value ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const list = (items, render = (item) => item) => (items?.length ? items.map((item) => `- ${oneLine(render(item))}`).join('\n') : '- none');

function learnedUses(skills = []) {
  const counts = new Map();
  for (const name of skills) if (name.startsWith('learned-')) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, n]) => `${name} (${n})`);
}

// One line a name: what learning wrote in this session, as { name, result }. A skill that
// was new in this session stays "new" when a later run updated it.
function learnedWritten(entries = []) {
  const results = new Map();
  for (const { name, result } of entries) if (results.get(name) !== 'new') results.set(name, result);
  return [...results].map(([name, result]) => `${name} (${result})`);
}

// The part of the last message the record keeps: from the last line that starts with
// "Landed:" when there is one, so a long reply does not lose its block, else from the start.
function kept(message) {
  const from = [...message.matchAll(LANDED)].at(-1)?.index ?? 0;
  return message.slice(from, from + LIMITS.lastMessage);
}

export function buildRecord(fields) {
  const f = { ...fields, date: String(fields.start ?? fields.end ?? '').slice(0, 10) };
  // Each field that is cut is masked whole first: a cut can take away the part the masker knows a secret by.
  const lastMessage = kept(mask(String(f.lastMessage ?? '')));
  const questions = lastMessage.split('\n').map((line) => line.trim()).filter((line) => line.endsWith('?'));
  const prompts = (f.prompts ?? []).map((p) => mask(String(p)).slice(0, LIMITS.prompt));
  const text = [
    '---',
    ...HEADER.map((key) => `${key}: ${oneLine(f[key])}`),
    '---',
    `# Session ${f.date} ${oneLine(f.project)}`,
    '## Summary', f.summary || 'none',
    '## Notes', list(f.notes),
    '## Rulings', list(f.rulings),
    // The parts the next session needs most come first: load trims a long record from the end.
    '## Last message', lastMessage || 'none',
    '## Open questions', list(questions),
    '## Changed files', list(f.changed),
    '## Checks', list(f.checks, (c) => `\`${maskCommand(c.command)}\` exit ${c.exit}`),
    '## Verbs typed', list(f.verbs, (v) => `/ad:${v.verb} ${mask(String(v.args ?? '')).slice(0, LIMITS.verbArgs)}`),
    '## Learned skills used', list(learnedUses(f.skills)),
    '## Learned skills written', list(learnedWritten(f.learned)),
    '## First prompt', oneLine(prompts[0]) || 'none',
    '## Prompts typed', list(prompts),
    '',
  ].join('\n');
  return mask(text);
}

// The header as an object, or null when the text has none.
export function parseHeader(text) {
  const lines = String(text).split('\n');
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  if (end < 0) return null;
  const header = {};
  for (const line of lines.slice(1, end)) {
    const colon = line.indexOf(':');
    if (colon > 0) header[line.slice(0, colon)] = line.slice(colon + 1).trim();
  }
  return header;
}

// The titles buildRecord writes. A line in a summary or a message that only looks like a
// heading is not one of them, so it stays in its section.
const TITLES = new Set(['Summary', 'Notes', 'Rulings', 'Last message', 'Open questions', 'Changed files', 'Checks', 'Verbs typed', 'Learned skills used', 'Learned skills written', 'First prompt', 'Prompts typed']);

// The header, the body under it, and the body's sections by title. Null when the text has no header.
export function parseRecord(text) {
  const header = parseHeader(text);
  if (!header) return null;
  const lines = String(text).split('\n');
  const body = lines.slice(lines.indexOf('---', 1) + 1);
  const sections = {};
  let title = null;
  for (const line of body) {
    if (line.startsWith('## ') && TITLES.has(line.slice(3))) {
      title = line.slice(3);
      sections[title] = [];
    } else if (title) sections[title].push(line);
  }
  return { header, body: body.join('\n'), sections: Object.fromEntries(Object.entries(sections).map(([name, text]) => [name, text.join('\n').trim()])) };
}
