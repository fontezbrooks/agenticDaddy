// ad.ts threads: the review threads of a pull request, into the ledger (RSI design 4, stage 7).
// /ad:pr hands here, in one run, the lines of one look as it printed them:
//   "found on <commit> by <login>: <n>", once per page of threads: n threads that login opened on it;
//   "<time> review by <login>: <state> on <commit> ...": that login reviewed the commit;
//   "<time> comment by <login>: <url> "<!-- codex-review-receipt:v1 -->...**Reviewed commit:** `<commit>`...":
//   Codex reviewed the commit, also when it found nothing.
// The counts of a commit and login add up over the pages, and a reviewed commit with no thread counts 0.
//   "checks on <commit>: <n> failed": n CI checks of the pushed commit failed (the highest count of a
//   commit in one run is kept).
// Each pair becomes one review-threads line, and each commit of a checks line one ci-checks line. Any
// other line is skipped: only the commit, a hash of the login and the counts reach the ledger, never
// the text of a review or the name of a check. A script never calls GitHub.
import { endEditStretch } from "../../hooks/lib/checks.ts";
import { writeSignal } from "../../hooks/lib/ledger.ts";
import { context, stdin, UsageError, EXIT } from "./context.ts";

const COMMIT = "(?<commit>[0-9a-f]{7,40})";
const FOUND_ON = new RegExp(
  `^found on ${COMMIT} by (?<login>\\S+): (?<threads>\\d{1,6})$`,
  "u"
);
const REVIEW = new RegExp(
  `^\\S+ review by (?<login>\\S+): [A-Z_]+ on ${COMMIT}(?: |$)`,
  "u"
);
const RECEIPT = new RegExp(
  `^\\S+ comment by (?<login>\\S+): \\S+ "<!-- codex-review-receipt:v1 -->.*?\\*\\*Reviewed commit:\\*\\* \`${COMMIT}\``,
  "u"
);

const CHECKS_ON = new RegExp(
  `^checks on ${COMMIT}: (?<failed>\\d{1,4}) failed$`,
  "u"
);

interface Pair {
  commit: string;
  login: string;
  threads: number;
  lines: number;
}

const observed = (line: string): Omit<Pair, "lines"> | null => {
  const found =
    line.match(FOUND_ON)?.groups ??
    line.match(REVIEW)?.groups ??
    line.match(RECEIPT)?.groups;
  if (found === undefined) {
    return null;
  }
  return {
    commit: String(found.commit),
    login: String(found.login),
    threads: Number(found.threads ?? 0),
  };
};

const pairsOf = (lines: readonly string[]): Pair[] => {
  const pairs = new Map<string, Pair>();
  for (const one of lines.map(observed)) {
    if (one !== null) {
      const key = `${one.commit} ${one.login}`;
      const before = pairs.get(key);
      pairs.set(key, {
        ...one,
        threads: (before?.threads ?? 0) + one.threads,
        lines: (before?.lines ?? 0) + 1,
      });
    }
  }
  return [...pairs.values()];
};

interface Checks {
  failed: number;
  lines: number;
}

// The failed CI checks of each commit: the highest count, and how many lines named it.
const checksOf = (lines: readonly string[]): Map<string, Checks> => {
  const commits = new Map<string, Checks>();
  for (const line of lines) {
    const found = line.match(CHECKS_ON)?.groups;
    if (found !== undefined) {
      const commit = String(found.commit);
      const before = commits.get(commit);
      commits.set(commit, {
        failed: Math.max(Number(found.failed), before?.failed ?? 0),
        lines: (before?.lines ?? 0) + 1,
      });
    }
  }
  return commits;
};

const threads = (_name: string, args: string[]): number => {
  const ctx = context(args);
  if (ctx.positionals.length > 0) {
    throw new UsageError(
      "Usage: ad.ts threads, with the lines of a look of /ad:pr on standard input"
    );
  }
  const lines = stdin()
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const written = pairsOf(lines).filter((pair) =>
    writeSignal(ctx.session, ctx.worktree, {
      event: "review-threads",
      commit: pair.commit,
      reviewer: pair.login,
      threads: pair.threads,
    })
  );
  const checks = [...checksOf(lines)].filter(([commit, { failed }]) =>
    writeSignal(ctx.session, ctx.worktree, {
      event: "ci-checks",
      commit,
      failed,
    })
  );
  // Feedback recorded: the fix after it starts a new stretch of edits (stage 7).
  if (written.length + checks.length > 0) {
    endEditStretch(ctx.session);
  }
  const used =
    written.reduce((sum, pair) => sum + pair.lines, 0) +
    checks.reduce((sum, [, one]) => sum + one.lines, 0);
  console.log(
    `Ledger: ${written.length + checks.length} line(s) written, ${lines.length - used} skipped.`
  );
  return EXIT.ok;
};

export default threads;
