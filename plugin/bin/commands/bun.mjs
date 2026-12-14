// ad.mjs bun: remember that the person said no to installing bun, or forget it.
// load asks once per computer when bun is missing (hooks/lib/stack.mjs). This command never
// installs anything.
import { rmSync } from 'node:fs';
import { writeAtomic } from '../../hooks/lib/state.mjs';
import { declinedPath } from '../../hooks/lib/stack.mjs';
import { context, UsageError, EXIT } from './context.mjs';

const USAGE = 'Usage: ad.mjs bun no | ask';

export default function bun(_name, args) {
  const { positionals } = context(args);
  const [answer] = positionals;
  if (positionals.length !== 1 || (answer !== 'no' && answer !== 'ask')) throw new UsageError(USAGE);
  if (answer === 'no') {
    writeAtomic(declinedPath(), `${new Date().toISOString()}\n`);
    console.log('Recorded: no bun. Sessions will not ask again. `ad.mjs bun ask` brings the question back.');
  } else {
    rmSync(declinedPath(), { force: true });
    console.log('The next session asks about bun again, if it is still missing.');
  }
  return EXIT.ok;
}
