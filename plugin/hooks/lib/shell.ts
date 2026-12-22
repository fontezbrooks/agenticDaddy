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

// A # that starts a word outside quotes starts a comment, which runs to the end of the line.
const WORD_START = /[\s;|&()]/u;
// Whether the character at i is escaped: an odd number of backslashes stands before it.
const isEscaped = (command: string, i: number): boolean => {
  let count = 0;
  for (let j = i - 1; j >= 0 && command[j] === "\\"; j -= 1) {
    count += 1;
  }
  return count % 2 === 1;
};

// A # after an escaped space or a joined line is part of a word, so it is no comment here. When
// unsure, read the rest: a comment taken for a command costs less than a command taken for one.
const isComment = (command: string, i: number): boolean => {
  if (command[i] !== "#") {
    return false;
  }
  return (
    i === 0 ||
    (WORD_START.test(command.charAt(i - 1)) && !isEscaped(command, i - 1))
  );
};

// A | that belongs to the redirect >| (write to a file even with noclobber set), not a pipe. After
// an escaped > it is a pipe.
const isClobber = (command: string, i: number): boolean =>
  command[i - 1] === ">" && !isEscaped(command, i - 1);

// Whether the character at i closes the quote that is open. Inside double quotes \" is part of the
// string; single quotes have no escapes.
const closes = (command: string, i: number, quote: string): boolean =>
  command[i] === quote && (quote === "'" || !isEscaped(command, i));

// Whether the character at i opens a quote: a quote that no backslash escapes.
const opens = (command: string, i: number): boolean =>
  (command[i] === '"' || command[i] === "'") && !isEscaped(command, i);

// The index of the newline that ends the comment at i, or the length of the command.
const endOfComment = (command: string, i: number): number => {
  const end = command.indexOf("\n", i);
  return end === -1 ? command.length : end;
};

