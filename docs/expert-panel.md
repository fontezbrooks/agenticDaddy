# Expert panel

`/ad:panel` reviews one document before you build on it: a spec, a design doc, a plan or a product note. It changes nothing.

```
/ad:panel docs/design/2026-12-20-export-design.md     findings and one change list
/ad:panel pricing.md business                         the business roster
/ad:panel discussion                                  the lenses also answer each other
/ad:panel socratic                                    questions only
```

With no path it takes the newest design doc or this worktree's plan, whichever is newer. `/ad:design` offers the panel after a design doc for large work.

**The lenses.** Four or five are picked to fit the document.

- `spec`: requirements, examples, testing, architecture, failure, simplicity.
- `business`: disruption, competition, customer, risk, systems, plain message.

**What you get.** A table of at most ten findings, most serious first. Each has the line quoted word for word, why it matters and a concrete fix. Then one change list. You pick the changes, and `/ad:design <path> with changes 1 and 3` makes them in a design doc. Two runs on the same document share most findings, not all.

**What it costs.** One pass in your session: no subagents and no second model. On a 65 KB design doc a run was about $0.50 to $0.70 with Opus 5.5. A one-page note was 9 cents with Sonnet 5.5.
