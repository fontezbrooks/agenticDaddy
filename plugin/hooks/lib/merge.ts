// Which parts of a Bash command line merge a pull request (design 7.1, decision 9). Read the way
// guard reads git and rm: every part after && ; || | & and a newline, past the programs in front that
// start the command (timeout, env, nohup, time, nice, exec, sudo, command, NAME=value), and a program
// named by its path, also inside if, then, a loop, a subshell, a group, after ! and in $( ) or
// backticks, in a shell function's body, past a redirection wherever it stands, and past a program
// that repeats its command (xargs, parallel, find -exec, watch, zsh repeat). Each GraphQL call that
// merges counts. Nothing here starts a process. Not read, as README's "What the merge rule can't
// read" lists: bash -c, sh -c, eval, ssh; a script, Makefile or package.json script; a gh alias or
// \gh; a variable as the command; a GraphQL query read from a file, standard input or a variable; a
// process substitution <( ), after >| or after a case label; an MCP tool, another API client, the
// website. The threat is a careless model, not one that hides what it does.
import { commandOf, parts, programName } from "./shell.ts";

// gh pr merge: the options that take the next word. -R names the repository, also before `merge`.
const PR_VALUES: ReadonlySet<string> = new Set([
  "-R",
  "--repo",
  "-b",
  "--body",
  "-F",
  "--body-file",
  "-t",
  "--subject",
  "-A",
  "--author-email",
  "--match-head-commit",
]);
// With one of these gh pr merge merges nothing: it switches GitHub's auto-merge off, or shows help.
const NO_MERGE: ReadonlySet<string> = new Set([
  "--disable-auto",
  "-h",
  "--help",
]);

// gh api: the options that take the next word, and those that send a body (then the method is POST).
const API_VALUES: ReadonlySet<string> = new Set([
  "-X",
  "--method",
  "-f",
  "--raw-field",
  "-F",
  "--field",
  "-H",
  "--header",
  "--hostname",
  "--input",
  "-q",
  "--jq",
  "-t",
  "--template",
  "--cache",
  "-p",
  "--preview",
]);
const BODY: ReadonlySet<string> = new Set([
  "-f",
  "--raw-field",
  "-F",
  "--field",
  "--input",
]);
// GitHub REST: PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge, and merge-async.
const REST_MERGE =
  /^(?:https?:\/\/[^/]+(?:\/api\/v3)?)?\/?repos\/[^/]+\/[^/]+\/pulls\/[^/]+\/merge(?:-async)?\/?(?:\?.*)?$/u;
// GitHub GraphQL: the mutations that merge a pull request, now or later. One request can call them
// many times, each under an alias, so each call counts. An operation of the same name is no call.
const GRAPHQL_MERGE =
  /(?<!\b(?:mutation|query|subscription)\s+)\b(?:mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest)\b/gu;
const GRAPHQL = /(?:^|\/)graphql$/u;

interface Words {
  // the words that are no option and no option's value
  readonly operands: readonly string[];
  // the options, each as written, without the value of one that takes the next word
  readonly options: readonly string[];
}

// The letters of the short options in a set: -R gives R.
const lettersOf = (values: ReadonlySet<string>): ReadonlySet<string> =>
  new Set(
    [...values]
      .filter((option) => option.length === 2 && option[1] !== "-")
      .map((option) => option.slice(1))
  );

// One word of short options as gh (pflag) reads it: -iXPUT is -i -X PUT, -iX=PUT is -i -X PUT.
const ungroup = (word: string, letters: ReadonlySet<string>): string[] => {
  const out: string[] = [];
  for (let i = 1; i < word.length; i += 1) {
    const letter = word.charAt(i);
    out.push(`-${letter}`);
    if (letters.has(letter)) {
      const rest = word.slice(word[i + 1] === "=" ? i + 2 : i + 1);
      return rest === "" ? out : [...out, rest];
    }
  }
  return out;
};

// The words with every group of short options taken apart. A value is never taken for a group.
const ungrouped = (
  args: readonly string[],
  values: ReadonlySet<string>
): string[] => {
  const letters = lettersOf(values);
  const out: string[] = [];
  let isValue = false;
  for (const word of args) {
    const isGroup: boolean =
      !isValue && word.length > 2 && word[0] === "-" && word[1] !== "-";
    const expanded: string[] = isGroup ? ungroup(word, letters) : [word];
    out.push(...expanded);
    isValue = !isValue && values.has(expanded.at(-1) ?? "");
  }
  return out;
};

