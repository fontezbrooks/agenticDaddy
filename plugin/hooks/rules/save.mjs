// save (Stop async, SessionEnd): write the session record that load reads next time
// (hooks spec 5.5, plugin spec 9). One file per session, rewritten each turn. No model
// call, no output.
import { existsSync, readdirSync, readFileSync, unlinkSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { read, root, gitInfo, project, kind, writeAtomic } from '../lib/state.mjs';
import { readTranscript } from '../lib/transcript.mjs';
import { readPlan } from '../lib/plans.mjs';
import { buildRecord } from '../lib/record.mjs';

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

export default function save(input, { env }) {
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
    kind: state.kind ?? kind(env),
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
    lastMessage: input.last_assistant_message ?? transcript.lastAssistant,
  }));
  prune(dir, names);
  return null;
}
