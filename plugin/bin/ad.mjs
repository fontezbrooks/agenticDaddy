#!/usr/bin/env node
// The agenticDaddy CLI: a router. Each command is its own file under commands/, loaded
// only when it is called.
// Exit codes: 0 only on success, 1 for a refusal (with the reason in one line), 2 for a
// wrong call. A skill must never read a refusal or a typo as success.
import { root, currentSessionId } from '../hooks/lib/state.mjs';

const COMMANDS = {
  help: { summary: 'Show this text and where state lives.' },
  plan: { summary: 'new | status | abandon. Write a plan from standard input, show it, or retire it.', file: 'plan.mjs' },
  red: { summary: '<task>. Run the task\'s check before the change and record that it fails.', file: 'run.mjs' },
  done: { summary: '<task>. Run the task\'s check and tick the box only on exit 0.', file: 'run.mjs' },
  note: { summary: '[--ruling | --tried] "<text>" | --list [--tried] | --save. Keep a note or a ruling across compaction, print the notes, or save the summary on standard input as the handoff.', file: 'note.mjs' },
  changed: { summary: '[--stage [<path>...]]. List the files this session changed, or stage exactly those.', file: 'changed.mjs' },
  rules: { summary: '[list] | install <pack>... | uninstall <pack>... | --all. Coding-rule packs per language: see, add or remove them.', file: 'rules.mjs' },
  bun: { summary: 'no | ask. Remember that the person said no to installing bun, or forget it.', file: 'bun.mjs' },
  remember: { summary: '[--global] "<text>". Keep one note in memory, for this project or for every project.', file: 'remember.mjs' },
  memory: { summary: 'list | load <key> | migrate --to <backend>. Read a memory by name, or copy agenticDaddy\'s own memories to another backend.', file: 'memory.mjs' },
  load: { summary: 'Print the last session record for this worktree, the handoff, the memory names and the plan line.', file: 'load.mjs' },
  search: { summary: '<words> [--project <name>] [--days <n>] [--all]. Search every session record on this machine, and memory.', file: 'search.mjs' },
  learn: { summary: 'overlap | save [--project] | list | disable <name> | enable <name>. Compare a pattern with what exists, save it as a learned skill, list the learned skills, or switch one off or on again.', file: 'learn.mjs' },
  doctor: { summary: 'Check that the plugin is installed and works here. It changes nothing.', file: 'doctor.mjs' },
};

const WIDTH = Math.max(...Object.keys(COMMANDS).map((name) => name.length));

const usage = () => [
  'Usage: ad.mjs <command> [--session <id>]',
  'Commands:',
  ...Object.entries(COMMANDS).map(([name, command]) => `  ${name.padEnd(WIDTH)} ${command.summary}`),
].join('\n');

const [name, ...args] = process.argv.slice(2);
if (!Object.hasOwn(COMMANDS, name ?? '')) {
  console.error(`${name ? `unknown command: ${name}\n` : ''}${usage()}`);
  process.exit(2);
}
if (name === 'help') {
  console.log(`${usage()}\n\nstate: ${root()}\nsession: ${currentSessionId(process.env, args) ?? 'none'}`);
  process.exit(0);
}

const { UsageError } = await import('./commands/context.mjs');
try {
  const { default: run } = await import(`./commands/${COMMANDS[name].file}`);
  process.exitCode = await run(name, args);
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(error.message);
  process.exitCode = 2;
}