// Split on ; && || | & and newlines, outside quotes and comments: [{ text, separator }], where
// `separator` is the one that follows the segment ('' for the last). Lenient: an unclosed quote runs
// to the end. A comment is left out, so a quote in it opens nothing.
export const parts = (command: string): Part[] => {
  const out: Part[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command.charAt(i);
    // A backslash at the end of a line joins it to the next, also in double quotes: the shell drops both.
    if (
      ch === "\\" &&
      command[i + 1] === "\n" &&
      quote !== "'" &&
      !isEscaped(command, i)
    ) {
      i += 1;
    } else if (quote) {
      if (closes(command, i, quote)) {
        quote = null;
      }
      current += ch;
    } else if (isComment(command, i)) {
      i = endOfComment(command, i) - 1;
    } else if (opens(command, i)) {
      quote = ch;
      current += ch;
    } else if (
      ch === ";" ||
      ch === "\n" ||
      (ch === "|" && !isClobber(command, i)) ||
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

const isAssignment = (word: string): boolean => ASSIGNMENT.test(word);

// A leading VAR=value assignment, or a sudo or command wrapper.
const isWrapper = (word: string): boolean =>
  isAssignment(word) || word === "sudo" || word === "command";

// The words from the first one that is not a prefix on.
const withoutLeading = (
  all: readonly string[],
  isPrefix: (word: string) => boolean
): string[] => {
  const first = all.findIndex((word) => !isPrefix(word));
  return first === -1 ? [] : all.slice(first);
};

// Shell-like words with the quotes removed, every word kept. Variables are left as written. Inside
// double quotes \" and \\ give the character after the backslash. Outside quotes a backslash and the
// character after it stay as written, so an escaped quote opens nothing and \gh stays \gh.
const rawWords = (segment: string): string[] => {
  const out: string[] = [];
  let current = "";
  let quote: string | null = null;
  let isOpen = false;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment.charAt(i);
    const next = segment.charAt(i + 1);
    if (quote === '"' && ch === "\\" && (next === '"' || next === "\\")) {
      current += next;
      i += 1;
    } else if (quote === null && ch === "\\" && next !== "") {
      current += ch + next;
      i += 1;
    } else if (quote) {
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
  return out;
};

// Shell-like words with the quotes removed, without the VAR=value, sudo and command in front.
export const words = (segment: string): string[] =>
  withoutLeading(rawWords(segment), isWrapper);

// A program that starts the command after its own options, and which options take a value.
interface Wrapper {
  // the letters of the short options that take a value
  readonly short: string;
  // the long options that take a value
  readonly long: readonly string[];
  // the words between the options and the command: timeout's duration
  readonly operands: number;
  // the options that name the folder the command runs in: env -C, sudo -D
  readonly chdir: readonly string[];
  // the options with which the program runs no command: command -v, sudo -l
  readonly inert: readonly string[];
}

// The programs guard reads past. xargs is left out on purpose: the words it adds to its
// command come from standard input, which guard can't read. sudo's options are those of its man
// page (1.9.17p2), with -r and -t of a sudo built with SELinux, and -a and -c of one built with BSD
// authentication or login classes. sudo -h is help, or with sudoers a remote host that it
// refuses: either way nothing runs.
const WRAPPERS = new Map<string, Wrapper>([
  [
    "command",
    { chdir: [], inert: ["-V", "-v"], long: [], operands: 0, short: "" },
  ],
  [
    "env",
    {
      chdir: ["-C", "--chdir"],
      inert: [],
      long: ["--argv0", "--chdir", "--split-string", "--unset"],
      operands: 0,
      short: "CPSau",
    },
  ],
  ["exec", { chdir: [], inert: [], long: [], operands: 0, short: "a" }],
  [
    "nice",
    { chdir: [], inert: [], long: ["--adjustment"], operands: 0, short: "n" },
  ],
  ["nohup", { chdir: [], inert: [], long: [], operands: 0, short: "" }],
  [
    "sudo",
    {
      chdir: ["-D", "--chdir"],
      inert: [
        "-K",
        "-V",
        "-e",
        "-h",
        "-l",
        "-v",
        "--edit",
        "--help",
        "--list",
        "--remove-timestamp",
        "--validate",
        "--version",
      ],
      long: [
        "--auth-type",
        "--chdir",
        "--chroot",
        "--close-from",
        "--command-timeout",
        "--group",
        "--host",
        "--login-class",
        "--other-user",
        "--prompt",
        "--role",
        "--type",
        "--user",
      ],
      operands: 0,
      short: "CDRTUacgprtu",
    },
  ],
  [
    "time",
    {
      chdir: [],
      inert: [],
      long: ["--format", "--output"],
      operands: 0,
      short: "fo",
    },
  ],
  [
    "timeout",
    {
      chdir: [],
      inert: [],
      long: ["--kill-after", "--signal"],
      operands: 1,
      short: "ks",
    },
  ],
]);

// env's option whose value is a string of more words.
const SPLIT = new Set(["-S", "--split-string"]);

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

// Does this option make the program run no command? A letter of a group counts until the first
// letter whose option takes the rest as its value; a long name also cut short ("--li").
const runsNothing = (word: string, wrapper: Wrapper): boolean => {
  if (word.startsWith("--")) {
    const [given = word] = word.split("=");
    return wrapper.inert.some(
      (name) => name.startsWith("--") && name.startsWith(given)
    );
  }
  for (const letter of word.slice(1)) {
    if (wrapper.inert.includes(`-${letter}`)) {
      return true;
    }
    if (wrapper.short.includes(letter)) {
      return false;
    }
  }
  return false;
};

// What a segment runs: its words, read past the programs in front that start the command.
export interface Command {
  readonly words: readonly string[];
  // the folders env -C and sudo -D move to before the command starts, in order: one per wrapper
  readonly dirs: readonly string[];
}

const NOTHING: Command = { dirs: [], words: [] };

// The command one wrapper starts: the words after its options and its operands. env -S puts the
// words of its string where it stood, less the NAME=value in front, and they are read on from
// there, options too; a sudo in the string stays for the table. Of several
// -C in one env only the last counts, from the folder env starts in, as env itself does. An
// option such as command -v or sudo -l means that no command runs.
const unwrap = (tokens: readonly string[], wrapper: Wrapper): Command => {
  let rest = tokens.slice(1);
  let chdir: string | null = null;
  // Each round drops an option, or puts in its place the words of a string that is shorter.
  for (
    let first = rest[0] ?? "";
    first.startsWith("-");
    first = rest[0] ?? ""
  ) {
    if (first === "--") {
      rest = rest.slice(1);
      break;
    }
    if (runsNothing(first, wrapper)) {
      return NOTHING;
    }
    const option = readOption(rest, 0, wrapper);
    if (option.value !== null && wrapper.chdir.includes(option.name)) {
      chdir = option.value;
    }
    const after = rest.slice(option.next);
    rest =
      option.value !== null && SPLIT.has(option.name)
        ? [...withoutLeading(rawWords(option.value), isAssignment), ...after]
        : after;
  }
  return {
    dirs: chdir === null ? [] : [chdir],
    words: rest.slice(wrapper.operands),
  };
};

// The program a word names: /usr/bin/git and ./git name git. A word that ends in a slash names a
// folder, and no program.
export const programName = (word: string): string =>
  word.slice(word.lastIndexOf("/") + 1);

const wrapperOf = (tokens: readonly string[]): Wrapper | undefined =>
  WRAPPERS.get(programName(tokens[0] ?? ""));

// A redirection at the start of a word outside quotes: a file descriptor (2, {fd}) or none, then the
// operator. Its target is the rest of the word, or else the next word.
const REDIRECT =
  /^(?:\d+|\{[A-Za-z_]\w*\})?(?:&>>?|[<>]&|>>|>\||<<<|<<-?|<>|[<>])/u;

// A word so far that a redirection right after it reads as its file descriptor (2>, {fd}>), or as
// part of its operator (>>, >&).
const FD_OR_OPERATOR = /^(?:\d+|\{[A-Za-z_]\w*\})$|[<>&]$/u;

// Whether a redirection starts at i, outside quotes, and ends the word before it: gh>log is gh, then
// >log.
const isRedirectStart = (text: string, i: number, current: string): boolean => {
  const ch = text.charAt(i);
  const isOperator =
    ch === "<" || ch === ">" || (ch === "&" && text[i + 1] === ">");
  return isOperator && current !== "" && !FD_OR_OPERATOR.test(current);
};

// The words of a command as written, quotes and backslashes kept: split on blanks outside quotes,
// and before a redirection that follows a word with no blank.
const rawTokens = (text: string): string[] => {
  const out: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (ch === "\\" && quote !== "'") {
      current += text.slice(i, i + 2);
      i += 1;
    } else if (quote) {
      quote = ch === quote ? null : quote;
      current += ch;
    } else if (SPACE.test(ch)) {
      out.push(current);
      current = "";
    } else if (isRedirectStart(text, i, current)) {
      out.push(current);
      current = ch;
    } else {
      quote = ch === '"' || ch === "'" ? ch : null;
      current += ch;
    }
  }
  return [...out, current].filter((token) => token !== "");
};

// The command with its redirections taken out, as the shell does before it starts the program:
// 2>/dev/null gh pr merge runs gh. A quoted or escaped < or > stays a word. Every rule reads past
// it, wherever it stands, through commandOf.
export const withoutRedirects = (text: string): string => {
  const kept: string[] = [];
  let isTarget = false;
  for (const token of rawTokens(text)) {
    const found: RegExpMatchArray | null = isTarget
      ? null
      : token.match(REDIRECT);
    if (!(isTarget || found)) {
      kept.push(token);
    }
    isTarget = found?.[0].length === token.length;
  }
  return kept.join(" ");
};

// The command a segment runs, for guard: "timeout 5 sudo -u root git push" runs git push, and so
// does "2>/dev/null git push": the redirections are taken out first. A cd behind a wrapper runs in
// a child process; guard reads a cd with words(), not with this. A wrapper named by its path
// counts; the words come back as written.
export const commandOf = (segment: string): Command => {
  let command: Command = {
    dirs: [],
    words: withoutLeading(rawWords(withoutRedirects(segment)), isAssignment),
  };
  let wrapper = wrapperOf(command.words);
  while (wrapper) {
    const inner = unwrap(command.words, wrapper);
    command = {
      dirs: [...command.dirs, ...inner.dirs],
      words: withoutLeading(inner.words, isAssignment),
    };
    wrapper = wrapperOf(command.words);
  }
  return command;
};

const HEREDOC =
  /<<-?[ \t]*(?<quote>['"]?)(?<tag>\w+)\k<quote>(?<rest>[^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\k<tag>(?=\n|$)/gu;

// The command without the text of its heredocs, for a rule that asks what was run. Guard reads the
// whole command: a heredoc can be what a shell runs.
export const withoutHeredocs = (command: string): string =>
  command.replaceAll(HEREDOC, "$<rest>");
