#!/usr/bin/env node
// The agenticDaddy CLI. Phase 1 is the skeleton: a command table and the shared state
// code. Phases 2 to 5 add plan, red, done, note, changed, search, remember, memory, learn.
// An unknown command exits 2, so a skill never reads a typo as success.
import { root, currentSessionId } from '../hooks/lib/state.mjs';

const usage = () => [
  'Usage: ad.mjs <command> [--session <id>]',
  'Commands:',
  ...Object.entries(COMMANDS).map(([name, command]) => `  ${name.padEnd(8)} ${command.summary}`),
].join('\n');

const COMMANDS = {
  help: {
    summary: 'Show this text and where state lives.',
    run(args) {
      console.log(`${usage()}\n\nstate: ${root()}\nsession: ${currentSessionId(process.env, args) ?? 'none'}`);
      return 0;
    },
  },
};

const [name, ...args] = process.argv.slice(2);
if (!Object.hasOwn(COMMANDS, name ?? '')) {
  console.error(`${name ? `unknown command: ${name}\n` : ''}${usage()}`);
  process.exit(2);
}
process.exit(await COMMANDS[name].run(args));
