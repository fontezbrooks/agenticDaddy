// Loaded before ad.ts by proposal-keep.test.ts, with --import in NODE_OPTIONS. It stands in for a
// process stopped between two writes: the rename that would save a proposal file whose status is
// FAIL_STATUS throws, after every write before it went through.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const PROPOSAL = /[/\\]proposals[/\\][^/\\]+\.md$/u;

const status = process.env.FAIL_STATUS;
if (status) {
  const { readFileSync, renameSync } = fs;
  const failing = (from: fs.PathLike, to: fs.PathLike): void => {
    const isStopped =
      PROPOSAL.test(String(to)) &&
      readFileSync(from, "utf-8").includes(`\nstatus: ${status}\n`);
    if (isStopped) {
      throw new Error(`stopped before the proposal was saved as ${status}`);
    }
    renameSync(from, to);
  };
  Reflect.set(fs, "renameSync", failing);
  // the named export `renameSync` that `import { renameSync } from "node:fs"` reads
  syncBuiltinESMExports();
}