const split = (all: readonly string[], values: ReadonlySet<string>): Words => {
  const args = ungrouped(all, values);
  const operands: string[] = [];
  const options: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i] ?? "";
    if (!word.startsWith("-")) {
      operands.push(word);
      continue;
    }
    options.push(word);
    if (values.has(word)) {
      i += 1;
    }
  }
  return { operands, options };
};

const isPrMerge = (args: readonly string[]): boolean => {
  const { operands, options } = split(args, PR_VALUES);
  return (
    operands[0] === "pr" &&
    operands[1] === "merge" &&
    !options.some((option) => NO_MERGE.has(option))
  );
};

// The method gh api sends: the one named (-X PUT, -XPUT, -iX PUT, --method=PUT), else POST with a
// body, else GET.
const methodOf = (all: readonly string[]): string => {
  const args = ungrouped(all, API_VALUES);
  let named: string | null = null;
  let hasBody = false;
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i] ?? "";
    const equals = word.startsWith("--") ? word.indexOf("=") : -1;
    const name = equals === -1 ? word : word.slice(0, equals);
    if (name === "-X" || name === "--method") {
      named = equals === -1 ? (args[i + 1] ?? "") : word.slice(equals + 1);
    }
    hasBody ||= BODY.has(name);
    if (equals === -1 && API_VALUES.has(name)) {
      i += 1;
    }
  }
  return (named ?? (hasBody ? "POST" : "GET")).toUpperCase();
};

// How many merges gh api sends: one for the REST path, one for each GraphQL call that merges.
const apiMerges = (args: readonly string[]): number => {
  const [sub, ...rest] = args;
  if (sub !== "api") {
    return 0;
  }
  const [endpoint = ""] = split(rest, API_VALUES).operands;
  if (GRAPHQL.test(endpoint)) {
    return rest.reduce(
      (sum, word) => sum + [...word.matchAll(GRAPHQL_MERGE)].length,
      0
    );
  }
  return REST_MERGE.test(endpoint) && methodOf(rest) !== "GET" ? 1 : 0;
};

