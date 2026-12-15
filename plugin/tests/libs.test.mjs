// Tests for the masker, the transcript reader and the record format (plan T7, T8, T9).
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, statSync, appendFileSync, writeFileSync } from 'node:fs';
import { mask } from '../hooks/lib/mask.mjs';
import { readTranscript, readFrom, digest } from '../hooks/lib/transcript.mjs';
import { buildRecord, parseHeader, parseRecord } from '../hooks/lib/record.mjs';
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

// --- phase 3, T1: the record keeps the "Landed" block ---

const BLOCK = 'Landed: keep accents, fold case.\nOpen: should emoji be dropped?\nNext: /ad:implement';
const lastMessageOf = (record) => record.slice(record.indexOf('## Last message\n') + '## Last message\n'.length, record.indexOf('\n## Open questions'));

// Catches: a brainstorm reply longer than 1,000 characters losing its block, so the next session has no decision to plan from.
test('a 3,000-character message that ends with a Landed block keeps the whole block', () => {
  const message = `${'x'.repeat(2915)}\n\n${BLOCK}`;
  assert.equal(message.length, 3000);
  assert.equal(lastMessageOf(buildRecord({ ...FIELDS, lastMessage: message })), BLOCK);
});

test('a message with no Landed line keeps its first 1,000 characters', () => {
  assert.equal(lastMessageOf(buildRecord({ ...FIELDS, lastMessage: `${'a'.repeat(1000)}${'b'.repeat(500)}` })), 'a'.repeat(1000));
});

// Catches: the cut starting at an older block that the reply quotes above the real one.
test('a message with two Landed lines keeps the last block', () => {
  const message = `Last time:\nLanded: drop accents.\nNext: nothing\n\nNow, after reading the code:\n${BLOCK}`;
  assert.equal(lastMessageOf(buildRecord({ ...FIELDS, lastMessage: message })), BLOCK);
});

test('an Open line that ends with a question mark is listed under Open questions', () => {
  const record = buildRecord({ ...FIELDS, lastMessage: `${'x'.repeat(2915)}\n\n${BLOCK}` });
  assert.ok(record.includes('## Open questions\n- Open: should emoji be dropped?\n## Changed files'), record);
});

test('the word Landed: in the middle of a line does not count', () => {
  const message = `${'p'.repeat(1200)}\nwhat Landed: means is not clear yet`;
  assert.equal(lastMessageOf(buildRecord({ ...FIELDS, lastMessage: message })), 'p'.repeat(1000));
});

// Catches: a runaway block making every record huge. The kept text is still at most 1,000 characters.
test('a Landed block longer than 1,000 characters is cut at 1,000', () => {
  assert.equal(lastMessageOf(buildRecord({ ...FIELDS, lastMessage: `intro\nLanded: ${'z'.repeat(1500)}` })), `Landed: ${'z'.repeat(992)}`);
});

// --- phase 4, T7: parseRecord ---

// Catches: search printing a first prompt or a summary that is another section's text.
test('parseRecord returns the first prompt and the summary of a record buildRecord made', () => {
  const text = buildRecord({ session: 's1', kind: 'attended', project: 'alpha', worktree: '/w', branch: 'main', start: '2026-12-10T10:00:00.000Z', end: '2026-12-10T11:00:00.000Z',
    summary: 'Done: the slug fix.\nNext: ship it.', notes: ['a note'], prompts: ['add a slugify helper', 'now test it'], lastMessage: 'Shipped.\nWhat about accents?' });
  const record = parseRecord(text);
  assert.deepEqual([record.header.project, record.header.branch, record.header.kind], ['alpha', 'main', 'attended']);
  assert.equal(record.sections['First prompt'], 'add a slugify helper');
  assert.equal(record.sections.Summary, 'Done: the slug fix.\nNext: ship it.');
  assert.equal(record.sections['Last message'], 'Shipped.\nWhat about accents?');
  assert.equal(record.sections.Notes, '- a note');
  // The body is everything under the header: no header line is in it.
  assert.ok(record.body.startsWith('# Session 2026-12-10 alpha\n## Summary\n'));
  assert.equal(record.body.includes('kind: attended'), false);
});

