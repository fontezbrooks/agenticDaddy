// Loaded before ad.ts by proposal-file.test.ts, with --import in NODE_OPTIONS. It stands in for
// a second `ad.ts proposal new` at the same moment: right after this process looks for the
// proposal file <date>-<unit>-1.md and finds none, it writes RACE_OTHER there, once, the way the
// other process would. A write that then replaces that file has lost the other proposal.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const FIRST = /[/\\]proposals[/\\]\d{4}-\d{2}-\d{2}-[a-z]+-1\.md$/u;

const other = process.env.RACE_OTHER;
if (other) {
  const { existsSync, writeFileSync } = fs;
  let hasRaced = false;
  const racing = (file: fs.PathLike): boolean => {
    const isThere = existsSync(file);
    if (!isThere && !hasRaced && FIRST.test(String(file))) {
      hasRaced = true;
      writeFileSync(file, other, { flag: "wx" });
    }
    return isThere;
  };
  Reflect.set(fs, "existsSync", racing);
  // the named export `existsSync` that `import { existsSync } from "node:fs"` reads
  syncBuiltinESMExports();
}
