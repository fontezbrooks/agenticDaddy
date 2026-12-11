// Tests for the masker, the transcript reader and the record format (plan T7, T8, T9).
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { mask } from '../hooks/lib/mask.mjs';
import { readTranscript } from '../hooks/lib/transcript.mjs';
import { buildRecord, parseHeader } from '../hooks/lib/record.mjs';
import { tmp, write } from './helpers.mjs';

const TRANSCRIPT = join(import.meta.dirname, 'fixtures', 'transcript', 'session.jsonl');

// Samples written by hand. None is a real credential.
const TOKENS = [
  'sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
  'ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
  'gho_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
  'github_pat_11ABCDEFG0aBcDeFgHiJkL_mNoPqRsTuVwXyZ0123456789',
  'glpat-AbCdEfGhIjKlMnOpQrSt',
  'npm_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
  'AKIAIOSFODNN7EXAMPLE',
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk',
  'xoxb-123456789012-123456789012-AbCdEfGhIjKlMnOpQrStUvWx',
];

// Catches: a real token reaching a record on disk.
test('masks each token shape', () => {
  for (const token of TOKENS) {
    assert.equal(mask(`export KEY=${token} then go`), 'export KEY=[masked] then go', token.slice(0, 12));
  }
});

// Catches: the masker eating normal text, which would make records useless.
test('leaves ordinary prose and file paths unchanged', () => {
  const text = 'Fixed src/hooks/guard.mjs: skip the task-runner step, see /Users/dev/proj/README.md and commit 3f2a9c1e.';
  assert.equal(mask(text), text);
});

// The fixture holds three sessions' real records. Typed by a person: the task prompt,
// "/ad:ping hello" and the "Use the Skill tool" prompt. Everything else (tool results,
// the two skill expansions marked isMeta, attachments, one harness message marked isMeta
// with plain text, and one compaction summary) was not typed.
test('returns only the typed prompts', () => {
  const t = readTranscript(TRANSCRIPT);
  assert.equal(t.prompts.length, 3);
  assert.ok(t.prompts[0].startsWith('Do exactly these steps, in order'));
  assert.equal(t.prompts[1], '/ad:ping hello');
  assert.ok(t.prompts[2].startsWith('Use the Skill tool to invoke'));
});

// Catches: one long session's prompts filling the record.
test('caps at 30 prompts of 200 characters', () => {
  const line = (text) => JSON.stringify({ type: 'user', message: { role: 'user', content: text } });
  const file = write(join(tmp(), 't.jsonl'), Array.from({ length: 40 }, (_, i) => line(`${i} ${'x'.repeat(300)}`)).join('\n'));
  const t = readTranscript(file);
  assert.equal(t.prompts.length, 30);
  assert.equal(t.prompts[0].length, 200);
  assert.ok(t.prompts[0].startsWith('0 x'));
});

// The model called Skill once (ad:ping). The typed /ad:ping is not a Skill call.
test('lists Skill calls by name', () => {
  assert.deepEqual(readTranscript(TRANSCRIPT).skills, ['ad:ping']);
});

// Catches: one bad line losing the whole record. The fixture has a broken fourth line.
test('a broken line is skipped, not fatal', () => {
  assert.equal(readTranscript(TRANSCRIPT).lastAssistant, 'pong frommodel');
});

test('a missing transcript reads as empty', () => {
  assert.deepEqual(readTranscript('/nonexistent/x.jsonl'), { prompts: [], skills: [], lastAssistant: '', start: null, end: null });
});

const FIELDS = {
  session: 'abc-123', kind: 'bot', project: 'agenticDaddy', worktree: '/Users/dev/agenticDaddy', branch: 'feat/x',
  start: '2026-12-10T10:00:00.000Z', end: '2026-12-10T11:30:00.000Z', plan: '/Users/dev/.claude/agenticdaddy/plans/p/2026-12-10-x.md', progress: '2/5',
  prompts: ['first prompt here', 'second'], verbs: [{ verb: 'task', args: 'do the thing' }], changed: ['/Users/dev/agenticDaddy/src/a.ts'],
  checks: [{ command: 'npm test', exit: 1 }], rulings: ['picked A over B'], notes: ['note one'], summary: 'did things',
  skills: ['learned-foo', 'learned-foo', 'ad:ping'], lastMessage: 'All done.\nShould I also update the docs?\nNo more.',
};

// Catches: a field search will filter on (kind, project, branch, date) missing or unparseable.
test('the header round-trips every field', () => {
  assert.deepEqual(parseHeader(buildRecord(FIELDS)), {
    session: 'abc-123', kind: 'bot', project: 'agenticDaddy', worktree: '/Users/dev/agenticDaddy', branch: 'feat/x',
    date: '2026-12-10', start: '2026-12-10T10:00:00.000Z', end: '2026-12-10T11:30:00.000Z',
    plan: '/Users/dev/.claude/agenticdaddy/plans/p/2026-12-10-x.md', progress: '2/5',
  });
});

// Catches: the body dropping a section the next session's load relies on.
test('the body carries prompts, verbs, changed files, checks, questions and learned skills used', () => {
  const body = buildRecord(FIELDS);
  for (const want of ['first prompt here', '/ad:task do the thing', '/Users/dev/agenticDaddy/src/a.ts', '`npm test` exit 1',
    'picked A over B', 'note one', 'did things', '- Should I also update the docs?', '- learned-foo (2)']) {
    assert.ok(body.includes(want), `missing: ${want}`);
  }
  assert.equal(body.includes('ad:ping (1)'), false, 'only learned skills are counted');
});

test('a token in the last message is masked', () => {
  const body = buildRecord({ ...FIELDS, lastMessage: `the key is ${TOKENS[1]} ok` });
  assert.equal(body.includes(TOKENS[1]), false);
  assert.ok(body.includes('the key is [masked] ok'));
});

// Catches: one huge message making every record huge. Limits: verb args 200, prompts 200, last message 1,000.
test('verbs, prompts and the last message are cut at their limits', () => {
  const body = buildRecord({ ...FIELDS, verbs: [{ verb: 'task', args: 'a'.repeat(300) }], prompts: ['p'.repeat(300)], lastMessage: 'm'.repeat(1500) });
  assert.equal(body.match(/a+/g).sort((x, y) => y.length - x.length)[0].length, 200);
  assert.equal(body.match(/p{50,}/g)[0].length, 200);
  assert.equal(body.match(/m{50,}/g)[0].length, 1000);
});

// Catches: a newline in a header value breaking the line scan phase 4 search uses.
test('a header value with a newline stays on one line', () => {
  const h = parseHeader(buildRecord({ ...FIELDS, branch: 'feat/x\nkind: attended' }));
  assert.equal(h.kind, 'bot');
  assert.equal(h.branch, 'feat/x kind: attended');
});

test('parseHeader returns null for text with no header', () => {
  assert.equal(parseHeader('# just a note\n'), null);
  assert.equal(parseHeader(readFileSync(TRANSCRIPT, 'utf8').slice(0, 200)), null);
});
