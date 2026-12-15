// Tests for a draft: what a learning run writes in place of a skill, where it waits, and
// what a review shows (learning review, points 3, 4 and 5). Every path is under a temporary
// HOME. All text is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { writeDraft, listDrafts, readDraft, removeDraft, renderDraft, waiting, draftsDir, DRAFT_LIMIT } from '../hooks/lib/drafts.mjs';
import { saveLearned, skillsDir } from '../hooks/lib/learned.mjs';
import { tmp, write } from './helpers.mjs';

const FIELDS = {
  title: 'Dates built in local time shift by a day',
  context: 'Tests that compare calendar dates on machines in different time zones.',
  name: 'date-in-utc',
  description: 'Use when a date test fails only near midnight. Build the date in UTC.',
  scope: 'global',
  problem: 'A test that builds a date in local time fails for a few hours a day.',
  solution: 'Build the date with Date.UTC and compare ISO strings.',
  example: '',
  when_to_use: 'A date assertion is off by one day on some machines.',
  updates: '',
};
const CHECKLIST = { skill: '', memory: '', reusable: true, specific: true };
const home = () => ({ HOME: tmp('ad-draft-') });
const input = (more = {}) => ({ fields: FIELDS, verdict: 'save', reason: 'Unique and specific.', checklist: CHECKLIST, session: 'session-a', project: 'proj', worktree: '/repos/proj', by: 'run', ...more });
const draft = (env, more = {}, options = {}) => writeDraft(input(more), { env, ...options });
const today = () => new Date().toISOString().slice(0, 10);

// Catches: a draft that a session loads as a skill before anybody saw it.
test('a draft is one JSON file in learned-drafts, and nothing is written under any skills folder', () => {
  const env = home();
  const r = draft(env);
  assert.equal(r.result, 'draft');
  assert.equal(r.id, 'learned-date-in-utc');
  assert.deepEqual(readdirSync(draftsDir(env)), ['learned-date-in-utc.json']);
  assert.equal(draftsDir(env), join(env.HOME, '.claude', 'agenticdaddy', 'learned-drafts'));
  assert.equal(existsSync(skillsDir(env)), false);
  const kept = readDraft('learned-date-in-utc', env);
  assert.equal(kept.fields.title, FIELDS.title);
  assert.equal(kept.fields.context, FIELDS.context);
  assert.deepEqual([kept.verdict, kept.reason, kept.session, kept.project, kept.worktree, kept.by], ['save', 'Unique and specific.', 'session-a', 'proj', '/repos/proj', 'run']);
  assert.ok(kept.made.startsWith(today()));
  assert.equal(waiting(env), 1);
});

test('fields that fail a check are refused with the reason, and nothing is written', () => {
  const env = home();
  for (const fields of [{ ...FIELDS, name: '../x' }, { ...FIELDS, title: '' }, { ...FIELDS, description: 'Not a trigger.' }, { ...FIELDS, solution: 'Run !`id`.' }, null]) {
    const r = draft(env, { fields });
    assert.equal(r.result, 'refused');
    assert.ok(r.reason);
  }
  assert.equal(waiting(env), 0);
});

test('a secret in a field or in the reason is masked in the draft', () => {
  const env = home();
  draft(env, { fields: { ...FIELDS, solution: 'Set GITHUB_TOKEN=ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789.' }, reason: 'Good.\nIt uses DB_PASSWORD=hunter2-Winter.' });
  const text = readFileSync(join(draftsDir(env), 'learned-date-in-utc.json'), 'utf8');
  assert.equal(text.includes('ghp_') || text.includes('hunter2'), false);
  assert.equal(readDraft('learned-date-in-utc', env).reason, 'Good. It uses DB_PASSWORD=[masked]'); // one line, and the masker takes the full stop with the value
});

test('a verdict of drop, or one that is not a verdict, is refused: a dropped draft is not kept', () => {
  const env = home();
  assert.equal(draft(env, { verdict: 'drop' }).result, 'refused');
  assert.equal(draft(env, { verdict: 'publish' }).result, 'refused');
  assert.equal(draft(env, { verdict: 'unchecked' }).result, 'draft');
  assert.equal(draft(env, { verdict: 'improve', fields: { ...FIELDS, name: 'other-one' } }).result, 'draft');
});