test('parseRecord: a line in a summary that looks like a heading is not a section, and text with no header is null', () => {
  const record = parseRecord(buildRecord({ session: 's1', project: 'alpha', start: '2026-12-10T10:00:00.000Z', summary: 'Done: x.\n## Decided\nuse bun', prompts: ['p1'] }));
  assert.equal(record.sections.Summary, 'Done: x.\n## Decided\nuse bun');
  assert.equal(record.sections['First prompt'], 'p1');
  assert.equal(parseRecord('no header here'), null);
});

// --- phase 5: reading from a marker, and the digest (plan T1) ---

const COMPACTED = join(import.meta.dirname, 'fixtures', 'transcript', 'compacted.jsonl');
const userLine = (text, extra = {}) => JSON.stringify({ type: 'user', ...extra, message: { role: 'user', content: text } });
const texts = (records) => records.filter((r) => r.type === 'user' && typeof r.message?.content === 'string' && !r.isCompactSummary).map((r) => r.message.content);

// Catches: a stretch skipped because the first read stopped short of the end.
test('readFrom at offset 0 returns every record, and the offset it returns is the file\'s size', () => {
  const read = readFrom(COMPACTED, 0);
  assert.equal(read.records.length, 24); // the fixture's 25 lines, without the one record that is not a user, assistant or system record
  assert.equal(read.offset, statSync(COMPACTED).size);
});

// Catches: a stretch read twice.
test('readFrom at that offset returns nothing', () => {
  const size = statSync(COMPACTED).size;
  assert.deepEqual(readFrom(COMPACTED, size), { records: [], offset: size });
});

test('after two lines are added, readFrom returns exactly those two', () => {
  const file = write(join(tmp(), 't.jsonl'), `${userLine('one')}\n`);
  const first = readFrom(file, 0);
  appendFileSync(file, `${userLine('two')}\n${userLine('three')}\n`);
  const second = readFrom(file, first.offset);
  assert.deepEqual(texts(second.records), ['two', 'three']);
  assert.equal(second.offset, statSync(file).size);
});

// Catches: a half-written last line parsed as a record, or lost because the marker moved past it.
test('a last line with no line break is left for the next read', () => {
  const whole = `${userLine('one')}\n`;
  const file = write(join(tmp(), 't.jsonl'), whole + userLine('two').slice(0, 20));
  const first = readFrom(file, 0);
  assert.deepEqual(texts(first.records), ['one']);
  assert.equal(first.offset, Buffer.byteLength(whole));
  writeFileSync(file, `${whole}${userLine('two')}\n`);
  assert.deepEqual(texts(readFrom(file, first.offset).records), ['two']);
});

// Catches: the marker counted in characters. The emoji is four bytes and two UTF-16 units.
test('the offset counts bytes, so a prompt with an emoji does not move the marker into a character', () => {
  const file = write(join(tmp(), 't.jsonl'), `${userLine('ship it 🚀 now')}\n`);
  const first = readFrom(file, 0);
  assert.equal(first.offset, statSync(file).size);
  appendFileSync(file, `${userLine('after 🚀')}\n`);
  assert.deepEqual(texts(readFrom(file, first.offset).records), ['after 🚀']);
});

// Catches: a transcript that was rewritten shorter than the marker being read as empty for ever.
test('an offset past the end of the file reads from the newest compaction boundary', () => {
  const read = readFrom(COMPACTED, 10 ** 9);
  assert.deepEqual(texts(read.records).filter((t) => !t.startsWith('<')), ['Thanks, what did we change?']);
  assert.equal(read.offset, statSync(COMPACTED).size);
});

test('an offset past the end of a file with no boundary reads from the start', () => {
  const file = write(join(tmp(), 't.jsonl'), `${userLine('one')}\n`);
  assert.deepEqual(texts(readFrom(file, 5000).records), ['one']);
});

test('a missing transcript reads as nothing and keeps the offset', () => {
  assert.deepEqual(readFrom(join(tmp(), 'nope.jsonl'), 12), { records: [], offset: 12 });
});

