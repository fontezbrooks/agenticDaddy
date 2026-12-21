// Just enough shell parsing for guard and edits: split a command line into segments,
// and a segment into words. Lenient by design; it never throws.

export type Separator = "" | ";" | "\n" | "|" | "||" | "&" | "&&";

// One segment of a command line and the separator that follows it. The field is not named
// `then`: an object with `then` is taken for a promise when it is awaited.
export interface Part {
  readonly text: string;
  readonly separator: Separator;
}

// An & that belongs to a redirect (2>&1, >&2, &>file), not a background or && operator.
const isRedirect = (command: string, i: number): boolean =>
  command[i - 1] === ">" || command[i - 1] === "<" || command[i + 1] === ">";

const separatorOf = (ch: string, isDoubled: boolean): Separator => {
  if (ch === "|") {
    return isDoubled ? "||" : "|";
  }
  if (ch === "&") {
    return isDoubled ? "&&" : "&";
  }
  return ch === ";" ? ";" : "\n";
};

// Split on ; && || | & and newlines, outside quotes: [{ text, separator }], where `separator`
// is the one that follows the segment ('' for the last). Lenient: an unclosed quote runs to the end.
export const parts = (command: string): Part[] => {
  const out: Part[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command.charAt(i);
    if (quote) {
      if (ch === quote) {
        quote = null;
      }
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (
      ch === ";" ||
      ch === "\n" ||
      ch === "|" ||
      (ch === "&" && !isRedirect(command, i))
    ) {
      const isDoubled = (ch === "|" || ch === "&") && command[i + 1] === ch;
      out.push({ separator: separatorOf(ch, isDoubled), text: current.trim() });
      current = "";
      if (isDoubled) {
        i += 1;
      }
    } else {
      current += ch;
    }
  }
  out.push({ separator: "", text: current.trim() });
  return out.filter((part) => part.text !== "");
};

export const segments = (command: string): string[] =>
  parts(command).map((part) => part.text);

const SPACE = /\s/u;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/u;

// A leading VAR=value assignment, or a sudo or command wrapper.
const isWrapper = (word: string): boolean =>
  ASSIGNMENT.test(word) || word === "sudo" || word === "command";

// Shell-like words with the quotes removed. Variables are left as written.
export const words = (segment: string): string[] => {
  const out: string[] = [];
  let current = "";
  let quote: string | null = null;
  let isOpen = false;
  for (const ch of segment) {
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      isOpen = true;
    } else if (SPACE.test(ch)) {
      if (current !== "" || isOpen) {
        out.push(current);
      }
      current = "";
      isOpen = false;
    } else {
      current += ch;
    }
  }
  if (current !== "" || isOpen) {
    out.push(current);
  }
  // Drop leading VAR=value assignments and sudo/command wrappers.
  const first = out.findIndex((word) => !isWrapper(word));
  return first === -1 ? [] : out.slice(first);
};

const HEREDOC =
  /<<-?[ \t]*(?<quote>['"]?)(?<tag>\w+)\k<quote>(?<rest>[^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\k<tag>(?=\n|$)/gu;

// The command without the text of its heredocs, for a rule that asks what was run. Guard reads the
// whole command: a heredoc can be what a shell runs.
export const withoutHeredocs = (command: string): string =>
  command.replaceAll(HEREDOC, "$<rest>");