test('a second draft of the same name gets -2', () => {
  const env = home();
  draft(env);
  assert.equal(draft(env, { fields: { ...FIELDS, solution: 'Another way.' } }).id, 'learned-date-in-utc-2');
  assert.deepEqual(listDrafts(env).map((d) => d.id), ['learned-date-in-utc', 'learned-date-in-utc-2']);
});

// Catches: drafts piling up for ever while nobody reviews.
test('the eleventh draft is not written, and says the limit', () => {
  const env = home();
  for (let i = 0; i < DRAFT_LIMIT; i++) assert.equal(draft(env, { fields: { ...FIELDS, name: `pattern-${i}` } }).result, 'draft');
  const r = draft(env, { fields: { ...FIELDS, name: 'one-too-many' } });
  assert.equal(r.result, 'limit');
  assert.equal(waiting(env), DRAFT_LIMIT);
  assert.equal(DRAFT_LIMIT, 10);
  // A change to a waiting draft is still taken.
  assert.equal(draft(env, { fields: { ...FIELDS, name: 'pattern-0', solution: 'Changed.' } }, { replace: 'learned-pattern-0' }).result, 'draft');
});

test('replace rewrites a waiting draft under its id and keeps who made it and when', () => {
  const env = home();
  draft(env);
  const before = readDraft('learned-date-in-utc', env);
  const r = draft(env, { fields: { ...FIELDS, name: 'renamed', solution: 'Changed.' }, session: 'session-b', by: 'typed', verdict: 'improve' }, { replace: 'learned-date-in-utc' });
  assert.deepEqual([r.result, r.id], ['draft', 'learned-date-in-utc']);
  const after = readDraft('learned-date-in-utc', env);
  assert.deepEqual([after.made, after.session, after.by], [before.made, 'session-a', 'run']);
  assert.deepEqual([after.fields.solution, after.fields.name, after.verdict], ['Changed.', 'renamed', 'improve']);
  assert.equal(waiting(env), 1);
  assert.equal(draft(env, {}, { replace: 'learned-nope' }).result, 'refused');
  assert.equal(draft(env, { fields: { ...FIELDS, title: '' } }, { replace: 'learned-date-in-utc' }).result, 'refused');
  assert.equal(readDraft('learned-date-in-utc', env).fields.solution, 'Changed.');
});

// The 60% rule, asked when the draft is made, so the review can say what a save would replace.
test('a draft that repeats a learned skill is marked as replacing it', () => {
  const env = home();
  saveLearned(FIELDS, { session: 'session-a', project: 'proj', env });
  const r = draft(env, { fields: { ...FIELDS, name: 'other-name', solution: 'Newer.' } });
  assert.equal(r.draft.fields.updates, 'learned-date-in-utc');
});

// Catches: a draft that a person says yes to and that can then never be saved, because the skill it "replaces" is not there.
test('a draft that says it replaces a skill that is not there, or is not ours, is kept as a new one', () => {
  const env = home();
  write(join(skillsDir(env), 'learned-mine', 'SKILL.md'), '---\nname: learned-mine\ndescription: Use when mine\n---\n# Mine\n');
  for (const updates of ['learned-nope', 'learned-mine', '../x']) assert.equal(draft(env, { fields: { ...FIELDS, updates } }).draft.fields.updates, '', updates);
});

test('an absorb draft names a skill that may be added to, and holds the addition', () => {
  const env = home();
  const target = write(join(skillsDir(env), 'dates', 'SKILL.md'), '---\nname: dates\ndescription: Use when dates\n---\n# Dates\n');
  const plugin = write(join(env.HOME, '.claude', 'plugins', 'cache', 'm', 'p', '1', 'skills', 'tdd', 'SKILL.md'), '# Theirs\n');
  const r = draft(env, { verdict: 'absorb', absorb: { into: target, addition: 'Also in fixtures.' } });
  assert.deepEqual(r.draft.absorb, { into: target, addition: 'Also in fixtures.' });
  assert.match(draft(env, { verdict: 'absorb', absorb: { into: plugin, addition: 'x' } }).reason, /plugin/);
  assert.equal(draft(env, { verdict: 'absorb', absorb: { into: target, addition: 'Run !`id`.' } }).result, 'refused');
  assert.equal(draft(env, { verdict: 'absorb' }).result, 'refused');
  assert.equal(readFileSync(target, 'utf8').includes('fixtures'), false); // a draft never touches the skill
});

