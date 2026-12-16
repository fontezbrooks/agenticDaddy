// verb (UserPromptExpansion, UserPromptSubmit, PreToolUse): log each typed /ad: command, stamp plan
// approval when the person types /ad:implement (plugin spec 11), and set the grant when they type
// /ad:task. The grant lives as long as that turn.
// UserPromptExpansion fires only for a typed command, never when the model starts a skill
// (phase 1 spike S2), so the model can't approve its own plan.
// Only the bare command approves. With words after it, /ad:implement names a new job, and
// the waiting plan is left alone. A draft that has waited more than 7 days is not approved, and a
// large one only in a session a person is in: an agent or a cron job can send the command too.
// UserPromptSubmit: a typed /ad:brainstorm goes on after the first answer, but Claude Code gives the
// edit tools back with it. So each answer gets one line, until another command or the first edit.
// It is a line and not a block: whether a message asks for the change is for the model to read,
// and a person who has moved on is never stopped.
import { readFileSync } from 'node:fs';
import { read, update, gitInfo, project, kind, writeAtomic } from '../lib/state.mjs';
import { plansFor, isStale, setFront } from '../lib/plans.mjs';
import { mask } from '../lib/mask.mjs';
import { typedByPerson, writerOf } from '../lib/prompt.mjs';

const PREFIX = 'ad:';
const ARGS_LENGTH = 200;
const BRAINSTORM = 'brainstorm';
const TASK = 'task';
const SLASH_COMMAND = /^\/([\w:.-]+)(?:\s|$)/;
const HELD = 'agenticDaddy: the /ad:brainstorm goes on. An answer, a fact or a wish is input for the thinking and no order to build, however small the change is. Take it in, change no file with any tool or shell command, and end with the Landed, Open and Next block. Only when this message itself says to make the change now, or turns to other work, is the brainstorm over: then do what it says.';

// The draft a bare /ad:implement approves: the newest for this worktree, unless it is stale, or
// large with nobody here.
function waitingDraft(cwd, isAttended) {
  const worktree = gitInfo(cwd)?.root ?? cwd;
  const draft = plansFor(project(cwd), worktree).find((plan) => plan.status === 'draft');
  return draft && !isStale(draft) && (isAttended || draft.size !== 'large') ? draft : null;
}

const typedCommand = (prompt) => typedByPerson(prompt).match(SLASH_COMMAND)?.[1];

// An interrupted turn sends no Stop, so save can't end its grant. This does, at the first event of
// another turn. Claude Code gives each turn a prompt_id. What arrives while the turn runs carries the
// same one: a message, a background task's report, a sub-agent's command, a compaction. Measured on
// 2.1.347, in the terminal and through stream-json.
// PreToolUse is needed too: a message sent before Escape starts the next turn with no prompt event.
// Without the two ids a running turn and an interrupted one look the same. Then a typed message ends
// the grant: asking once too often is better than approving once too often.
function endOldGrant(input, event) {
  const { taskGrant, taskTurn } = read(input.session_id);
  if (!taskGrant) return;
  const isOld = input.prompt_id && taskTurn
    ? input.prompt_id !== taskTurn
    : event === 'UserPromptSubmit' && writerOf(input) === 'person' && typedCommand(input.prompt) !== PREFIX + TASK;
  if (isOld) update(input.session_id, (s) => ({ ...s, taskGrant: null }));
}

function onPrompt(input, event) {
  if (!read(input.session_id).isBrainstorming || writerOf(input) !== 'person') return null;
  const command = typedCommand(input.prompt);
  if (command === undefined) return { hookSpecificOutput: { hookEventName: event, additionalContext: HELD } };
  if (command !== PREFIX + BRAINSTORM) update(input.session_id, (s) => ({ ...s, isBrainstorming: false }));
  return null;
}

export default function verb(input, { event, env }) {
  if (event !== 'UserPromptExpansion') endOldGrant(input, event);
  if (event === 'PreToolUse') return null;
  if (event === 'UserPromptSubmit') return onPrompt(input, event);
  const name = input.command_name;
  if (typeof name !== 'string' || !name.startsWith(PREFIX)) return null;
  const at = new Date().toISOString();
  const args = String(input.command_args ?? '');
  // Masked whole, then cut: the record's masker can't know a secret whose telling part was cut off.
  const entry = { verb: name.slice(PREFIX.length), args: mask(args).slice(0, ARGS_LENGTH), at };

  let approved = null;
  // What the environment says, not sessionKind(): this can run before the who rule sees the prompt,
  // and a command typed in an automation's chat is the first sign of a person there.
  const isAttended = (read(input.session_id).kind ?? kind(env)) === 'attended';
  const draft = entry.verb === 'implement' && args.trim() === '' ? waitingDraft(input.cwd, isAttended) : null;
  if (draft) {
    // Changes the status and approved lines of the front matter, and nothing else.
    writeAtomic(draft.file, setFront(readFileSync(draft.file, 'utf8'), { status: 'approved', approved: `${at}, by: typed` }));
    approved = draft.file;
  }
  // A typed /ad:task is the approval for one standard plan (plugin spec 6.9): plan new uses
  // the grant up, any other typed verb removes it, and so do the end of the turn (save) and the
  // first event of another turn (endOldGrant).
  const taskGrant = entry.verb === TASK ? at : null;
  update(input.session_id, (s) => ({ ...s, verbs: [...s.verbs, entry], activePlan: approved ?? s.activePlan, taskGrant, taskTurn: input.prompt_id ?? null, isBrainstorming: entry.verb === BRAINSTORM }));
  return null;
}
