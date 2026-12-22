// Which parts of a Bash command line merge a pull request (design 7.1, decision 9). Read the way
// guard reads git and rm: every part after && ; || | & and a newline, past the programs in front that
// start the command (timeout, env, nohup, time, nice, exec, sudo, command, NAME=value), and a program
// named by its path, also inside if, then, a loop, a subshell, a group, after ! and in $( ) or
// backticks. Nothing here starts a process. Not read: a gh alias, bash -c, eval, xargs, a GraphQL
// query read from a file. The threat is a careless model, not one that hides what it does.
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
// GitHub GraphQL: the mutations that merge a pull request, now or later.
const GRAPHQL_MERGE =
  /\b(?:mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest)\b/u;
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

const isApiMerge = (args: readonly string[]): boolean => {
  const [sub, ...rest] = args;
  if (sub !== "api") {
    return false;
  }
  const [endpoint = ""] = split(rest, API_VALUES).operands;
  if (GRAPHQL.test(endpoint)) {
    return rest.some((word) => GRAPHQL_MERGE.test(word));
  }
  return REST_MERGE.test(endpoint) && methodOf(rest) !== "GET";
};

// The shell's own words in front of a command: if, then, a loop's do, a subshell's (, a group's {, !.
const SHELL_PREFIX = /^(?:[({]\s*|(?:if|then|else|elif|do|while|until|!)\s+)/u;
// A command substitution, $( ) with no parenthesis inside, or between backticks. It runs, so its
// command is read on its own. One in single quotes counts too: a merge written down there is rare.
const SUBSTITUTION = /\$\((?<inner>[^()]*)\)|`(?<tick>[^`]*)`/gu;
const CLOSING = /\)+$/u;

const withoutShellPrefix = (text: string): string => {
  let rest = text;
  for (
    let found = rest.match(SHELL_PREFIX);
    found;
    found = rest.match(SHELL_PREFIX)
  ) {
    rest = rest.slice(found[0].length);
  }
  return rest;
};

const isMerge = (text: string): boolean => {
  const words = commandOf(withoutShellPrefix(text)).words.map((word) =>
    word.replace(CLOSING, "")
  );
  if (programName(words[0] ?? "") !== "gh") {
    return false;
  }
  const args = words.slice(1);
  return isPrMerge(args) || isApiMerge(args);
};

// How many parts of the command line merge a pull request, those in a command substitution too.
export const mergesIn = (command: string): number => {
  const inner = [...command.matchAll(SUBSTITUTION)].map(
    (found) => found.groups?.inner ?? found.groups?.tick ?? ""
  );
  const outer = command.replaceAll(SUBSTITUTION, " ");
  return (
    parts(outer).filter((part) => isMerge(part.text)).length +
    inner.reduce((sum, text) => sum + mergesIn(text), 0)
  );
};
