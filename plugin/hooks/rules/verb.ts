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
import { readFileSync } from "node:fs";

import { mask } from "../lib/mask.ts";
import { plansFor, isStale, setFront } from "../lib/plans.ts";
import type { PlanSummary } from "../lib/plans.ts";
import { typedByPerson, writerOf } from "../lib/prompt.ts";
import { at, textAt, textOf } from "../lib/read.ts";
import {
  read,
  update,
  gitInfo,
  project,
  kind,
  writeAtomic,
} from "../lib/state.ts";
import type {
  HookEvent,
  HookInput,
  RuleOutput,
  RuleRun,
} from "../lib/types.ts";

const PREFIX = "ad:";
const ARGS_LENGTH = 200;
const BRAINSTORM = "brainstorm";
const TASK = "task";
const SLASH_COMMAND = /^\/(?<name>[\w:.-]+)(?:\s|$)/u;
const HELD =
  "agenticDaddy: the /ad:brainstorm goes on. An answer, a fact or a wish is input for the thinking and no order to build, however small the change is. Take it in, change no file with any tool or shell command, and end with the Landed, Open and Next block. Only when this message itself says to make the change now, or turns to other work, is the brainstorm over: then do what it says.";

// The draft a bare /ad:implement approves: the newest for this worktree, unless it is stale, or
// large with nobody here.
const waitingDraft = (
  cwd: unknown,
  isAttended: boolean
): PlanSummary | null => {
  // An event with no cwd approves nothing: the plans are found by the project's name.
  const folder = textOf(cwd, "cwd");
  const worktree = gitInfo(folder)?.root ?? folder;
  const draft = plansFor(project(folder), worktree).find(
    (plan) => plan.status === "draft"
  );
  return draft && !isStale(draft) && (isAttended || draft.size !== "large")
    ? draft
    : null;
};

const typedCommand = (prompt: unknown): string | undefined =>
  typedByPerson(prompt).match(SLASH_COMMAND)?.groups?.name;

// The prompt_id as the state keeps it: text, or null.
const turnOf = (input: HookInput): string | null => {
  const id = at(input, "prompt_id");
  return typeof id === "string" ? id : null;
};

// An interrupted turn sends no Stop, so save can't end its grant. This does, at the first event of
// another turn. Claude Code gives each turn a prompt_id. What arrives while the turn runs carries the
// same one: a message, a background task's report, a sub-agent's command, a compaction. Measured on
// 2.1.347, in the terminal and through stream-json.
// PreToolUse is needed too: a message sent before Escape starts the next turn with no prompt event.
// Without the two ids a running turn and an interrupted one look the same. Then a typed message ends
// the grant: asking once too often is better than approving once too often.
const endOldGrant = (input: HookInput, event: HookEvent): void => {
  const session = at(input, "session_id");
  const { taskGrant, taskTurn } = read(session);
  if (!taskGrant) {
    return;
  }
  const id = at(input, "prompt_id");
  const isOld =
    id && taskTurn
      ? id !== taskTurn
      : event === "UserPromptSubmit" &&
        writerOf(input) === "person" &&
        typedCommand(at(input, "prompt")) !== PREFIX + TASK;
  if (isOld) {
    update(session, (s) => ({ ...s, taskGrant: null }));
  }
};

const onPrompt = (input: HookInput, event: HookEvent): RuleOutput => {
  const session = at(input, "session_id");
  if (!read(session).isBrainstorming || writerOf(input) !== "person") {
    return null;
  }
  const command = typedCommand(at(input, "prompt"));
  if (command === undefined) {
    return {
      hookSpecificOutput: { hookEventName: event, additionalContext: HELD },
    };
  }
  if (command !== PREFIX + BRAINSTORM) {
    update(session, (s) => ({ ...s, isBrainstorming: false }));
  }
  return null;
};

const verb: RuleRun = (input, { event, env }) => {
  if (event !== "UserPromptExpansion") {
    endOldGrant(input, event);
  }
  if (event === "PreToolUse") {
    return null;
  }
  if (event === "UserPromptSubmit") {
    return onPrompt(input, event);
  }
  const name = textAt(input, "command_name");
  if (name === undefined || !name.startsWith(PREFIX)) {
    return null;
  }
  const session = at(input, "session_id");
  const typedAt = new Date().toISOString();
  const args = String(at(input, "command_args") ?? "");
  // Masked whole, then cut: the record's masker can't know a secret whose telling part was cut off.
  const entry = {
    verb: name.slice(PREFIX.length),
    args: mask(args).slice(0, ARGS_LENGTH),
    at: typedAt,
  };

  let approved: string | null = null;
  // What the environment says, not sessionKind(): this can run before the who rule sees the prompt,
  // and a command typed in an automation's chat is the first sign of a person there.
  const isAttended = (read(session).kind ?? kind(env)) === "attended";
  const draft =
    entry.verb === "implement" && args.trim() === ""
      ? waitingDraft(at(input, "cwd"), isAttended)
      : null;
  if (draft) {
    // Changes the status and approved lines of the front matter, and nothing else.
    writeAtomic(
      draft.file,
      setFront(readFileSync(draft.file, "utf-8"), {
        status: "approved",
        approved: `${typedAt}, by: typed`,
      })
    );
    approved = draft.file;
  }
  // A typed /ad:task is the approval for one standard plan (plugin spec 6.9): plan new uses
  // the grant up, any other typed verb removes it, and so do the end of the turn (save) and the
  // first event of another turn (endOldGrant).
  const taskGrant = entry.verb === TASK ? typedAt : null;
  update(session, (s) => ({
    ...s,
    verbs: [...s.verbs, entry],
    activePlan: approved ?? s.activePlan,
    taskGrant,
    taskTurn: turnOf(input),
    isBrainstorming: entry.verb === BRAINSTORM,
  }));
  return null;
};

export default verb;
