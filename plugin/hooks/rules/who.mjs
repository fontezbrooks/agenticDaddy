// who (UserPromptSubmit): who wrote this prompt, a person or an Orca automation? Orca gives a chat
// and an automation the same environment, so a session's start can't tell them apart, and load
// prints the rules for a person in both. This rule puts it right with the first prompt, and again
// when it changes: a person can write into a chat an automation started, and Orca can start a
// turn by itself in a person's chat. Everything else asks sessionKind() (lib/state.mjs).
// A worker and a headless run have no person, whatever a prompt says.
import { read, update, kind } from '../lib/state.mjs';
import { writerOf } from '../lib/prompt.mjs';

const NOBODY = 'agenticDaddy: an automation started this turn, and nobody is here to answer. This replaces the working rule about asking: when unsure, record the question and move on. Skills run the way they do unattended.';
const PERSON = 'agenticDaddy: a person is writing now. Nobody was here before, and that is over: Ask instead of guessing when the answer changes what gets built.';

export default function who(input, { event, env }) {
  const session = input.session_id;
  const state = read(session); // throws on a bad session id, and the dispatcher prints nothing
  const writer = writerOf(input);
  if (writer === null || (state.kind ?? kind(env)) !== 'attended') return null;
  const isAutomation = writer === 'automation';
  if (isAutomation === state.isAutomation) return null;
  update(session, (s) => ({ ...s, isAutomation }));
  return { hookSpecificOutput: { hookEventName: event, additionalContext: isAutomation ? NOBODY : PERSON } };
}
