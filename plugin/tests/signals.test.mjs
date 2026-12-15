// Tests for the signals that start learning (lib/signals.mjs): found in a stretch of the
// transcript with no model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { signals } from '../hooks/lib/signals.mjs';
import { user, says, call, bash, edit, search, debugging, research, correction, accepted, plain } from './stretches.mjs';

const seen = (records, options) => signals(records, options).seen;
const red = (output = 'Exit code 1\nℹ fail 1') => bash('node --test', output, true);
const green = () => bash('node --test', 'ℹ pass 1\nℹ fail 0');

test('a check that failed three times and passed after edits is debugging', () => {
  assert.deepEqual(signals(debugging()), { seen: ['debugging'], isOpen: false });
});

// Catches: a paid run for every test-first step.
test('a test that is red once or twice and then green is ordinary test-first work, not debugging', () => {
  assert.deepEqual(seen([...red(), ...edit(), ...green()]), []);
  assert.deepEqual(seen([...red(), ...edit(), ...red(), ...edit(), ...green()]), []);
});

test('a check that still fails, one that passed with no edit, and one whose failures belong to two commands are not a fix', () => {
  assert.deepEqual(seen([...red(), ...edit(), ...red(), ...edit(), ...red()]), []);
  assert.deepEqual(seen([...red(), ...red(), ...red(), ...green()]), []);
  assert.deepEqual(seen([...red(), ...edit(), ...bash('npx tsc', 'Exit code 2', true), ...edit(), ...red(), ...edit(), ...green()]), []);
});

test('a failure that the command hid behind a pipe counts, and a search that found nothing, a refused edit and a denied command do not', () => {
  const piped = (output) => bash('cd /repo && node --test 2>&1 | tail -5', output);
  assert.deepEqual(seen([...piped('ℹ fail 2'), ...edit(), ...piped('ℹ fail 1'), ...edit(), ...piped('ℹ fail 1'), ...edit(), ...piped('ℹ fail 0')]), ['debugging']);
  const none = () => bash('grep -rn toRegion src', 'Exit code 1', true);
  assert.deepEqual(seen([...none(), ...edit(), ...none(), ...none(), ...edit(), ...bash('grep -rn toRegion src', 'src/a.mjs:1')]), []);
  const refused = () => call('Edit', { file_path: '/a' }, 'File has not been read yet', true);
  assert.deepEqual(seen([...refused(), ...refused(), ...refused(), ...edit(), ...green()]), []);
  const denied = () => bash('node --test', 'The user denied this command', true);
  assert.deepEqual(seen([...denied(), ...edit(), ...denied(), ...denied(), ...edit(), ...green()]), []);
});

test('a program inside a heredoc is text, not a command that failed', () => {
  const script = (result, isError) => bash("cat > /repo/a.mjs <<'EOF'\nnode --test\nEOF", result, isError);
  assert.deepEqual(seen([...script('Exit code 1', true), ...script('Exit code 1', true), ...script('Exit code 1', true), ...edit(), ...script('')]), []);
});

test('a command that first patches a file with a script and then runs the tests is that test run', () => {
  const both = (output, isError) => bash("python3 - <<'PY'\nprint('patch')\nPY\nnode --test", output, isError);
  assert.deepEqual(seen([...both('Exit code 1', true), ...edit(), ...red(), ...edit(), ...both('Exit code 1', true), ...edit(), ...green()]), ['debugging']);
  assert.deepEqual(seen([...bash('pytest', 'Exit code 1', true), ...edit(), ...bash('pytest', 'Exit code 1', true), ...bash('pytest', 'Exit code 1', true), ...edit(), ...bash('pytest', '4 passed')]), ['debugging']);
});

test('a fault the person reported is debugging once an edit and a passing check, or the person going on, followed it', () => {
  const report = user('The export is broken: it crashes on an empty list.');
  assert.deepEqual(seen([report, says('Looking.'), ...edit()]), []);
  assert.deepEqual(seen([report, says('Looking.'), ...edit(), ...green()]), ['debugging']);
  assert.deepEqual(seen([report, says('Looking.'), ...edit(), user('Good. Next, the mail.')]), ['debugging']);
  assert.deepEqual(seen([report, says('Looking.'), ...edit(), user('It still fails on an empty list.')]), []);
  assert.deepEqual(seen([report, says('An empty list has no first row.'), user('Thanks.')]), []); // asked, nothing fixed
});

