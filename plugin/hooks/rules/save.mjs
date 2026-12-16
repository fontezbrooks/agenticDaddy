// save (Stop async, SessionEnd): write the session record that load reads next time
// (hooks spec 5.5, plugin spec 9). One file per session, rewritten each turn. No model
// call, no output. The learning worker runs it once more after it writes a skill at a
// session's end, so the record names what was learned.
import { existsSync, readdirSync, readFileSync, unlinkSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { read, update, root, gitInfo, project, sessionKind, writeAtomic } from '../lib/state.mjs';
import { readTranscript } from '../lib/transcript.mjs';
import { readPlan } from '../lib/plans.mjs';
import { buildRecord } from '../lib/record.mjs';
import { readLearn } from '../lib/learned.mjs';

const RETENTION_DAYS = 30;
const DAY_MS = 86400000;

// Removes headless records older than 30 days. Attended and bot records are kept, or
// search would have nothing to find. Runs at most once a day per project folder.
function prune(dir, names) {
  const marker = join(dir, '.pruned');
  if (Date.now() - (statSync(marker, { throwIfNoEntry: false })?.mtimeMs ?? 0) < DAY_MS) return;
  const cutoff = new Date(Date.now() - RETENTION_DAYS * DAY_MS).toISOString().slice(0, 10);
  for (const name of names) {
    if (name.slice(0, 10) >= cutoff) continue; // the name starts with the session's date
    const file = join(dir, name);
    if (/^kind: headless$/m.test(readFileSync(file, 'utf8').slice(0, 400))) unlinkSync(file);
  }
  writeFileSync(marker, '');
}

// The end of the turn ends the grant a typed /ad:task set. The state is written only when
// there is a grant to remove. This registration is async, so a slow run can still be going
// when the person types the next /ad:task: a grant newer than this run is left alone.
function endGrant(session, started) {
  const isOld = (state) => state.taskGrant && !(Date.parse(state.taskGrant) > started);
  if (isOld(read(session))) update(session, (s) => (isOld(s) ? { ...s, taskGrant: null } : s));
}

export default function save(input, { env, event }) {
  const started = Date.now();
  const session = input.session_id;
  const state = read(session); // throws on a bad session id, before anything is written
  const cwd = input.cwd;
  const git = gitInfo(cwd);
  const transcript = readTranscript(input.transcript_path);
  const plan = state.activePlan ? readPlan(state.activePlan) : null;
  const now = new Date().toISOString();
  const start = transcript.start ?? now;

  const dir = join(root(), 'sessions', project(cwd));
  const names = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.md')) : [];
  const name = names.find((n) => n.endsWith(`-${session}.md`)) ?? `${start.slice(0, 10)}-${session}.md`;

  writeAtomic(join(dir, name), buildRecord({
    session,
    kind: sessionKind(state, env),
    project: project(cwd),
    worktree: git?.root ?? cwd,
    branch: git?.branch ?? '',
    start,
    end: now,
    plan: plan?.file ?? 'none',
    progress: plan ? `${plan.done}/${plan.total}` : '',
    prompts: transcript.prompts,
    verbs: state.verbs,
    changed: state.changed,
    checks: state.checks,
    rulings: state.rulings,
    notes: state.notes,
    summary: state.summary,
    skills: transcript.skills,
    learned: readLearn(session, env).written, // what learning wrote in this session, from its own file
    lastMessage: input.last_assistant_message ?? transcript.lastAssistant,
  }));
  prune(dir, names);
  if (event === 'Stop') endGrant(session, started);
  return null;
}
