// verify (Stop): don't finish a turn with unchecked edits (hooks spec 5.4).
// It blocks once per turn: when stop_hook_active is true the stop goes through and one
// note is left for the record. It is true as well when the enhancer carried the turn on, and that
// was no block of this rule: isCarriedOn says so. It runs no checks itself; that is the model's job.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { read, update, observe } from '../lib/state.mjs';
import { isObserve } from '../lib/flags.mjs';
import { maskCommand } from '../lib/mask.mjs';
import { projectChecks } from './edits.mjs';

const MAX_FILES = 20;
const STOP_NOTE = 'verify: the turn stopped with unchecked edits';
const DEFAULT_HINT = 'the project\'s test, typecheck or lint command';

export default function verify(input, { env }) {
  const state = read(input.session_id);
  const failed = state.lastCheck && state.lastCheck.exit !== 0;
  if (state.changed.length === 0 || !(state.unverified || failed)) return null;

  if (input.stop_hook_active && !state.isCarriedOn) {
    // One note, replaced each time: a run of these must not push real notes out of the list.
    update(input.session_id, (s) => ({
      ...s,
      notes: [...s.notes.filter((note) => !note.startsWith(STOP_NOTE)), `${STOP_NOTE} (${s.changed.length} file(s)).`],
    }));
    return null;
  }

  const pluginRoot = env.CLAUDE_PLUGIN_ROOT || join(import.meta.dirname, '..', '..');
  // Masked here too: the repo's own checks were never in the state, and an older state was not masked.
  const known = [...new Set([...projectChecks(input.cwd), ...state.checks.map((c) => c.command)].map(maskCommand))];
  const why = failed
    ? `The last check failed: \`${maskCommand(state.lastCheck.command)}\` exited ${state.lastCheck.exit}.`
    : 'Files changed and no check has passed since.';
  const reason = [
    `agenticDaddy verify: ${why} Run a check, read its output, and fix what fails before finishing.`,
    'Changed files:',
    ...state.changed.slice(0, MAX_FILES).map((file) => `- ${file}`),
    ...(state.changed.length > MAX_FILES ? [`- and ${state.changed.length - MAX_FILES} more`] : []),
    `Checks: ${known.length ? known.map((c) => `\`${c}\``).join(', ') : DEFAULT_HINT}.`,
    'Run the check as its own command, not piped and not followed by ; or ||, so its exit code is seen.',
    'If no check applies to this change, say why in one line and stop again.',
    // Named only when the plugin ships it, the same way load names only the verbs that exist.
    ...(existsSync(join(pluginRoot, 'skills', 'verify', 'SKILL.md')) ? ['Use /ad:verify.'] : []),
  ].join('\n');

  if (isObserve(env)) {
    observe({ session: input.session_id, rule: 'verify', would: 'block', reason, detail: `${state.changed.length} changed file(s)` });
    return null;
  }
  if (state.isCarriedOn) update(input.session_id, (s) => ({ ...s, isCarriedOn: false }));
  return { decision: 'block', reason };
}
