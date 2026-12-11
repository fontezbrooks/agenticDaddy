// Just enough shell parsing for guard and edits: split a command line into segments,
// and a segment into words. Lenient by design; it never throws.

// Split on ; && || | and newlines, outside quotes. Lenient: an unclosed quote runs to the end.
export function segments(command) {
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
    } else if (ch === ';' || ch === '\n' || ch === '|' || (ch === '&' && command[i + 1] === '&')) {
      out.push(current);
      current = '';
      if ((ch === '|' || ch === '&') && command[i + 1] === ch) i++;
    } else {
      current += ch;
    }
  }
  out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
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
