// Just enough shell parsing for guard and edits: split a command line into segments,
// and a segment into words. Lenient by design; it never throws.

// An & that belongs to a redirect (2>&1, >&2, &>file), not a background or && operator.
const isRedirect = (command, i) => command[i - 1] === '>' || command[i - 1] === '<' || command[i + 1] === '>';

// Split on ; && || | & and newlines, outside quotes: [{ text, then }], where `then` is the
// separator that follows the segment ('' for the last). Lenient: an unclosed quote runs to the end.
export function parts(command) {
  const out = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = null;
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ';' || ch === '\n' || ch === '|' || (ch === '&' && !isRedirect(command, i))) {
      const doubled = (ch === '|' || ch === '&') && command[i + 1] === ch;
      out.push({ text: current.trim(), then: doubled ? ch + ch : ch });
      current = '';
      if (doubled) i++;
    } else {
      current += ch;
    }
  }
  out.push({ text: current.trim(), then: '' });
  return out.filter((part) => part.text !== '');
}

export function segments(command) {
  return parts(command).map((part) => part.text);
}

// Shell-like words with the quotes removed. Variables are left as written.
export function words(segment) {
  const out = [];
  let current = '';
  let quote = null;
  let open = false;
  for (const ch of segment) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      open = true;
    } else if (/\s/.test(ch)) {
      if (current !== '' || open) out.push(current);
      current = '';
      open = false;
    } else {
      current += ch;
    }
  }
  if (current !== '' || open) out.push(current);
  // Drop leading VAR=value assignments and sudo/command wrappers.
  while (out.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(out[0]) || out[0] === 'sudo' || out[0] === 'command')) out.shift();
  return out;
}

// The command without the text of its heredocs, for a rule that asks what was run. Guard reads the
// whole command: a heredoc can be what a shell runs.
export const withoutHeredocs = (command) => command.replace(/<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2(?=\n|$)/g, '$3');