// The shell's own words in front of a command: if, then, a loop's do, a subshell's (, a group's {, !.
// A { that names a file descriptor ({fd}>log) starts a redirection, not a group.
const SHELL_PREFIX =
  /^(?:\(\s*|\{(?![A-Za-z_]\w*\}[<>])\s*|(?:if|then|else|elif|do|while|until|!)\s+)/u;
// A loop's first word at the start of a part, and the done that closes it. A while or until
// condition runs each round too, so the loop counts from its first word. zsh's foreach and the short
// for with no do close with end or not at all: a loop that never closes runs to the end of the line.
const LOOP_OPEN = /^(?:for|select|while|until|foreach)(?=[\s(]|$)\s*/u;
const LOOP_CLOSE = /^done(?=$|[\s);}<>|&])\s*/u;
// A function's head: name(), name (), function name, function name() and zsh's () with no name. Its
// body is read as a command, and it runs each time the function is called.
const FUNCTION_HEAD =
  /^(?:function\s+[^\s(){}<>;|&'"`$]+(?:\s*\(\s*\))?|[^\s(){}<>;|&'"`$=]*\s*\(\s*\))\s*/u;
// The programs that start the command after them more than once: for each line or file, or again
// and again. Their merge is read past them, to the first gh whose words merge.
const REPEATERS: ReadonlySet<string> = new Set([
  "find",
  "parallel",
  "repeat",
  "watch",
  "xargs",
]);
// A command substitution, $( ) with no parenthesis inside, or between backticks. It runs, so its
// command is read on its own. One in single quotes counts too: a merge written down there is rare.
const SUBSTITUTION = /\$\((?<inner>[^()]*)\)|`(?<tick>[^`]*)`/gu;
const CLOSING = /\)+$/u;
// A redirection at the start of a word outside quotes: a file descriptor (2, {fd}) or none, then the
// operator. Its target is the rest of the word, or else the next word.
const REDIRECT =
  /^(?:\d+|\{[A-Za-z_]\w*\})?(?:&>>?|[<>]&|>>|>\||<<<|<<-?|<>|[<>])/u;
const BLANK = /\s/u;

interface Lead {
  readonly pattern: RegExp;
  // what the word does to the number of open loops
  readonly loops: number;
  readonly isFunction: boolean;
}
const LEADS: readonly Lead[] = [
  { isFunction: false, loops: 1, pattern: LOOP_OPEN },
  { isFunction: false, loops: -1, pattern: LOOP_CLOSE },
  { isFunction: true, loops: 0, pattern: FUNCTION_HEAD },
  { isFunction: false, loops: 0, pattern: SHELL_PREFIX },
];

interface Step {
  // the loops open around the command of this part
  readonly depth: number;
  readonly opensLoop: boolean;
  readonly definesFunction: boolean;
  // the command, without the shell's words in front
  readonly rest: string;
}

// Read past the shell's words in front of a part, counting the loops they open and close.
const stepPast = (step: Step): Step => {
  for (const { isFunction, loops, pattern } of LEADS) {
    const found = step.rest.match(pattern);
    if (found) {
      return stepPast({
        definesFunction: step.definesFunction || isFunction,
        depth: Math.max(0, step.depth + loops),
        opensLoop: step.opensLoop || loops > 0,
        rest: step.rest.slice(found[0].length),
      });
    }
  }
  return step;
};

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
    } else if (BLANK.test(ch)) {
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
// 2>/dev/null gh pr merge runs gh. A quoted or escaped < or > stays a word.
const withoutRedirects = (text: string): string => {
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

// How many merges the words after gh send.
const ghMerges = (args: readonly string[]): number =>
  isPrMerge(args) ? 1 : apiMerges(args);

interface Found {
  readonly count: number;
  // whether a repeating program starts them
  readonly repeats: boolean;
}
const NONE: Found = { count: 0, repeats: false };

// What one command does: how many merges it sends, and whether a repeating program starts them.
const kindOf = (text: string): Found => {
  const words = commandOf(withoutRedirects(text)).words.map((word) =>
    word.replace(CLOSING, "")
  );
  const name = programName(words[0] ?? "");
  if (name === "gh") {
    return { count: ghMerges(words.slice(1)), repeats: false };
  }
  if (!REPEATERS.has(name)) {
    return NONE;
  }
  const gh = words.findIndex(
    (word, i) =>
      i > 0 && programName(word) === "gh" && ghMerges(words.slice(i + 1)) > 0
  );
  return gh === -1
    ? NONE
    : { count: ghMerges(words.slice(gh + 1)), repeats: true };
};

export interface MergeRead {
  // how many merges the command line sends, those in a command substitution too
  readonly count: number;
  // whether one of them can run more than once: in a loop or a function, or by a repeating program
  readonly isRepeated: boolean;
}

// The merges of a command line. A substitution with a merge counts as repeated when the line holds a
// loop anywhere: where it stands is not kept, and a loop around it runs it each round. A line that
// defines a function and merges counts as repeated: the function can be called more than once.
export const readMerges = (command: string): MergeRead => {
  const inner = [...command.matchAll(SUBSTITUTION)].map((found) =>
    readMerges(found.groups?.inner ?? found.groups?.tick ?? "")
  );
  let depth = 0;
  let hasLoop = false;
  let hasFunction = false;
  let count = 0;
  let isRepeated = false;
  for (const part of parts(command.replaceAll(SUBSTITUTION, " "))) {
    const step = stepPast({
      definesFunction: false,
      depth,
      opensLoop: false,
      rest: part.text,
    });
    const found = kindOf(step.rest);
    ({ depth } = step);
    hasLoop ||= step.opensLoop;
    hasFunction ||= step.definesFunction;
    count += found.count;
    isRepeated ||= found.repeats || (found.count > 0 && depth > 0);
  }
  for (const read of inner) {
    count += read.count;
    isRepeated ||= read.isRepeated || (read.count > 0 && hasLoop);
  }
  return { count, isRepeated: isRepeated || (count > 0 && hasFunction) };
};

// How many merges the command line sends, those in a command substitution too.
export const mergesIn = (command: string): number => readMerges(command).count;
