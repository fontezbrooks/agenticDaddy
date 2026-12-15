// verb (UserPromptExpansion): log each typed /ad: command, stamp plan approval when the
// person types /ad:implement (plugin spec 11), and set the grant when they type /ad:task, or
// /ad:learn save or drop. The event fires only for a typed command, never when the model
// starts a skill (phase 1 spike S2), so the model can't approve its own plan or its own draft.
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

// A typed /ad:learn save <draft> [--project], or drop <draft>, is the person's yes for that
// draft and that choice (learning review, point 3). Any other words are no decision.
const DECISION = /^(?:(save)\s+([a-z0-9-]+)(\s+--project)?|(drop)\s+([a-z0-9-]+))$/;
function decision(args, at) {
  const [, save, saved, project, drop, dropped] = args.trim().match(DECISION) ?? [];
  const name = saved ?? dropped;
  if (!name) return null;
  return { action: save ?? drop, id: name.startsWith('learned-') ? name : `learned-${name}`, project: Boolean(project), at };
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
  // The grant for a learned draft lives and ends the same way; ad.mjs learn save uses it up.
  const taskGrant = entry.verb === 'task' ? at : null;
  const learnGrant = entry.verb === 'learn' ? decision(args, at) : null;
  update(input.session_id, (s) => ({ ...s, verbs: [...s.verbs, entry], activePlan: approved ?? s.activePlan, taskGrant, learnGrant }));
  return null;
}
