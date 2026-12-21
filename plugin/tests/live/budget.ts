// Runs the jobs side by side and never lets the total pass `usd`: each run under way counts as its
// whole cap until it has said what it cost. `run(job)` returns that. Jobs the money does not reach are left.
import { must } from "../helpers.ts";

export interface BudgetOptions<Job> {
  usd: number;
  cap: number;
  atOnce: number;
  run: (job: Job) => Promise<number>;
}

export const withinBudget = async <Job>(
  jobs: readonly Job[],
  { usd, cap, atOnce, run }: BudgetOptions<Job>
): Promise<void> => {
  const waiting = [...jobs];
  const underway = new Set<Promise<void>>();
  let spent = 0;
  const fits = () =>
    underway.size < atOnce && spent + (underway.size + 1) * cap <= usd + 1e-9;
  while (waiting.length || underway.size) {
    while (waiting.length && fits()) {
      const next = must(waiting.shift(), "the next job");
      // oxlint-disable-next-line no-loop-func, promise/always-return -- each run adds its cost to the one total the loop reads, and only marks itself as over
      const job: Promise<void> = run(next).then((cost) => {
        spent += cost;
        underway.delete(job);
      });
      underway.add(job);
    }
    if (underway.size === 0) {
      return;
    }
    // oxlint-disable-next-line no-await-in-loop -- the next run starts only when one under way has ended: that is the limit
    await Promise.race(underway);
  }
};
