// verb (UserPromptExpansion): log each typed /ad: command, and stamp plan approval when
// the person types /ad:implement (plugin spec 11). The event fires only for a typed
// command, never when the model starts a skill (spike S2), so the model can't approve
// its own plan.
import { readFileSync } from 'node:fs';
import { update, gitInfo, project, writeAtomic } from '../lib/state.mjs';
import { plansFor } from '../lib/plans.mjs';

const PREFIX = 'ad:';
const ARGS_LENGTH = 200;

// Changes the status and approved lines of the front matter, and nothing else.
function stamp(file, at) {
  const lines = readFileSync(file, 'utf8').split('\n');
  const end = lines.indexOf('---', 1);
  const next = lines.map((line, i) => {
    if (i === 0 || i >= end) return line;
    if (line.startsWith('status:')) return 'status: approved';
    if (line.startsWith('approved:')) return `approved: ${at}, by: typed`;
    return line;
  });
  writeAtomic(file, next.join('\n'));
}

export default function verb(input) {
  const name = input.command_name;
  if (typeof name !== 'string' || !name.startsWith(PREFIX)) return null;
  const at = new Date().toISOString();
  const entry = { verb: name.slice(PREFIX.length), args: String(input.command_args ?? '').slice(0, ARGS_LENGTH), at };

  let approved = null;
  if (entry.verb === 'implement') {
    const worktree = gitInfo(input.cwd)?.root ?? input.cwd;
    const draft = plansFor(project(input.cwd), worktree).find((plan) => plan.status === 'draft');
    if (draft) {
      stamp(draft.file, at);
      approved = draft.file;
    }
  }
  update(input.session_id, (s) => ({ ...s, verbs: [...s.verbs, entry], activePlan: approved ?? s.activePlan }));
  return null;
}
