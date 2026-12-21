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

// Drop leading VAR=value assignments and sudo/command wrappers.
const withoutPrefixes = (all: readonly string[]): string[] => {
  const first = all.findIndex((word) => !isWrapper(word));
  return first === -1 ? [] : all.slice(first);
};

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
  return withoutPrefixes(out);
};

// A program that starts the command after its own options, and which options take a value.
interface Wrapper {
  // the letters of the short options that take a value
  readonly short: string;
  // the long options that take a value
  readonly long: readonly string[];
  // the words between the options and the command: timeout's duration
  readonly operands: number;
}

// The programs guard reads past. xargs is left out on purpose: the words it adds to its
// command come from standard input, which guard can't read.
const WRAPPERS = new Map<string, Wrapper>([
  [
    "env",
    {
      long: ["--argv0", "--chdir", "--split-string", "--unset"],
      operands: 0,
      short: "CPSau",
    },
  ],
  ["exec", { long: [], operands: 0, short: "a" }],
  ["nice", { long: ["--adjustment"], operands: 0, short: "n" }],
  ["nohup", { long: [], operands: 0, short: "" }],
  ["time", { long: ["--format", "--output"], operands: 0, short: "fo" }],
  ["timeout", { long: ["--kill-after", "--signal"], operands: 1, short: "ks" }],
]);

// env options whose value guard uses: a string of more words, and the folder the command runs in.
const SPLIT = new Set(["-S", "--split-string"]);
const CHDIR = new Set(["-C", "--chdir"]);

interface Option {
  // the long name, or "-" and the letter whose option takes the value
  readonly name: string;
  readonly value: string | null;
  // the index of the word after the option and its value
  readonly next: number;
}

// The option at tokens[i] and its value, as getopt reads it: "-sKILL", "-s KILL", "-vs KILL",
// "--signal=KILL", "--signal KILL", and a long name cut short ("--sig KILL").
const readOption = (
  tokens: readonly string[],
  i: number,
  wrapper: Wrapper
): Option => {
  const word = tokens[i] ?? "";
  const following = tokens[i + 1] ?? "";
  if (word.startsWith("--")) {
    const equals = word.indexOf("=");
    const given = equals === -1 ? word : word.slice(0, equals);
    const name = wrapper.long.find((long) => long.startsWith(given)) ?? given;
    if (equals !== -1) {
      return { name, next: i + 1, value: word.slice(equals + 1) };
    }
    return wrapper.long.includes(name)
      ? { name, next: i + 2, value: following }
      : { name, next: i + 1, value: null };
  }
  let at = 1;
  while (at < word.length && !wrapper.short.includes(word.charAt(at))) {
    at += 1;
  }
  if (at >= word.length) {
    return { name: word, next: i + 1, value: null };
  }
  const name = `-${word.charAt(at)}`;
  const attached = word.slice(at + 1);
  return attached
    ? { name, next: i + 1, value: attached }
    : { name, next: i + 2, value: following };
};

// What a segment runs: its words, read past the programs in front that start the command.
export interface Command {
  readonly words: readonly string[];
  // the folders env -C moves to before the command starts, in order: one per env
  readonly dirs: readonly string[];
}

// The command one wrapper starts: the words after its options and its operands. env -S puts the
// words of its string where it stood, and they are read on from there, options too. Of several
// -C in one env only the last counts, from the folder env starts in, as env itself does.
const unwrap = (tokens: readonly string[], wrapper: Wrapper): Command => {
  let rest = tokens.slice(1);
  let chdir: string | null = null;
  // Each round drops an option, or puts in its place the words of a string that is shorter.
  while ((rest[0] ?? "").startsWith("-")) {
    if (rest[0] === "--") {
      rest = rest.slice(1);
      break;
    }
    const option = readOption(rest, 0, wrapper);
    if (option.value !== null && CHDIR.has(option.name)) {
      chdir = option.value;
    }
    const after = rest.slice(option.next);
    rest =
      option.value !== null && SPLIT.has(option.name)
        ? [...words(option.value), ...after]
        : after;
  }
  return {
    dirs: chdir === null ? [] : [chdir],
    words: rest.slice(wrapper.operands),
  };
};

// The command a segment runs, for guard: "timeout 5 env X=1 git push" runs git push. A cd
// behind a wrapper runs in a child process; guard reads a cd with words(), not with this.
export const commandOf = (segment: string): Command => {
  let command: Command = { dirs: [], words: words(segment) };
  let wrapper = WRAPPERS.get(command.words[0] ?? "");
  while (wrapper) {
    const inner = unwrap(command.words, wrapper);
    command = {
      dirs: [...command.dirs, ...inner.dirs],
      words: withoutPrefixes(inner.words),
    };
    wrapper = WRAPPERS.get(command.words[0] ?? "");
  }
  return command;
};

const HEREDOC =
  /<<-?[ \t]*(?<quote>['"]?)(?<tag>\w+)\k<quote>(?<rest>[^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\k<tag>(?=\n|$)/gu;

// The command without the text of its heredocs, for a rule that asks what was run. Guard reads the
// whole command: a heredoc can be what a shell runs.
export const withoutHeredocs = (command: string): string =>
  command.replaceAll(HEREDOC, "$<rest>");