test('four lookups and then an edit, or the person going on, are research, and three are not', () => {
  assert.deepEqual(seen(research()), ['research']);
  const four = ['a', 'b', 'c', 'd'].flatMap(search);
  assert.deepEqual(seen([user('Compare them.'), ...four, says('Take the second.')]), []);
  assert.deepEqual(seen([user('Compare them.'), ...four, says('Take the second.'), user('Do that.')]), ['research']);
  assert.deepEqual(seen([user('Compare them.'), ...four.slice(0, 6), says('Take the second.'), ...edit()]), []);
});

test('lookups are web searches, page reads, library docs and research agents, and a failed one does not count', () => {
  const mixed = [...search('a'), ...call('WebFetch', { url: 'https://example.com' }), ...call('mcp__context7__query-docs', { query: 'a' }), ...call('Agent', { subagent_type: 'deep-research', prompt: 'a' })];
  assert.deepEqual(seen([...mixed, ...edit()]), ['research']);
  assert.deepEqual(seen([...mixed.slice(0, 6), ...call('WebFetch', { url: 'https://example.com' }, 'HTTP 403', true), ...edit()]), []);
  assert.deepEqual(seen([...mixed.slice(0, 6), ...call('Agent', { subagent_type: 'code-reviewer', prompt: 'a' }), ...edit()]), []);
});

// The owner's example. Catches: a run that starts in the middle of the back-and-forth and reads half of it.
test('a person who corrects the assistant twice: open after each correction, settled once they go on', () => {
  const all = correction();
  assert.deepEqual(signals(all), { seen: ['correction'], isOpen: true });
  assert.deepEqual(signals([...all, ...accepted()]), { seen: ['correction'], isOpen: false });
});

test('at a compaction or an end nobody can go on any more, so what waits counts as settled', () => {
  assert.deepEqual(signals(correction(), { ending: true }), { seen: ['correction'], isOpen: false });
  const asked = [user('Compare them.'), ...['a', 'b', 'c', 'd'].flatMap(search), says('Take the second.')];
  assert.deepEqual(seen(asked, { ending: true }), ['research']);
  assert.deepEqual(seen(plain(), { ending: true }), []);
});

test('words that correct, and words that only look like it', () => {
  const corrects = (text) => seen([user('Start.'), says('Done.'), user(text)], { ending: true }).includes('correction');
  for (const text of [
    'No, use the other file.', "That's not what I asked for.", 'I meant the second one.', 'You misunderstood the request.', 'Another missunderstanding, I do want it saved.',
    'Wrong file.', "You didn't run the tests.", 'Actually, I want it the other way round.', 'Why did you delete that?', 'Good. But stop, leave the old name.', "I didn't ask for a rewrite.",
  ]) assert.equal(corrects(text), true, text);
  for (const text of [
    '1. No need. I approved it 2. No, 8 is fine', 'Yes, go on.', 'Add a note that says no data.', 'There is no rush.', 'Now add the weekly mail.', 'What is wrong with the build?', 'Show me what it is not doing.',
  ]) assert.equal(corrects(text), false, text);
});

test('a first prompt corrects nothing, and neither does a message another agent or Orca sent', () => {
  assert.deepEqual(seen([user('No, that is wrong.'), says('Ok.')], { ending: true }), []);
  for (const text of ['──── From: WORKER-1 (worker_done) ────\nNo, that is not what I meant.', '[Orca: Item 9 has no worker. You missed it, start the work.]']) {
    assert.deepEqual(seen([user('Start.'), says('Done.'), user(text)], { ending: true }), [], text);
  }
  assert.deepEqual(seen([user('Start.'), says('Done.'), user('[Orca: your live work now, as data.]\n\nNo, that is not what I meant.')], { ending: true }), ['correction']);
});

test('a stretch with a question, a file read and one edit has no signal, and neither has an empty one', () => {
  assert.deepEqual(signals(plain()), { seen: [], isOpen: false });
  assert.deepEqual(signals([]), { seen: [], isOpen: false });
});

test('records of a sub-agent, records nobody typed and records with a broken shape are skipped', () => {
  const side = debugging().map((record) => ({ ...record, isSidechain: true }));
  assert.deepEqual(seen(side), []);
  assert.deepEqual(seen([user('Start.'), says('Done.'), { ...user('No, that is wrong.'), isMeta: true }], { ending: true }), []);
  assert.deepEqual(seen([null, {}, { type: 'assistant' }, { type: 'assistant', message: { content: [null, { type: 'tool_use' }] } }, { type: 'user', message: { content: [null] } }]), []);
});