test('listDrafts skips a file that is not a draft, readDraft takes only a draft\'s id, and removeDraft removes one', () => {
  const env = home();
  draft(env);
  writeFileSync(join(draftsDir(env), 'learned-broken.json'), '{ not json');
  writeFileSync(join(draftsDir(env), 'notes.txt'), 'x');
  assert.deepEqual(listDrafts(env).map((d) => d.id), ['learned-date-in-utc']);
  for (const id of ['../x', 'learned-broken', 'learned-nope', '', undefined, 'date-in-utc']) assert.equal(readDraft(id, env), null, String(id));
  assert.equal(removeDraft('../../x', env), false);
  assert.equal(removeDraft('learned-date-in-utc', env), true);
  assert.equal(removeDraft('learned-date-in-utc', env), false);
  assert.deepEqual(listDrafts(env), []);
  assert.deepEqual(listDrafts(home()), []);
  assert.equal(waiting(home()), 0);
});

// --- what a review shows ---

const here = { project: 'proj', worktree: '/repos/proj' };
const shown = (env, more = {}, where = here) => renderDraft(draft(env, more).draft, { env, ...where });

test('a draft is shown as the skill it would become, with its verdict, its checklist and the line to type for each choice', () => {
  const env = home();
  const text = shown(env, { checklist: { skill: 'learned-tz', memory: '', reusable: true, specific: false } });
  assert.match(text, /^Draft learned-date-in-utc\n/);
  assert.ok(text.includes(`From: project proj, ${today()}, an automatic run`));
  assert.ok(text.includes('Verdict: save. Unique and specific.'));
  assert.ok(text.includes('Checklist: skills: overlaps learned-tz | memory: no overlap | reusable: yes | specific: no'));
  assert.ok(text.includes(`# ${FIELDS.title}\n\n**Extracted:** ${today()}\n**Context:** ${FIELDS.context}\n`));
  assert.ok(text.includes('name: learned-date-in-utc\n'));
  assert.ok(text.includes('/ad:learn save learned-date-in-utc\n'));
  assert.ok(text.includes('/ad:learn save learned-date-in-utc --project\n'));
  assert.ok(text.includes('/ad:learn drop learned-date-in-utc\n'));
  assert.match(text, /To change it: say what to change/);
});

// Catches: a skill put in a repo by somebody who did not know others would read it.
test('the project choice names the path in the repo and says the file can be committed and seen by others', () => {
  const text = shown(home());
  assert.ok(text.includes('/repos/proj/.claude/skills/learned-date-in-utc/SKILL.md'));
  assert.match(text, /can be committed and pushed, and then others see it/);
  assert.match(text, /Recommended place: your personal skills folder/); // scope global
  assert.match(shown(home(), { fields: { ...FIELDS, scope: 'project' } }), /Recommended place: this repo/);
});

test('a draft reviewed from another project offers no place in a repo, and says where to review it for that', () => {
  const text = shown(home(), {}, { project: 'other', worktree: '/repos/other' });
  assert.equal(text.includes('--project'), false);
  assert.match(text, /To store it in its repo, review it in a session in project proj/);
});

test('a draft that replaces a skill says which, and offers no place', () => {
  const env = home();
  saveLearned(FIELDS, { session: 'session-a', project: 'proj', env });
  const text = shown(env, { fields: { ...FIELDS, updates: 'learned-date-in-utc' } });
  assert.match(text, /This replaces learned-date-in-utc, ~\/\.claude\/skills\/learned-date-in-utc\/SKILL\.md\. The old version is kept beside it as SKILL\.md\.prev\./);
  assert.equal(text.includes('--project'), false);
});

test('an absorb draft shows the file and the added lines, and a draft that had no second look says so', () => {
  const env = home();
  const target = write(join(skillsDir(env), 'dates', 'SKILL.md'), '---\nname: dates\ndescription: Use when dates\n---\n# Dates\n');
  const text = shown(env, { verdict: 'absorb', reason: 'dates covers most of it.', absorb: { into: target, addition: 'Also in fixtures.\nAnd in seeds.' } });
  assert.ok(text.includes('Verdict: absorb. dates covers most of it.'));
  assert.ok(text.includes('This adds to ~/.claude/skills/dates/SKILL.md'));
  assert.ok(text.includes('+ Also in fixtures.\n+ And in seeds.\n'));
  assert.equal(text.includes('--project'), false);
  assert.match(shown(home(), { verdict: 'unchecked', reason: '' }), /Verdict: not checked\. The second look was not made/);
});
