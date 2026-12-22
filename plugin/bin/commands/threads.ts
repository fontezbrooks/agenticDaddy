// ad.ts threads: the review threads of a pull request, into the ledger (RSI design 4, stage 7).
// /ad:pr reads, for each commit, how many threads each reviewer opened on it, and hands those lines
// here on standard input: "found on <commit> by <login>: <n>". Each becomes one review-threads line.
// Any other line is skipped: the text of a review never reaches the ledger. A script never calls GitHub.
import { writeSignal } from "../../hooks/lib/ledger.ts";
import { context, stdin, UsageError, EXIT } from "./context.ts";

const FOUND_ON =
  /^found on (?<commit>[0-9a-f]{7,40}) by (?<login>\S+): (?<threads>\d{1,6})$/u;

const threads = (_name: string, args: string[]): number => {
  const ctx = context(args);
  if (ctx.positionals.length > 0) {
    throw new UsageError(
      'Usage: ad.ts threads, with the "found on" lines of /ad:pr on standard input'
    );
  }
  const lines = stdin()
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const written = lines.filter((line) => {
    const found = line.match(FOUND_ON)?.groups;
    return (
      found !== undefined &&
      writeSignal(ctx.session, ctx.worktree, {
        event: "review-threads",
        commit: String(found.commit),
        reviewer: String(found.login),
        threads: Number(found.threads),
      })
    );
  }).length;
  console.log(
    `Ledger: ${written} line(s) written, ${lines.length - written} skipped.`
  );
  return EXIT.ok;
};

export default threads;
