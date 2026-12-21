// ad.mjs bun: remember that the person said no to installing bun, or forget it.
// load asks once per computer when bun is missing (hooks/lib/stack.ts). This command never
// installs anything.
import { rmSync } from "node:fs";

import { declinedPath } from "../../hooks/lib/stack.ts";
import { writeAtomic } from "../../hooks/lib/state.ts";
import { context, UsageError, EXIT } from "./context.ts";

const USAGE = "Usage: ad.mjs bun no | ask";

const bun = (_name: string, args: string[]): number => {
  const { positionals } = context(args);
  const [answer] = positionals;
  if (positionals.length !== 1 || (answer !== "no" && answer !== "ask")) {
    throw new UsageError(USAGE);
  }
  if (answer === "no") {
    writeAtomic(declinedPath(), `${new Date().toISOString()}\n`);
    console.log(
      "Recorded: no bun. Sessions will not ask again. `ad.mjs bun ask` brings the question back."
    );
  } else {
    rmSync(declinedPath(), { force: true });
    console.log(
      "The next session asks about bun again, if it is still missing."
    );
  }
  return EXIT.ok;
};

export default bun;
