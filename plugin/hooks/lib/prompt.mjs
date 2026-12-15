// Who wrote the text of a prompt. Claude Code's `source` can't say: a prompt typed in the Orca
// app and one from `claude -p` are both `sdk`. So this goes by the text.
// ponytail: the first words Orca gives the sessions and turns it starts by itself. Its
// environment does not say so, and such a session looks like one a person types in. Use the
// environment when it does.
import { typedText } from './transcript.mjs';

const AUTOMATION = /\bunattended Orca automation\b|^(?:Below is a conversation log|Look around: find what is waiting on your owner)\b/;
// At the start of any line: Orca puts its own notes in front of a message.
const FROM_AN_AGENT = /^─{2,} ?From:|^You are working inside Orca, a multi-agent IDE\b/m;
// One note Orca puts in front of a prompt: "[Orca: …]", often with a block between <<< and >>>.
const NOTE = /^\[(?:Orca(?: rules update)?:|Your (?:SOUL|MEMORY)\.md|Your memory\/)(?:<<<\n[\s\S]*?\n>>>|[\s\S])*?\](?=\s*(?:\n|$))\s*(?:<<<\n[\s\S]*?\n>>>\s*)?/;

export function withoutNotes(prompt) {
  let text = prompt.trim();
  for (let next = text.replace(NOTE, ''); next !== text; next = text.replace(NOTE, '')) text = next;
  return text;
}

export const isAutomation = (prompt) => AUTOMATION.test(withoutNotes(prompt));
export const isFromAgent = (prompt) => FROM_AN_AGENT.test(prompt);

// The words a person typed, with no note in front. Empty when a program wrote the prompt.
export function typedByPerson(prompt) {
  if (typeof prompt !== 'string' || isFromAgent(prompt) || isAutomation(prompt)) return '';
  return withoutNotes(typedText(prompt) ?? '');
}
