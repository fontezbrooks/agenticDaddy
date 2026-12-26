# Expert panel

`/ad:panel` reviews one document before you build on it: a spec, a design doc, a plan or a product note. It changes nothing in your repo or in the document. It keeps a record of each run in `~/.claude/agenticdaddy/panel/`.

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

**What it keeps.** Before it prints, the panel hands its table and change list to `ad.ts panel record`. That command refuses a quote that is not on one line of the document, word for word, and then writes the run to `~/.claude/agenticdaddy/panel/runs/<date>-<document>-<number>.json` and each finding to `~/.claude/agenticdaddy/panel/<lens>/findings.jsonl` of its own lens. Later lines say what became of a finding: picked (you typed its change after `/ad:design`), passed on (you named it in other words; it counts as picked once its line is gone), not picked (`with changes none` included), applied (the document changed and the quoted line is gone) or left (the line is still there). A finding that is none of these is open, and unknown after 30 days. When the same document is reviewed again, `ad.ts panel earlier <path>` shows the panel what each lens found before, as data, and a lens does not raise a third time a line it left twice. Nothing here calls a model or costs anything.

**Lessons of a lens.** A lens of the `spec` roster may carry up to six lessons that sharpen its question, kept in `~/.claude/agenticdaddy/panel/<lens>/lessons.md`. The panel reads them when it starts, with `ad.ts panel lessons`; with none kept, each lens is its row in the roster alone. A lesson comes only from the lens loop, as a proposal that passed its gate on the planted documents and that you kept with `/ad:proposal keep <id>`, and it goes back when its next 20 findings do worse ([more](learning.md#the-lens-loop)).

**What it costs.** One pass in your session: no subagents and no second model. On a 65 KB design doc a run was about $0.50 to $0.70 with Opus 5.5. A one-page note was 9 cents with Sonnet 5.5.
