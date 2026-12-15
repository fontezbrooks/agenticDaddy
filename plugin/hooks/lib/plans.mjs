// Plan files (plugin spec 6.4): read them, check their format, and change single lines.
// The load rule imports this module at every session start, so it reads nothing and
// starts nothing until a function is called. planLine() is the one place the plan line is made.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { root } from './state.mjs';

export const SIZES = ['small', 'standard', 'large'];
const SMALL_TASKS = 3;
const SMALL_FILES = 5;
const STALE_DAYS = 7;
const DAY_MS = 86400000;

const TASK_LINE = /^- \[( |x)\] (T\d+)\b[ \t]*(.*)$/i;
const TEST_VALUES = new Set(['new', 'changed', 'none']);
const EMPTY_WORDS = new Set(['', 'n/a', 'na', 'none', '-']);
// Labels that start a field inside a task. Goal, Size and Red first are read and not required.
const FIELDS = { files: 'Files', change: 'Change', test: 'Test', catches: 'Catches', check: 'Check', expected: 'Expected', reviewFocus: 'Review focus', red: 'Red', doneLine: 'Done', goal: 'Goal', size: 'Size', redFirst: 'Red first' };
const FIELD_LINE = new RegExp(`^\\s+(${Object.values(FIELDS).join('|')}):[ \\t]*(.*)$`);
const KEY_OF = Object.fromEntries(Object.entries(FIELDS).map(([key, label]) => [label, key]));

export function plansDir(project) {
  return join(root(), 'plans', project);
}

const expandHome = (path) => (path.startsWith('~/') ? join(process.env.HOME, path.slice(2)) : path);
const isBlank = (value) => EMPTY_WORDS.has(String(value ?? '').trim().toLowerCase().replace(/\.$/, ''));

// { front, body } as line arrays, or null when the text has no front matter.
function split(text) {
  const lines = String(text).split('\n');
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  return end < 0 ? null : { front: lines.slice(1, end), body: lines.slice(end + 1), bodyStart: end + 1 };
}

function frontFields(front) {
  const value = (name) => front.find((line) => line.startsWith(`${name}:`))?.slice(name.length + 1).trim() ?? '';
  // plan new writes one field per line. The spec's older form has three on the worktree line.
  const oneLine = value('worktree').match(/^(.*?)\s+branch:\s*(.*?)(?:\s+design:\s*(.*))?$/);
  return {
    status: value('status'),
    approved: value('approved'),
    size: value('size'),
    worktree: oneLine ? oneLine[1] : value('worktree'),
    branch: oneLine ? oneLine[2] : value('branch'),
    design: oneLine ? (oneLine[3] ?? '') : value('design'),
  };
}

