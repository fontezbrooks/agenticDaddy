// enhance (UserPromptSubmit, SessionStart): put the prompt enhancer's instructions beside what a
// person types. The session itself then asks what is missing, writes the enhanced prompt and goes
// on with the work. A hook can't replace a prompt (hooks reference), and a second model would not
// know the conversation and would be paid for on every prompt.
// The whole text goes in once a session. Claude Code keeps it in the conversation until a
// compaction, so at SessionStart this rule only notes that one happened. After that, one line.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { read, update, kind, observe } from '../lib/state.mjs';
import { isObserve } from '../lib/flags.mjs';
import { typedByPerson } from '../lib/prompt.mjs';

const ENHANCER = join(import.meta.dirname, '..', '..', 'enhancer', 'claude.md');
const REMINDER = 'The agenticDaddy prompt enhancer is still on: a vague or incomplete request is enhanced first, as described earlier in this session. Everything else gets the normal reply.';
// Turns Claude Code starts by itself. Any other value, or none, says nothing about who typed.
const NOT_TYPED = new Set(['system', 'loop_wakeup', 'schedule_wakeup', 'poll_event']);
const SLASH_COMMAND = /^\/[\w:.-]+(?:\s|$)/;
// A prompt of a few of these words, or a number or a letter, only answers. Claude would leave it
// as it is, so nothing is added.
const ANSWER_WORDS = new Set(('y yes yep yeah n no nope ok okay sure fine good great perfect please thanks thank you go on ahead continue proceed resume next '
  + 'do it that this and correct right agreed approved lgtm stop wait option').split(' '));
const MOST_ANSWER_WORDS = 5;

function isAnswer(text) {
  const words = text.toLowerCase().split(/[\s.,!]+/).filter(Boolean);
  return words.length <= MOST_ANSWER_WORDS && words.every((word) => ANSWER_WORDS.has(word) || /^(?:\d+|[a-e])$/.test(word));
}

// The file without the comment that holds the credit.
const instructions = () => readFileSync(ENHANCER, 'utf8').replace(/^<!--[\s\S]*?-->/, '').trim();

export default function enhance(input, { event, env }) {
  const session = input.session_id;
  const state = read(session); // throws on a bad session id, and the dispatcher prints nothing
  if (event === 'SessionStart') {
    if (input.source === 'compact' && state.isEnhancerSent) update(session, (s) => ({ ...s, isEnhancerSent: false }));
    return null;
  }
  if ((state.kind ?? kind(env)) !== 'attended' || NOT_TYPED.has(input.source)) return null;
  const text = typedByPerson(input.prompt);
  if (text === '' || SLASH_COMMAND.test(text) || isAnswer(text)) return null;
  if (isObserve(env)) {
    observe({ session, rule: 'enhance', would: 'add the enhancer' });
    return null;
  }
  const additionalContext = state.isEnhancerSent ? REMINDER : instructions();
  if (!state.isEnhancerSent) update(session, (s) => ({ ...s, isEnhancerSent: true }));
  return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } };
}