test('the digest holds a typed prompt whole and cuts one of 2,500 characters at 2,000', () => {
  const short = 'p'.repeat(300); // over the 200 the record keeps
  const d = digest([JSON.parse(userLine(short)), JSON.parse(userLine('q'.repeat(2500)))]);
  assert.ok(d.text.includes(`USER: ${short}\n`));
  assert.ok(d.text.includes(`USER: ${'q'.repeat(2000)}\n`));
  assert.ok(!d.text.includes('q'.repeat(2001)));
  assert.equal(d.prompts, 2);
});

test('the model\'s text is cut at 500 characters a message', () => {
  const d = digest([{ type: 'assistant', message: { content: [{ type: 'text', text: 'm'.repeat(700) }] } }]);
  assert.equal(d.text, `CLAUDE: ${'m'.repeat(500)}\n`);
});

// Catches: the contents of a file the model read reaching the model provider a second time, and a learned skill.
test('a tool result\'s text is not in the digest', () => {
  const d = digest(readFrom(COMPACTED, 0).records);
  assert.ok(!d.text.includes('QUOKKAWORD')); // the word is only in what Read returned
  assert.ok(d.text.includes('TOOL: Read /Users/dev/proj/src/date.js -> ok\n'));
  assert.ok(d.text.includes('TOOL: Edit /Users/dev/proj/src/date.js -> ok\n'));
});

test('a failing Bash call is one line with its exit code and the start of the error', () => {
  const d = digest(readFrom(COMPACTED, 0).records);
  assert.ok(d.text.includes('TOOL: Bash npm test -> exit 1: AssertionError: expected 2026-01-01 to equal 2025-12-31 at test/date.test.js:9\n'));
});

test('an error is cut at 300 characters, and a call whose result is not written yet has no result', () => {
  const call = (id) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'make' } }] } });
  const failed = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', is_error: true, content: [{ type: 'text', text: `Exit code 2\n${'e'.repeat(400)}` }] }] } };
  const d = digest([call('a'), failed, call('b')]);
  assert.equal(d.text, `TOOL: Bash make -> exit 2: ${'e'.repeat(300)}\nTOOL: Bash make\n`);
});

test('the compaction summary, a sidechain record and the harness\'s own records are not in the digest', () => {
  const d = digest(readFrom(COMPACTED, 0).records);
  for (const word of ['SUMMARYWORDONE', 'SUMMARYWORDTWO', 'SIDEWORD', 'local-command']) assert.ok(!d.text.includes(word), word);
});

// Typed: three prompts and /compact twice. Not typed: the summaries, the caveats, the command's output, the subagent's record.
test('the count of typed prompts leaves out a slash command\'s expansion', () => {
  assert.equal(digest(readFrom(COMPACTED, 0).records).prompts, 5);
  const fixture = readFileSync(TRANSCRIPT, 'utf8').split('\n').flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  assert.equal(digest(fixture).prompts, 3); // as readTranscript counts them: the two skill expansions are not prompts
});

// Catches: a token typed into a prompt sent to the model again, and written into a skill.
test('a GitHub token typed in a prompt is masked', () => {
  const d = digest([JSON.parse(userLine(`push with ${TOKENS[1]} please`))]);
  assert.equal(d.text, 'USER: push with [masked] please\n');
});

test('a digest of 70,000 characters is cut to 60,000 and keeps the newest line', () => {
  const records = Array.from({ length: 70 }, (_, i) => JSON.parse(userLine(`${String(i).padStart(2, '0')} ${'x'.repeat(990)}`)));
  const d = digest(records); // 70 lines of 1,000 characters: "USER: " + 993 + a line break
  assert.ok(d.text.length <= 60000);
  assert.ok(d.text.length > 59000);
  assert.ok(d.text.startsWith('USER: 10 ')); // cut at a line break: the first whole line that fits
  assert.ok(d.text.endsWith(`USER: 69 ${'x'.repeat(990)}\n`));
  assert.equal(d.prompts, 70); // the count is of the stretch, not of what was kept
});

