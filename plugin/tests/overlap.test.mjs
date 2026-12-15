// Tests for the overlap search of the second look (learning review, point 4): which skills
// and memories a draft is compared with. Made with no model. Every path is under a temporary
// HOME, and memory uses the files backend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { overlap } from '../hooks/lib/overlap.mjs';
import { saveLearned, switchSkill, skillsDir } from '../hooks/lib/learned.mjs';
import { tmp, write, snapshot } from './helpers.mjs';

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
const skill = (name, description, body = '# Body\n') => `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;
const SAME = 'Use when a date test fails near midnight, build the date in UTC';

function setup() {
  const env = { HOME: tmp('ad-overlap-'), AGENTICDADDY_MEMORY: 'files' };
  const repo = tmp('ad-repo-');
  const projectDir = join(repo, '.claude', 'skills');
  const pluginRoot = tmp('ad-plugin-');
  const installed = join(env.HOME, '.claude', 'plugins', 'cache', 'market', 'other', '1.0.0');
  write(join(env.HOME, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'other@market': [{ scope: 'user', installPath: installed }], 'gone@market': [{ installPath: join(env.HOME, 'nowhere') }] } }));
  return { env, repo, projectDir, pluginRoot, installed, options: { env, cwd: repo, projectDir, pluginRoot } };
}

// Catches: a draft that repeats what a skill already says, because the second look never saw that skill.
test('it finds a learned skill with its body, a hand-written one, one in the project, a plugin\'s and this plugin\'s own', async () => {
  const s = setup();
  saveLearned({ ...FIELDS, solution: 'LEARNEDBODYWORD is in the body.' }, { session: 'session-a', project: 'proj', env: s.env });
  write(join(skillsDir(s.env), 'dates', 'SKILL.md'), skill('dates', SAME, '# Mine\nHANDWORD\n'));
  write(join(s.projectDir, 'repo-dates', 'SKILL.md'), skill('repo-dates', SAME, '# Repo\nREPOWORD\n'));
  write(join(s.installed, 'skills', 'tz', 'SKILL.md'), skill('tz', `"${SAME}"`, '# Theirs\nPLUGINWORD\n'));
  write(join(s.pluginRoot, 'skills', 'verify', 'SKILL.md'), skill('verify', SAME, '# Ours\nOWNWORD\n'));
  write(join(skillsDir(s.env), 'unrelated', 'SKILL.md'), skill('unrelated', 'Use when a webpack build runs out of memory'));
  const found = await overlap(FIELDS, s.options);
  const byName = Object.fromEntries(found.skills.map((entry) => [entry.name, entry]));
  assert.deepEqual(Object.keys(byName).sort(), ['dates', 'learned-date-in-utc', 'repo-dates', 'tz', 'verify']);
  assert.deepEqual(found.skills.map((entry) => entry.label), ['S1', 'S2', 'S3', 'S4', 'S5']);
  assert.deepEqual([byName['learned-date-in-utc'].kind, byName.dates.kind, byName['repo-dates'].kind, byName.tz.kind, byName.verify.kind], ['learned', 'yours', 'yours', 'plugin', 'plugin']);
  assert.ok(byName['learned-date-in-utc'].body.includes('LEARNEDBODYWORD'));
  assert.ok(byName.dates.body.includes('HANDWORD') && byName['repo-dates'].body.includes('REPOWORD') && byName.tz.body.includes('PLUGINWORD') && byName.verify.body.includes('OWNWORD'));
  assert.equal(byName.dates.path, join(skillsDir(s.env), 'dates', 'SKILL.md'));
});

// Catches: an automatic run told it may add to a file in a repo, and a switched-off skill that nobody compares with.
test('a learned skill in the repo is fixed unless the save is for the repo, and one the person switched off is shown as off', async () => {
  const s = setup();
  const project = s.repo.split('/').at(-1);
  saveLearned(FIELDS, { session: 'session-a', project, env: s.env, projectDir: s.projectDir, toProject: true });
  const kinds = async (options) => (await overlap(FIELDS, { ...s.options, ...options })).skills.map((entry) => [entry.name, entry.kind]);
  assert.deepEqual(await kinds(), [['learned-date-in-utc', 'fixed']]);
  assert.deepEqual(await kinds({ toProject: true }), [['learned-date-in-utc', 'learned']]);
  switchSkill('learned-date-in-utc', { on: false, toProject: true, env: s.env, projectDir: s.projectDir });
  const [off] = (await overlap(FIELDS, s.options)).skills;
  assert.deepEqual([off.name, off.kind], ['learned-date-in-utc', 'off']);
  assert.ok(off.body.includes(FIELDS.solution));
});

// Catches: a password in a skill's description sent to the second call (review, round 1).
test('a secret in a description is masked before the description is cut', async () => {
  const s = setup();
  const secret = 'postgres://dbuser:hunter2Winter@db.internal/main';
  write(join(skillsDir(s.env), 'near', 'SKILL.md'), skill('near', `${FIELDS.description} ${secret}`));
  write(join(skillsDir(s.env), 'at-the-cut', 'SKILL.md'), skill('at-the-cut', `${FIELDS.description.padEnd(368, ' x')} ${secret}`));
  const found = (await overlap(FIELDS, s.options)).skills;
  assert.equal(found.length, 2);
  for (const entry of found) assert.equal(entry.description.includes('hunter2'), false, entry.name);
});

// Catches: one project's rule added to another project's learned skill, or dropped because the other project has it.
test('a learned skill scoped to another project is not shown, switched on or off', async () => {
  const s = setup();
  saveLearned({ ...FIELDS, scope: 'project' }, { session: 'session-a', project: 'some-other-repo', env: s.env });
  assert.deepEqual((await overlap(FIELDS, s.options)).skills, []);
  switchSkill('learned-date-in-utc', { on: false, env: s.env });
  assert.deepEqual((await overlap(FIELDS, s.options)).skills, []);
});

test('it reads nothing from the old learned folder, and changes no file', async () => {
  const s = setup();
  write(join(skillsDir(s.env), 'learned', 'SKILL.md'), skill('learned', SAME));
  write(join(skillsDir(s.env), 'learned', 'date-in-utc.md'), `# ${SAME}\n`);
  write(join(skillsDir(s.env), 'learned', 'dates', 'SKILL.md'), skill('dates', SAME));
  const before = snapshot(s.env.HOME);
  assert.deepEqual((await overlap(FIELDS, s.options)).skills, []);
  assert.deepEqual(snapshot(s.env.HOME), before);
});

