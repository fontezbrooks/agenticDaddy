// Made-up transcript stretches for the learning tests: what a person typed, what Claude said,
// and each tool call with its result, as the records Claude Code writes.
let calls = 0;
export const user = (text) => ({ type: 'user', message: { role: 'user', content: text } });
export const says = (text) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
export function call(name, input, result = 'ok', isError = false) {
  const id = `call-${calls += 1}`;
  return [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: result, is_error: isError }] } },
  ];
}
export const bash = (command, result, isError) => call('Bash', { command }, result, isError);
export const edit = (file = '/repo/src/region.mjs') => call('Edit', { file_path: file, old_string: 'a', new_string: 'b' });
export const search = (query) => call('WebSearch', { query }, `Results for ${query}`);

const red = () => bash('node --test', 'Exit code 1\nℹ fail 1', true);
const green = () => bash('node --test', 'ℹ pass 4\nℹ fail 0');

// A check that failed three times, with edits between, and then passed.
export const debugging = () => [
  user('Add the CA region to the tax table.'), says('Adding it.'), ...edit(),
  ...red(), says('The lookup returns undefined.'), ...edit(), ...red(), ...edit('/repo/src/price.mjs'), ...red(),
  says('The root cause: normalize() lowercases the code and the table keys are uppercase.'), ...edit(), ...green(),
  says('Fixed. All tests pass.'),
];

// Four lookups and then a file written from them.
export const research = () => [
  user('Find out how to cache the price feed and set it up.'),
  ...search('http cache stale-while-revalidate'), ...search('node fetch cache header'), ...search('etag weak comparison'), ...search('cache-control max-age api'),
  says('An ETag with If-None-Match fits, because the feed changes at no fixed time.'), ...edit('/repo/src/feed.mjs'),
  says('The feed now sends If-None-Match.'),
];

// The owner's example: the person corrects how Claude read the request twice, and the third try is right.
export const correction = () => [
  user('Make the export show only what matters to the sales team.'),
  says('I read that as: hide the columns sales does not use. Hiding twelve columns.'), ...edit('/repo/src/export.mjs'),
  user('That is not what I meant. Leave every column. I want fewer rows.'),
  says('So you want a row limit. I will cut the export at 100 rows.'), ...edit('/repo/src/export.mjs'),
  user('Another misunderstanding. No limit. Only the rows of deals that changed this week, and tell me how you read it before you build it.'),
  says('My reading: every column stays, and a row is in the export when its deal changed in the last 7 days. Building that.'), ...edit('/repo/src/export.mjs'),
  says('The export now holds the deals that changed in the last 7 days, with all columns.'),
];
export const accepted = () => [user('Yes, exactly that. Now add the same filter to the weekly mail.'), says('Adding it to the mail.'), ...edit('/repo/src/mail.mjs')];

// Work with nothing in it to learn: a question, a file read and one edit.
export const plain = () => [user('What does region.mjs do, and rename its helper to toRegion.'), says('It maps a code to a rate.'), ...call('Read', { file_path: '/repo/src/region.mjs' }, 'const a = 1;'), ...edit(), says('Renamed.')];

export const lines = (records) => `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