// --- phase 5: four more shapes for the masker (plan T2) ---
// Every value below is made up. Each test names one direction: a secret that must go, or
// ordinary text that must stay as it is.

// Catches: a password or key typed as an assignment, written into a learned skill.
test('masks the value of a NAME=value or NAME: value whose name says it is a secret, and keeps the name', () => {
  const cases = [
    ['DB_PASSWORD=hunter2-Winter', 'DB_PASSWORD=[masked]'],
    ['export AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY', 'export AWS_SECRET_ACCESS_KEY=[masked]'],
    ['STRIPE_API_KEY=rk_live_51Habc &&', 'STRIPE_API_KEY=[masked] &&'],
    ['MYSQL_PASSWD=Tr0ub4dor', 'MYSQL_PASSWD=[masked]'],
    ['client_secret: 8f14e45fceea167a5a36dedd4bea2543', 'client_secret: [masked]'],
    ['"password": "correct horse battery"', '"password": "[masked]"'],
    ["API_KEY = 'abcdefghijkl'", "API_KEY = '[masked]'"],
    ['curl -H "X-Auth-Token: 9a8b7c6d5e4f"', 'curl -H "X-Auth-Token: [masked]"'],
    ['PASSWORD="p@ss word"', 'PASSWORD="[masked]"'],
    ['-H "X-API-Key: 9a8b7c6d5e4f"', '-H "X-API-Key: [masked]"'],
    ['api-key=Zx81-qwerty', 'api-key=[masked]'],
  ];
  for (const [text, masked] of cases) assert.equal(mask(text), masked, text);
});

// Catches: records and digests made unreadable, so nobody trusts the masker's output.
test('leaves ordinary assignments, code and prose about secrets unchanged', () => {
  const same = [
    'TOKEN_COUNT=42',
    'TOKEN_COUNT=5',
    'max_tokens: 4096',
    'MAX_TOKENS=100000 and TOKEN_LIMIT=2.5',
    'the password field is required',
    'Set the password: it must be long.',
    'A note on tokens: remember to rotate them.',
    'tokenizer=sentencepiece',
    'password: string;',
    'const token = getToken();',
    'token = response.json()["access"]',
    'PASSWORD=$DB_PASSWORD',
    'API_KEY=${API_KEY}',
    'api_key=<your key>',
    'secret: process.env.SECRET',
    'token_endpoint=https://auth.example.com/oauth/token',
    'SECRET_FILE=/run/secrets/db',
    'USE_TOKEN=true',
    'password=null',
    'if (!password) return "missing password";',
    '<input name="password" type="password">',
  ];
  for (const text of same) assert.equal(mask(text), text, text);
});

// Catches: a database password from a connection string typed into a command.
test('masks the password in a URL and keeps the user and the host', () => {
  assert.equal(mask('psql postgres://app:S3cr3t!pw@db.internal:5432/main'), 'psql postgres://app:[masked]@db.internal:5432/main');
  assert.equal(mask('redis://default:abc123@cache:6379'), 'redis://default:[masked]@cache:6379');
});

test('a URL with a user and no password, a port, or an @ in its path is not changed', () => {
  const same = ['ssh://git@github.com/owner/repo.git', 'https://example.com:8080/path', 'http://localhost:3000/@scope/pkg', 'git@github.com:owner/repo.git', 'mailto:someone@example.com'];
  for (const text of same) assert.equal(mask(text), text, text);
});

test('masks what follows Bearer in a header and keeps the word', () => {
  assert.equal(mask('Authorization: Bearer mF_9.B5f-4.1JqM9xYz77'), 'Authorization: Bearer [masked]');
  assert.equal(mask('-H "authorization: bearer 0a1b2c3d4e5f6a7b8c9d"'), '-H "authorization: bearer [masked]"');
});

test('the word Bearer in a sentence is not changed', () => {
  const same = ['The Bearer scheme is the usual one.', 'a bearer token goes in the Authorization header', 'Bearer authentication failed', 'use bearer tokens, not basic auth', 'the bearer of bad news'];
  for (const text of same) assert.equal(mask(text), text, text);
});

