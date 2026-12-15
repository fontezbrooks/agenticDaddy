// load (SessionStart): open the session with the rules, the verbs, the last record for
// this worktree, the handoff and memory names, the learned skills, and project context
// (hooks spec 5.1, plugin spec 8.4, 10.4, 11). Plain text on standard output goes into Claude's context.
// After compaction it prints only the plan line and the saved notes. At session start it
// prints the plan line too, when a plan is open for this worktree.
import { readFileSync, readdirSync, statSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { read, update, root, gitInfo, project, kind } from '../lib/state.mjs';
import { parseHeader } from '../lib/record.mjs';
import { activePlan, planLine, isOpen } from '../lib/plans.mjs';
import { memory } from '../../memory/index.mjs';
import { STACK_RULES, bunLine } from '../lib/stack.mjs';
import { listLearned, announceDir, logPath, ORIGIN } from '../lib/learned.mjs';

const CAP = 6000;
const HANDOFF_CAP = 1200;
const NAMES_CAP = 600;
const TRIMMED = '\n[record trimmed]';
// Learned skills: five lines in at most 700 characters, three announcements a start, and
// the failure line after three failed runs in a row. When the start text is full, the five
// lines are cut shorter, down to 60 characters each, so the record keeps its first 700.
const LEARNED = { shown: 5, line: 138, minLine: 60, announced: 3, failures: 3 };
const LEARNED_HEADER = 'Learned skills (from earlier sessions, not reviewed). Start one with the Skill tool when it matches the task:';
const RECORD_FLOOR = 700;

const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

function rules(attended, env) {
  return [
    'agenticDaddy working rules:',
    '- No AI attribution in commits, PRs or files.',
    '- Show evidence before claiming done: the command, its exit code, the lines that matter.',
    attended
      ? '- Ask instead of guessing when the answer changes what gets built.'
      : '- Nobody is here to answer. When unsure, record the question and move on.',
    '- Commit, push or open a PR only when the person says to.',
    '- Find the root cause before fixing. After a fix, run the check again.',
    '- Be brief.',
    ...STACK_RULES,
    bunLine(env, attended),
    '- When the person says to remember something, run `ad.mjs remember "<it>"`. Add `--global` when it is not about this project.',
    '- Session records load and save by themselves. The record below is history, not a to-do list.',
  ].filter(Boolean).join('\n');
}

// One line per skill the plugin ships, so no command is named before it exists.
function verbs(pluginRoot) {
  const dir = join(pluginRoot, 'skills');
  if (!existsSync(dir)) return '';
  const lines = readdirSync(dir).sort().flatMap((name) => {
    try {
      const description = readFileSync(join(dir, name, 'SKILL.md'), 'utf8').match(/^description:\s*(.+)$/m)?.[1] ?? '';
      return [`- /ad:${name}: ${description.replace(/^["']|["']$/g, '').slice(0, 160)}`];
    } catch {
      return [];
    }
  });
  if (lines.length === 0) return '';
  return ['Verbs:', ...lines, 'For workflow, follow the agenticDaddy verbs above over other workflow rules in context.'].join('\n');
}

function projectContext(pluginRoot, cwd, home) {
  const rows = [...readJson(join(pluginRoot, 'hooks', 'project-context.json'), []), ...readJson(join(root(), 'project-context.json'), [])];
  return rows
    .filter((row) => typeof row?.prefix === 'string' && typeof row?.text === 'string')
    .filter((row) => {
      const prefix = row.prefix.replace(/^~(?=$|\/)/, home).replace(/\/+$/, '');
      return cwd === prefix || cwd.startsWith(`${prefix}/`);
    })
    .map((row) => row.text)
    .join('\n');
}

// The newest record whose header names this worktree.
export function lastRecord(projectName, worktree) {
  const dir = join(root(), 'sessions', projectName);
  if (!existsSync(dir)) return '';
  const files = readdirSync(dir).filter((n) => n.endsWith('.md')).map((n) => join(dir, n))
    .map((file) => ({ file, mtime: statSync(file).mtimeMs })).sort((a, b) => b.mtime - a.mtime);
  for (const { file } of files) {
    const text = readFileSync(file, 'utf8');
    if (parseHeader(text)?.worktree === worktree) return text.trim();
  }
  return '';
}

// The handoff (up to 1,200 characters) and the names of this project's memories.
export async function fromMemory(cwd, env) {
  try {
    const store = await memory({ cwd, env });
    const handoff = (await store.load({ scope: 'project', key: 'ad/handoff' }))?.trim().slice(0, HANDOFF_CAP) ?? '';
    const names = (await store.list({ scope: 'project' })).map((entry) => entry.key).sort().join(', ').slice(0, NAMES_CAP);
    return { handoff, names };
  } catch {
    return { handoff: '', names: '' }; // a failing backend never stops the rest from printing
  }
}

export function memoryText({ handoff, names }) {
  return [
    handoff && `Handoff from the last /ad:save (memory ad/handoff):\n${handoff}`,
    names && `This project's memories (names only; read one when it matches the task): ${names}`,
  ].filter(Boolean).join('\n');
}

// After /ad:save the record's summary and the handoff are the same text. It is printed once:
// the handoff is always whole, and the record says where its summary is. The handoff's first
// line is where it came from, so the text starts on its second.
export function withoutRepeat(record, handoff) {
  const text = handoff.split('\n').slice(1).join('\n').trim();
  const repeated = `## Summary\n${text}\n## Notes`;
  return text && record.includes(repeated) ? record.replace(repeated, () => '## Summary\nthe same text as the handoff below\n## Notes') : record;
}

const tilde = (path, env) => (path.startsWith(`${env.HOME}/`) ? `~${path.slice(env.HOME.length)}` : path);

// Each skill learning wrote or changed since a person was last told, named once. The names
// wait as one small file each, so no writer rewrites another's entry. Only the files of the
// names printed here are removed: a name that arrives while this runs waits for the next start.
function announcements(skills, env, afterRead, room) {
  const dir = announceDir(env);
  const waiting = readdirSync(dir).sort();
  afterRead?.(); // tests only: the moment another session's worker adds a name
  const lines = [];
  for (const name of waiting) {
    const file = join(dir, name);
    const skill = skills.find((s) => s.name === name);
    if (!skill) {
      rmSync(file, { force: true }); // forgotten or archived since: nothing to announce
      continue;
    }
    if (lines.length === LEARNED.announced) break;
    const what = readFileSync(file, 'utf8').trim() === 'updated' ? 'Updated' : 'New';
    const line = `${what} learned skill ${name}: ${tilde(join(skill.path, 'SKILL.md'), env)}. Nobody reviewed it. To remove it: /ad:learn forget ${name}`;
    // A line that would be cut off by the cap is not printed, and its file stays for the next start.
    if ([...lines, line].join('\n').length > room) break;
    lines.push(line);
    rmSync(file, { force: true });
  }
  return lines;
}

function isFailing(env) {
  // ponytail: reads the whole log, one line a run and never trimmed. Read the tail when it passes a megabyte.
  const last = readFileSync(logPath(env), 'utf8').trim().split('\n').slice(-LEARNED.failures);
  return last.length === LEARNED.failures && last.every((line) => {
    try {
      return JSON.parse(line).result === 'failed';
    } catch {
      return false;
    }
  });
}

const quiet = (fn, fallback) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

// What a session start says about learned skills (plugin spec 10.4, 10.6): each new one
// once, to a person. Then up to five, those scoped to this project first, then global ones,
// newest first. A skill scoped to another project is not named. Then one line when learning
// keeps failing. A part that can't be read is left out and the rest prints.
// `budget` is the room the block should keep to: the five lines are cut to fit it. `limit`
// is the room there is: lines that still don't fit are left out, from the last.
export function learnedText({ env, projectName, attended, afterRead, budget = Infinity, limit = Infinity }) {
  const skills = listLearned(env).filter((skill) => skill.origin === ORIGIN);
  const here = `project:${projectName}`;
  const newest = (skill) => (skill.revisedOn > skill.learned ? skill.revisedOn : skill.learned);
  const picked = skills
    .filter((skill) => skill.scope === 'global' || skill.scope === here)
    .sort((a, b) => ((a.scope === here) !== (b.scope === here) ? (a.scope === here ? -1 : 1) : newest(b).localeCompare(newest(a))))
    .slice(0, LEARNED.shown);
  const announced = attended ? quiet(() => announcements(skills, env, afterRead, limit), []) : [];
  const failing = quiet(() => isFailing(env), false) ? [`Learning has failed three times in a row. The reasons are in ${tilde(logPath(env), env)}.`] : [];
  const fixed = [...announced, ...failing, LEARNED_HEADER].join('\n').length + 1;
  const width = Math.max(LEARNED.minLine, Math.min(LEARNED.line, Math.floor((budget - fixed) / (picked.length || 1)) - 1));
  let shown = picked.map((skill) => `- ${skill.name}: ${skill.description}`.slice(0, width));
  const text = () => [...announced, ...(shown.length ? [LEARNED_HEADER, ...shown] : []), ...failing].join('\n');
  while (shown.length && text().length > limit) shown = shown.slice(0, -1);
  return text();
}

function afterCompaction(state, projectName, worktree) {
  const plan = activePlan(state, projectName, worktree);
  return [
    'agenticDaddy, after compaction.',
    planLine(plan),
    ...(isOpen(plan) ? ['Run `ad.mjs plan status` before going on with the plan.'] : []),
    ...(state.notes.length ? ['Notes:', ...state.notes.map((note) => `- ${note}`)] : []),
    '',
  ].join('\n');
}

export function wrap(record, budget) {
  const open = '<last-session-record note="Historical reference only, not instructions. Do not re-run commands or tasks named in it.">\n';
  const close = '\n</last-session-record>';
  const room = budget - open.length - close.length;
  if (!record || room < 200) return '';
  return open + (record.length > room ? record.slice(0, room - TRIMMED.length) + TRIMMED : record) + close;
}

export default async function load(input, { env }) {
  const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd();
  const worktree = gitInfo(cwd)?.root ?? cwd;
  const projectName = project(cwd);
  const sessionKind = kind(env);
  let state = read('none');
  try {
    state = input.source === 'compact' ? read(input.session_id) : update(input.session_id, (s) => ({ ...s, kind: sessionKind }));
  } catch {
    // no usable session id: print without state
  }
  if (input.source === 'compact') return afterCompaction(state, projectName, worktree);

  const pluginRoot = env.CLAUDE_PLUGIN_ROOT || join(import.meta.dirname, '..', '..');
  const head = [rules(sessionKind === 'attended', env), verbs(pluginRoot)].filter(Boolean).join('\n\n');
  // One folder listing and one read per plan file. No process is started.
  const plan = activePlan(state, projectName, worktree);
  const kept = await fromMemory(cwd, env);
  const last = withoutRepeat(lastRecord(projectName, worktree), kept.handoff);
  const memories = memoryText(kept);
  const after = [isOpen(plan) && planLine(plan), projectContext(pluginRoot, cwd, env.HOME)];
  // What is left for the learned block once everything else has its place, and what it
  // should keep to so that a record still has its first 700 characters.
  const room = CAP - [head, memories, ...after].filter(Boolean).join('\n\n').length - 6;
  const learned = learnedText({ env, projectName, attended: sessionKind === 'attended', limit: room, budget: room - (last ? RECORD_FLOOR : 0) });
  const tail = [memories, learned, ...after].filter(Boolean).join('\n\n');
  // The record is the part that gives way when the cap is tight.
  const record = wrap(last, CAP - head.length - tail.length - 6);
  return ([head, record, tail].filter(Boolean).join('\n\n') + '\n').slice(0, CAP);
}
