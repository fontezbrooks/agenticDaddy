// Who wrote the text of a prompt. Claude Code's `source` can't say: a prompt typed in the Orca
// app and one from `claude -p` are both `sdk`. So this goes by the text.
// ponytail: the first words Orca gives the sessions and turns it starts by itself. Its
// environment does not say so, and such a session looks like one a person types in. Use the
// environment when it does.
import { typedText } from './transcript.mjs';

const AUTOMATION = /\bunattended Orca automation\b|^(?:Below is a conversation log|Look around: find what is waiting on your owner)\b/;
// At the start of any line: Orca puts its own notes in front of a message.
const FROM_AN_AGENT = /^─{2,} ?From:|^You are working inside Orca, a multi-agent IDE\b/m;
const NOTE_START = /^\[(?:Orca(?: rules update)?:|Your (?:SOUL|MEMORY)\.md|Your memory\/)/;
const [OPEN, CLOSE] = ['<<<\n', '\n>>>'];

// Where the block that opens at `from` ends, or -1.
const blockEnd = (text, from) => {
  const at = text.indexOf(CLOSE, from + OPEN.length - 1);
  return at < 0 ? -1 : at + CLOSE.length;
};

// Where the note at the start of the text ends: "[Orca: …]", with the ] at the end of a line,
// and often a block between <<< and >>> in it or after it. 0 when there is none.
// One pass, no pattern over the whole text: a person waits for this, and a paste can be long.
function noteEnd(text) {
  if (!NOTE_START.test(text)) return 0;
  const next = /<<<\n|\][ \t]*(?=\n|$)/g;
  for (let found = next.exec(text); found; found = next.exec(text)) {
    if (found[0] !== OPEN) {
      const after = next.lastIndex + text.slice(next.lastIndex).search(/\S|$/);
      return text.startsWith(OPEN, after) ? Math.max(after, blockEnd(text, after)) : after;
    }
    next.lastIndex = blockEnd(text, found.index);
    if (next.lastIndex <= found.index) return 0;
  }
  return 0;
}

export function withoutNotes(prompt) {
  let text = prompt.trim();
  for (let end = noteEnd(text); end > 0; end = noteEnd(text)) text = text.slice(end).trimStart();
  return text;
}

export const isAutomation = (prompt) => AUTOMATION.test(withoutNotes(prompt));
export const isFromAgent = (prompt) => FROM_AN_AGENT.test(prompt);

// The words a person typed, with no note in front. Empty when a program wrote the prompt.
export function typedByPerson(prompt) {
  if (typeof prompt !== 'string' || isFromAgent(prompt) || isAutomation(prompt)) return '';
  return withoutNotes(typedText(prompt) ?? '');
}
