// verb (UserPromptExpansion): log each typed /ad: command, stamp plan approval when the
// person types /ad:implement (plugin spec 11), and set the grant when they type /ad:task. The event fires only for a typed
// command, never when the model starts a skill (phase 1 spike S2), so the model can't
// approve its own plan.
// Only the bare command approves. With words after it, /ad:implement names a new job, and
// the waiting plan is left alone. A draft that has waited more than 7 days is not approved.
import { readFileSync } from 'node:fs';
import { update, gitInfo, project, writeAtomic } from '../lib/state.mjs';
import { plansFor, isStale, setFront } from '../lib/plans.mjs';
import { mask } from '../lib/mask.mjs';

const PREFIX = 'ad:';
const ARGS_LENGTH = 200;

// The draft a bare /ad:implement approves: the newest for this worktree, unless it is stale.
function waitingDraft(cwd) {
  const worktree = gitInfo(cwd)?.root ?? cwd;
  const draft = plansFor(project(cwd), worktree).find((plan) => plan.status === 'draft');
  return draft && !isStale(draft) ? draft : null;
}

export default function verb(input) {
  const name = input.command_name;
  if (typeof name !== 'string' || !name.startsWith(PREFIX)) return null;
  const at = new Date().toISOString();
  const args = String(input.command_args ?? '');
  // Masked whole, then cut: the record's masker can't know a secret whose telling part was cut off.
  const entry = { verb: name.slice(PREFIX.length), args: mask(args).slice(0, ARGS_LENGTH), at };

  let approved = null;
  const draft = entry.verb === 'implement' && args.trim() === '' ? waitingDraft(input.cwd) : null;
  if (draft) {
    // Changes the status and approved lines of the front matter, and nothing else.
    writeAtomic(draft.file, setFront(readFileSync(draft.file, 'utf8'), { status: 'approved', approved: `${at}, by: typed` }));
    approved = draft.file;
  }
  // A typed /ad:task is the approval for one standard plan (plugin spec 6.9): plan new uses
  // the grant up, any other typed verb removes it, and so does the end of the turn (save).
  const taskGrant = entry.verb === 'task' ? at : null;
  update(input.session_id, (s) => ({ ...s, verbs: [...s.verbs, entry], activePlan: approved ?? s.activePlan, taskGrant }));
  return null;
}