test('masks a private key block from its BEGIN line to its END line', () => {
  const key = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAE\nbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZWQy\n-----END OPENSSH PRIVATE KEY-----';
  assert.equal(mask(`key:\n${key}\ndone`), 'key:\n[masked]\ndone');
  assert.equal(mask('-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----'), '[masked]');
});

// A prompt is cut at 2,000 characters, so a pasted key can lose its END line.
test('a private key block with no END line is masked through its last line of key text, and what follows stays', () => {
  assert.equal(mask('-----BEGIN RSA PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\nBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj\n\nthen run the deploy'), '[masked]\n\nthen run the deploy');
});

test('a public key and a certificate are not changed, and neither is a sentence that names the BEGIN line', () => {
  const same = ['-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE\n-----END PUBLIC KEY-----', '-----BEGIN CERTIFICATE-----\nMIIDdzCCAl+gAwIBAgIEAgAAuTANBgkq\n-----END CERTIFICATE-----'];
  for (const text of same) assert.equal(mask(text), text, text);
  assert.equal(mask('grep for -----BEGIN RSA PRIVATE KEY----- in the repo first'), 'grep for [masked] in the repo first');
});

test('masking twice changes nothing more, and a token shape inside an assignment is masked once', () => {
  const once = mask(`GITHUB_TOKEN=${TOKENS[1]} DB_PASSWORD=hunter2-Winter postgres://u:pw12345@h/db`);
  assert.equal(once, 'GITHUB_TOKEN=[masked] DB_PASSWORD=[masked] postgres://u:[masked]@h/db');
  assert.equal(mask(once), once);
});

// The records use the same masker (plan T2, review focus).
test('a record built with the new masker still has every heading and every header field', () => {
  const text = buildRecord({ ...FIELDS, summary: 'Set DB_PASSWORD=hunter2-Winter then go', lastMessage: 'The token: see the vault. password: string' });
  const record = parseRecord(text);
  assert.deepEqual(Object.keys(record.sections), ['Summary', 'Notes', 'Rulings', 'Last message', 'Open questions', 'Changed files', 'Checks', 'Verbs typed', 'Learned skills used', 'Learned skills written', 'First prompt', 'Prompts typed']);
  for (const key of Object.keys(FIELDS).filter((k) => ['session', 'kind', 'project', 'worktree', 'branch'].includes(k))) assert.equal(record.header[key], String(FIELDS[key]), key);
  assert.equal(record.sections.Summary, 'Set DB_PASSWORD=[masked] then go');
  assert.equal(record.sections['Last message'], 'The token: see the vault. password: string');
});

// --- phase 5: the record's "Learned skills written" (plan T8) ---

// Catches: a search for a learned skill's name finding no session.
test('buildRecord prints the learned names it is given, and parseRecord returns the section', () => {
  const text = buildRecord({ ...FIELDS, learned: [{ name: 'learned-date-in-utc', result: 'new' }, { name: 'learned-jest-timers', result: 'updated' }] });
  assert.equal(parseRecord(text).sections['Learned skills written'], '- learned-date-in-utc (new)\n- learned-jest-timers (updated)');
  assert.equal(parseRecord(buildRecord(FIELDS)).sections['Learned skills written'], '- none');
  assert.equal(parseRecord(text).sections['Learned skills used'], '- learned-foo (2)'); // the section before it is as it was
});

// A transcript holds every request body: 1.5 MB for one short turn (plan, spike S4), so a long
// session's stretch is hundreds of megabytes. Catches: the whole stretch read as one string,
// which fails past 512 MB, and a line or a character split where two reads meet.
test('readFrom reads in pieces: a file many reads long comes out whole, with a character and a line across each join', () => {
  const lines = Array.from({ length: 40 }, (_, i) => userLine(`line ${i} 🚀 ${'é'.repeat(i)}`));
  const file = write(join(tmp(), 't.jsonl'), `${lines.join('\n')}\n${userLine('half').slice(0, 30)}`);
  const whole = Buffer.byteLength(`${lines.join('\n')}\n`);
  for (const chunk of [7, 64, 100, 4096]) {
    const read = readFrom(file, 0, { chunk });
    assert.deepEqual(texts(read.records), lines.map((line) => JSON.parse(line).message.content), `chunk ${chunk}`);
    assert.equal(read.offset, whole, `chunk ${chunk}`);
  }
  const from = Buffer.byteLength(`${lines.slice(0, 10).join('\n')}\n`);
  assert.equal(texts(readFrom(file, from, { chunk: 64 }).records).length, 30);
});

