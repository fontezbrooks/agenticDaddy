// Runs the jobs side by side and never lets the total pass `usd`: each run under way counts as its
// whole cap until it has said what it cost. `run(job)` returns that. Jobs the money does not reach are left.
export async function withinBudget(jobs, { usd, cap, atOnce, run }) {
  const waiting = [...jobs];
  const underway = new Set();
  let spent = 0;
  const fits = () => underway.size < atOnce && spent + (underway.size + 1) * cap <= usd + 1e-9;
  while (waiting.length || underway.size) {
    while (waiting.length && fits()) {
      const job = run(waiting.shift()).then((cost) => {
        spent += cost;
        underway.delete(job);
      });
      underway.add(job);
    }
    if (underway.size === 0) return;
    await Promise.race(underway);
  }
}
