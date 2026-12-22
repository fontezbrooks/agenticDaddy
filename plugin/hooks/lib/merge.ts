// Which parts of a Bash command line merge a pull request (design 7.1, decision 9). Read the way
// guard reads git and rm: every part after && ; || | & and a newline, past the programs in front that
// start the command (timeout, env, nohup, time, nice, exec, sudo, command, NAME=value), and a program
// named by its path. Nothing here starts a process. Not read: a gh alias, bash -c, xargs, a GraphQL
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

const split = (args: readonly string[], values: ReadonlySet<string>): Words => {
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

// The method gh api sends: the one named (-X PUT, -XPUT, --method=PUT), else POST with a body, else GET.
const methodOf = (args: readonly string[]): string => {
  let named: string | null = null;
  let hasBody = false;
  for (const [i, word] of args.entries()) {
    const equals = word.indexOf("=");
    const name = equals === -1 ? word : word.slice(0, equals);
    if (name === "-X" || name === "--method") {
      named = equals === -1 ? (args[i + 1] ?? "") : word.slice(equals + 1);
    } else if (word.startsWith("-X")) {
      named = word.slice(2);
    }
    hasBody ||= BODY.has(name) || /^-[fF]./u.test(word);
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

const isMerge = (text: string): boolean => {
  const { words } = commandOf(text);
  if (programName(words[0] ?? "") !== "gh") {
    return false;
  }
  const args = words.slice(1);
  return isPrMerge(args) || isApiMerge(args);
};

// How many parts of the command line merge a pull request.
export const mergesIn = (command: string): number =>
  parts(command).filter((part) => isMerge(part.text)).length;