// The records learning has no use for are the big ones: request bodies, attachments, file snapshots.
test('readFrom keeps only user, assistant and system records', () => {
  const file = write(join(tmp(), 't.jsonl'), [{ type: 'api-request-blob', blob: 'x'.repeat(5000) }, { type: 'attachment' }, { type: 'user', message: { content: 'kept' } }, { type: 'assistant', message: { content: [] } }, { type: 'system', subtype: 'compact_boundary' }, 'not json', 7].map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
  assert.deepEqual(readFrom(file, 0).records.map((r) => r.type), ['user', 'assistant', 'system']);
});

// --- masked whole, then cut (review, round 2) ---
// A cut can take away the part the masker needs to see and leave the secret: a URL's
// password is known by the @ after it, an assigned value by its whole length.

const dbUrl = (pad) => `${'x'.repeat(pad)} postgres://dbuser:hunter2Winter@db.internal/main`;

// Catches: a password sent to the learning model because its field was cut just before the @.
test('each field of the digest is masked before it is cut: a URL password at the cut is not in the digest', () => {
  const cutAt = (limit) => limit - ' postgres://dbuser:hunter2Winter'.length; // the cut falls between the password and the @
  const records = [
    JSON.parse(userLine(dbUrl(cutAt(2000)))),
    { type: 'assistant', message: { content: [{ type: 'text', text: dbUrl(cutAt(500)) }, { type: 'tool_use', id: 'a', name: 'Bash', input: { command: dbUrl(cutAt(200)) } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', is_error: true, content: `Exit code 1\n${dbUrl(cutAt(300))}` }] } },
  ];
  const d = digest(records);
  assert.equal(d.text.includes('hunter2Winter'), false, d.text.replace(/x{20,}/g, 'x…'));
  assert.equal(d.text.split('[masked]').length - 1, 4); // the prompt, the model's text, the command and the error
  for (const line of d.text.trim().split('\n')) assert.ok(line.length <= 2000 + 'USER: '.length, `${line.length}`);
});

test('a token that straddles the cut of a prompt is masked, not half kept', () => {
  const d = digest([JSON.parse(userLine(`${'x'.repeat(1985)} ${TOKENS[1]} and more`))]);
  assert.equal(d.text.includes('ghp_'), false);
  assert.ok(d.text.trimEnd().endsWith(' [masked] and m'), d.text.slice(-40)); // 1,985 + 1 + 8 + 6 characters make 2,000
});

// The session record has had the same order since phase 1: cut, then masked.
test('the record masks a prompt, a verb\'s arguments and the last message before it cuts them', () => {
  const at = (limit) => limit - ' postgres://dbuser:hunter2Winter'.length;
  const text = buildRecord({ ...FIELDS, prompts: [dbUrl(at(200))], verbs: [{ verb: 'task', args: dbUrl(at(200)) }], lastMessage: dbUrl(at(1000)) });
  assert.equal(text.includes('hunter2Winter'), false);
  assert.equal(text.split('[masked]').length - 1, 4); // the first prompt, the prompt list, the verb and the last message
});

test('readTranscript masks a typed prompt before it cuts it to 200 characters', () => {
  const file = write(join(tmp(), 't.jsonl'), `${userLine(dbUrl(200 - ' postgres://dbuser:hunter2Winter'.length))}\n`);
  const [prompt] = readTranscript(file).prompts;
  assert.equal(prompt.includes('hunter2Winter'), false);
  assert.ok(prompt.endsWith('postgres://dbuser:[masked]@db.internal/main'.slice(0, 200 - prompt.indexOf('postgres'))));
  assert.equal(prompt.length, 200);
});