// The whole plan: { front, title, goal, constraints, tasks, rulings }. Lenient: a missing
// part comes back empty, and validatePlan says what is wrong. Each task carries `line` and
// `end`, the range of its block in the text's lines, for the commands that write into it.
export function parsePlan(text) {
  const parts = split(text);
  const body = parts ? parts.body : String(text).split('\n');
  const offset = parts ? parts.bodyStart : 0;
  const first = (pattern) => body.find((line) => pattern.test(line))?.replace(pattern, '').trim() ?? '';
  // "Goal:" or "Constraints:" and the lines under it, up to a blank line, a task or a heading.
  const section = (label) => {
    const at = body.findIndex((line) => line.startsWith(`${label}:`));
    if (at < 0) return '';
    const stop = body.findIndex((line, i) => i > at && (line.trim() === '' || TASK_LINE.test(line) || /^(#|Goal:|Constraints:|Rulings:)/.test(line)));
    return [body[at].slice(label.length + 1), ...body.slice(at + 1, stop < 0 ? body.length : stop)].map((line) => line.trim()).filter(Boolean).join('\n');
  };
  const tasks = [];
  const rulings = [];
  let task = null;
  let key = null;
  let inRulings = false;
  body.forEach((line, i) => {
    const head = line.match(TASK_LINE);
    if (head) {
      task = { id: head[2].toUpperCase(), title: head[3].trim(), done: head[1] !== ' ', line: offset + i, end: offset + i + 1,
        files: '', change: '', test: '', catches: '', check: '', expected: '', reviewFocus: '', red: '', doneLine: '' };
      tasks.push(task);
      key = null;
      inRulings = false;
    } else if (/^Rulings:/.test(line)) {
      task = null;
      inRulings = true;
    } else if (/^#/.test(line)) {
      task = null;
      inRulings = false;
    } else if (inRulings) {
      if (/^- /.test(line)) rulings.push(line.slice(2).trim());
    } else if (task && line.trim() !== '') {
      task.end = offset + i + 1;
      key = readField(task, line, key);
    }
  });
  for (const t of tasks) {
    t.test = t.test.toLowerCase();
    t.files = t.files.split(',').map((f) => f.replace(/`/g, '').replace(/\s*\([^)]*\)\s*$/, '').trim()).filter((f) => f !== '' && !/^none\b/i.test(f));
  }
  return { front: frontFields(parts?.front ?? []), title: first(/^# /), goal: section('Goal'), constraints: section('Constraints'), tasks, rulings };
}

// "Test: new   Catches: ..." and "Check: <command>   Expected: ..." share a line.
const PAIRS = { test: ['catches', /\s*Catches:\s*/], check: ['expected', /\s+Expected:\s*/] };

// Puts one line of a task's block into the task. Returns the field later lines continue.
function readField(task, line, current) {
  const field = line.match(FIELD_LINE);
  if (!field) {
    if (current) task[current] = `${task[current]}\n${line.trim()}`.trim();
    return current;
  }
  const key = KEY_OF[field[1]];
  const pair = PAIRS[key];
  const at = pair ? field[2].search(pair[1]) : -1;
  if (at < 0) {
    task[key] = field[2].trim();
    return key;
  }
  task[key] = field[2].slice(0, at).trim();
  task[pair[0]] = field[2].slice(at).replace(pair[1], '').trim();
  return pair[0];
}

// What is wrong with a plan, one line per problem. An empty list means it can be written.
export function validatePlan(plan, size) {
  const problems = [];
  if (!plan.title) problems.push('The plan has no title line ("# <title>").');
  if (!plan.goal) problems.push('The plan has no "Goal:" line.');
  if (!plan.constraints) problems.push('The plan has no "Constraints:" line.');
  if (plan.tasks.length === 0) problems.push('The plan has no tasks. A task line looks like "- [ ] T1 <title>".');
  const seen = new Set();
  for (const t of plan.tasks) {
    if (seen.has(t.id)) problems.push(`${t.id} is used more than once.`);
    seen.add(t.id);
    if (t.files.length === 0) problems.push(`${t.id} has no "Files:".`);
    if (!t.change) problems.push(`${t.id} has no "Change:".`);
    if (!TEST_VALUES.has(t.test)) problems.push(`${t.id} needs "Test: new", "Test: changed" or "Test: none".`);
    else if (t.test !== 'none' && isBlank(t.catches)) problems.push(`${t.id} is "Test: ${t.test}" and its "Catches:" is empty. Name the production change that should make the test fail.`);
    if (isBlank(t.check)) problems.push(`${t.id} has no "Check:" command. Every task needs one command that exits 0 only when the task is done. For work with no test, the command checks that the evidence exists.`);
    if (!t.expected) problems.push(`${t.id} has no "Expected:" after its Check.`);
    if (!t.reviewFocus) problems.push(`${t.id} has no "Review focus:".`);
  }
  if (size === 'small') {
    const files = new Set(plan.tasks.flatMap((t) => t.files));
    if (plan.tasks.length > SMALL_TASKS) problems.push(`A small plan has at most ${SMALL_TASKS} tasks. This one has ${plan.tasks.length}: use --size standard.`);
    if (files.size > SMALL_FILES) problems.push(`A small plan touches at most ${SMALL_FILES} files. This one names ${files.size}: use --size standard.`);
  }
  return problems;
}

// { file, status, size, worktree, done, total, next, mtime } or null when the file is not a plan.
// A light scan, not parsePlan: load, save and verb call this for every plan in the folder.
export function readPlan(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const parts = split(text);
  if (!parts) return null;
  const front = frontFields(parts.front);
  const tasks = parts.body.map((line) => line.match(TASK_LINE)).filter(Boolean);
  const open = tasks.filter((m) => m[1] === ' ');
  return {
    file,
    status: front.status,
    size: front.size,
    worktree: expandHome(front.worktree),
    done: tasks.length - open.length,
    total: tasks.length,
    next: open.length ? { id: open[0][2].toUpperCase(), title: open[0][3].trim() } : null,
    mtime: statSync(file).mtimeMs,
  };
}

// This worktree's plans, newest first.
export function plansFor(project, worktree) {
  let names;
  try {
    names = readdirSync(plansDir(project)).filter((name) => name.endsWith('.md'));
  } catch {
    return [];
  }
  return names
    .map((name) => readPlan(join(plansDir(project), name)))
    .filter((plan) => plan && plan.worktree === worktree)
    .sort((a, b) => b.mtime - a.mtime || b.file.localeCompare(a.file));
}

export const isOpen = (plan) => plan?.status === 'draft' || plan?.status === 'approved';

// The active plan: the one the state names, else the newest draft or approved plan here.
export function activePlan(state, project, worktree) {
  const named = state.activePlan ? readPlan(state.activePlan) : null;
  return named ?? plansFor(project, worktree).find(isOpen) ?? null;
}

// A draft that has waited more than 7 days is not approved by a bare /ad:implement.
// The age comes from the date in the file name, which plan new sets once. The file's
// modified time would make a draft look new again each time a ruling is added to it.
export function isStale(plan, now = Date.now()) {
  const date = basename(plan.file).match(/^(\d{4}-\d\d-\d\d)-/)?.[1];
  const written = date ? Date.parse(`${date}T00:00:00Z`) : plan.mtime;
  return Math.floor((now - written) / DAY_MS) > STALE_DAYS;
}

// The one plan line: load prints it, and `ad.mjs plan status` opens with it.
export function planLine(plan) {
  if (!plan) return 'Plan: none';
  const next = plan.next ? `, next: ${plan.next.id} ${plan.next.title}` : '';
  return `Plan: ${plan.file} (status: ${plan.status}, ${plan.done}/${plan.total} tasks done${next})`;
}

// The plan text with front matter fields set. A field with no line gets one, after status.
export function setFront(text, fields) {
  const lines = String(text).split('\n');
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (end < 0) return text;
  const find = (name) => lines.findIndex((line, i) => i > 0 && i < lines.indexOf('---', 1) && line.startsWith(`${name}:`));
  for (const [name, value] of Object.entries(fields)) {
    const line = `${name}: ${value}`.trimEnd();
    const at = find(name);
    if (at >= 0) lines[at] = line;
    else lines.splice(find('status') + 1 || 1, 0, line);
  }
  return lines.join('\n');
}