// Catches: a skill on the same subject that is never shown, because its description is worded
// differently and only its body holds the telling words (live check).
test('a hand-written skill on the same subject is found by the rare words in its body, among many that share only common ones', async () => {
  const s = setup();
  for (let i = 0; i < 40; i++) write(join(s.installed, 'skills', `plugin-${i}`, 'SKILL.md'), skill(`plugin-${i}`, `Use when a test run fails and you must find the cause in project ${i}`, '# Steps\nRun the test, read the error, pass the fix on.\n'));
  write(join(skillsDir(s.env), 'node-runner', 'SKILL.md'), skill('node-runner', 'Use when running the Node runner', '# Node\nRun one file with node --test. A quoted glob works too. A folder does not.\n'));
  const found = await overlap({ ...FIELDS, name: 'node-test-folder-glob', title: 'node --test fails on a folder; pass a quoted glob', description: 'Use when node --test fails with Cannot find module on a folder. Pass a quoted glob instead.' }, s.options);
  assert.equal(found.skills[0]?.name, 'node-runner');
});

test('at most five skills, the closest first, each body masked whole and then cut', async () => {
  const s = setup();
  for (let i = 0; i < 8; i++) write(join(skillsDir(s.env), `dates-${i}`, 'SKILL.md'), skill(`dates-${i}`, SAME));
  write(join(skillsDir(s.env), 'closest', 'SKILL.md'), skill('closest', `${FIELDS.description} ${FIELDS.title}`, `${'x'.repeat(1480)} postgres://dbuser:hunter2Winter@db.internal/main ${'y'.repeat(4000)}`));
  write(join(skillsDir(s.env), 'far', 'SKILL.md'), skill('far', 'Use when a date looks odd'));
  const found = await overlap(FIELDS, s.options);
  assert.equal(found.skills.length, 5);
  assert.equal(found.skills[0].name, 'closest');
  assert.equal(found.skills.some((entry) => entry.name === 'far'), false);
  assert.ok(found.skills[0].body.length <= 1600);
  assert.equal(found.skills[0].body.includes('hunter2'), false);
});

test('it finds a memory of the project and a global one that hold most of the draft\'s words, with their text', async () => {
  const s = setup();
  const memory = join(s.env.HOME, '.claude', 'agenticdaddy', 'memory');
  const project = s.repo.split('/').at(-1);
  write(join(memory, 'projects', project, 'ad', 'notes', 'dates.md'), 'A date test fails near midnight on some machines: build the date in UTC. PROJECTMEMORYWORD\n');
  write(join(memory, 'global', 'ad', 'notes', 'utc.md'), 'Remember: date test fails midnight, build in UTC everywhere, machines differ by a day. GLOBALMEMORYWORD\n');
  write(join(memory, 'global', 'ad', 'notes', 'lunch.md'), 'The date of the team lunch.\n');
  const found = await overlap(FIELDS, s.options);
  assert.deepEqual(found.memories.map((entry) => [entry.label, entry.scope, entry.key]).sort(), [['M1', 'project', 'ad/notes/dates'], ['M2', 'global', 'ad/notes/utc']]);
  assert.ok(found.memories[0].text.includes('PROJECTMEMORYWORD'));
});

test('with no skills folder, no plugins file and no memory it finds nothing and does not throw', async () => {
  const env = { HOME: tmp('ad-overlap-'), AGENTICDADDY_MEMORY: 'files' };
  assert.deepEqual(await overlap(FIELDS, { env, cwd: tmp(), pluginRoot: tmp() }), { skills: [], memories: [] });
});
