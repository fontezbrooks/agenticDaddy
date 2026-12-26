#!/usr/bin/env node
// The agenticDaddy CLI: a router. Each command is its own file under commands/, loaded
// only when it is called.
// Exit codes: 0 only on success, 1 for a refusal (with the reason in one line), 2 for a
// wrong call. A skill must never read a refusal or a typo as success.
import { root, currentSessionId } from "../hooks/lib/state.ts";

interface Command {
  readonly summary: string;
  readonly file?: string;
}

// What each file in commands/ exports.
interface CommandModule {
  readonly default: (name: string, args: string[]) => number | Promise<number>;
}

const COMMANDS: Readonly<Record<string, Command>> = {
  help: { summary: "Show this text and where state lives." },
  plan: {
    summary:
      "new | status | abandon. Write a plan from standard input, show it, or retire it.",
    file: "plan.ts",
  },
  red: {
    summary:
      "<task>. Run the task's check before the change and record that it fails.",
    file: "run.ts",
  },
  done: {
    summary: "<task>. Run the task's check and tick the box only on exit 0.",
    file: "run.ts",
  },
  note: {
    summary:
      '[--ruling | --tried] "<text>" | --list [--tried] | --save. Keep a note or a ruling across compaction, print the notes, or save the summary on standard input as the handoff.',
    file: "note.ts",
  },
  changed: {
    summary:
      "[--stage [<path>...]]. List the files this session changed, or stage exactly those.",
    file: "changed.ts",
  },
  rules: {
    summary:
      "[list] | install <pack>... | uninstall <pack>... | --all. Coding-rule packs per language: see, add or remove them.",
    file: "rules.ts",
  },
  bun: {
    summary:
      "no | ask. Remember that the person said no to installing bun, or forget it.",
    file: "bun.ts",
  },
  remember: {
    summary:
      '[--global] "<text>". Keep one note in memory, for this project or for every project.',
    file: "remember.ts",
  },
  memory: {
    summary:
      "list | load <key> | migrate --to <backend>. Read a memory by name, or copy agenticDaddy's own memories to another backend.",
    file: "memory.ts",
  },
  load: {
    summary:
      "Print the last session record for this worktree, the handoff, the memory names and the plan line.",
    file: "load.ts",
  },
  search: {
    summary:
      "<words> [--project <name>] [--days <n>] [--all]. Search every session record on this machine, and memory.",
    file: "search.ts",
  },
  learn: {
    summary:
      "overlap | save [--project] | list | disable <name> | enable <name>. Compare a pattern with what exists, save it as a learned skill, list the learned skills, or switch one off or on again.",
    file: "learn.ts",
  },
  fresh: {
    summary:
      "[--count]. Fetch origin's default branch and fast-forward or merge it into a clean branch, or with --count only count behind and ahead. Always exits 0.",
    file: "fresh.ts",
  },
  doctor: {
    summary:
      "Check that the plugin is installed and works here. It changes nothing.",
    file: "doctor.ts",
  },
  proposal: {
    summary:
      "new [--retry <id>] | gate <id> | list | show <id> | keep <id> | reject <id> | revert <id>. Write a proposed change to a learned skill, a check fact or a lens, run the gate on it, or keep, reject or revert it after the person typed /ad:proposal.",
    file: "proposal.ts",
  },
  score: {
    summary:
      "[--triggers] [--all]. Print the scores of stages 4 to 7 from the ledger of this project, or of every project, or with --triggers how many proposals the triggers would have made.",
    file: "score.ts",
  },
  panel: {
    summary:
      "record | pick <path> <n>... | none | earlier <path> | gate <lens> [--planted <dir>] | baseline <lens> | --all [--planted <dir>] [--out <dir>] [--cap <usd>] | loops | lessons. Record a panel run from standard input after its quotes are checked, pass on the changes a person picked in other words, print what each lens found on a document before, count a lens's findings on the planted documents against their approved fault lists and judge them (the lens gate), or run a lens alone on its planted documents and keep its numbers as version 0 (paid, at most $1.50 a call of baseline, or --cap), show where the loop of each spec lens stands, or print the lessons a person kept for the spec lenses. earlier and lessons always exit 0; gate exits 0 only for a pass and writes nothing; baseline never writes over version 0 of the same planted documents.",
    file: "panel.ts",
  },
  threads: {
    summary:
      'Read the "found on <commit> by <login>: <n>" lines of /ad:pr on standard input and write each to the ledger.',
    file: "threads.ts",
  },
  index: {
    summary:
      '[save | no | ask | due "<why>"]. Print where the map of this repository is and its state, save the map on standard input and look again, stop or bring back the first-run text here, or mark the map due to be made again.',
    file: "index.ts",
  },
};

const WIDTH = Math.max(...Object.keys(COMMANDS).map((name) => name.length));

const usage = (): string =>
  [
    "Usage: ad.ts <command> [--session <id>]",
    "Commands:",
    ...Object.entries(COMMANDS).map(
      ([name, command]) => `  ${name.padEnd(WIDTH)} ${command.summary}`
    ),
  ].join("\n");

const [name = "", ...args] = process.argv.slice(2);
const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
if (!command) {
  console.error(`${name ? `unknown command: ${name}\n` : ""}${usage()}`);
  process.exit(2);
}
if (name === "help") {
  console.log(
    `${usage()}\n\nstate: ${root()}\nsession: ${currentSessionId(process.env, args) ?? "none"}`
  );
  process.exit(0);
}

const { UsageError } = await import("./commands/context.ts");
try {
  const { default: run }: CommandModule = await import(
    `./commands/${command.file}`
  );
  process.exitCode = await run(name, args);
} catch (error) {
  if (!(error instanceof UsageError)) {
    throw error;
  }
  console.error(error.message);
  process.exitCode = 2;
}
