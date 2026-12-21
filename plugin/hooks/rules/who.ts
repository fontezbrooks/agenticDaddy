import { writerOf } from "../lib/prompt.ts";
import { at } from "../lib/read.ts";
// who (UserPromptSubmit): who wrote this prompt, a person or an Orca automation? Orca gives a chat
// and an automation the same environment, so a session's start can't tell them apart, and load
// prints the rules for a person in both. This rule puts it right with the first prompt, and again
// when it changes: a person can write into a chat an automation started, and Orca can start a
// turn by itself in a person's chat. Everything else asks sessionKind() (lib/state.ts).
// An event counts only when it starts the turn. One that arrives during a turn changes nothing: a
// person who started it, or wrote in it, is still waiting for the result.
// A worker and a headless run have no person, whatever a prompt says.
import { read, update, kind } from "../lib/state.ts";
import type { SessionState } from "../lib/state.ts";
import { holdsTurn } from "../lib/transcript.ts";
import type { HookInput, RuleRun } from "../lib/types.ts";

// an older Claude Code sends no prompt_id
const NO_ID = "unknown";
const NOBODY =
  "agenticDaddy: an automation started this turn, and nobody is here to answer. This replaces the working rule about asking: when unsure, record the question and move on. Skills run the way they do unattended.";
const PERSON =
  "agenticDaddy: a person is writing now. Nobody was here before, and that is over: Ask instead of guessing when the answer changes what gets built.";

// Did this turn run before this prompt came? Claude Code gives each turn a prompt_id, and what
// arrives during the turn carries the same one. In the terminal a message that waited starts a turn
// with no prompt event, so an event can be the first prompt with that id: then the transcript has the
// turn already. It has nothing of a turn that this prompt starts. Measured on 2.1.347, in the
// terminal and through stream-json.
// With no prompt_id every prompt after the first looks like one that came during a turn. So an event
// never sends a person away there: a plan that waits for nobody is better than one nobody approved.
const isDuringTurn = (input: HookInput, state: SessionState): boolean => {
  const id = at(input, "prompt_id");
  const turn = id === undefined ? NO_ID : id;
  return (
    turn === state.turn ||
    (turn !== NO_ID && holdsTurn(at(input, "transcript_path"), String(turn)))
  );
};

const who: RuleRun = (input, { event, env }) => {
  const session = at(input, "session_id");
  // throws on a bad session id, and the dispatcher prints nothing
  const state = read(session);
  if ((state.kind ?? kind(env)) !== "attended") {
    return null;
  }
  const writer = writerOf(input);
  const turn = at(input, "prompt_id") ?? NO_ID;
  const isUnchanged =
    writer === null || (writer === "automation" && isDuringTurn(input, state));
  const isAutomation = isUnchanged
    ? state.isAutomation
    : writer === "automation";
  if (isAutomation === state.isAutomation && turn === state.turn) {
    return null;
  }
  // A prompt_id that is no text is read back as null, so it is written so.
  update(session, (s) => ({
    ...s,
    isAutomation,
    turn: typeof turn === "string" ? turn : null,
  }));
  if (isAutomation === state.isAutomation) {
    return null;
  }
  return {
    hookSpecificOutput: {
      hookEventName: event,
      additionalContext: isAutomation ? NOBODY : PERSON,
    },
  };
};

export default who;
