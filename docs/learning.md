# Learning

The plugin turns what a session found into a skill, and saves it by itself. You type nothing and approve nothing. You get a message with each new skill, and one line switches it off. A new version of a learned skill is the exception when the option `loops` names `skill` and the profile is not `observe`: it waits for `/ad:proposal keep` (see [The skill loop](#the-skill-loop)).

```
agenticDaddy learned from this session.
New skill learned-node-test-directory: Use when npm test fails before any test runs with "Cannot find module". Pass a quoted glob.
  To switch it off: /ad:learn disable learned-node-test-directory
```

**What starts it.** At the end of a turn, Node looks at the part of the session learning has not read, with no model and in the background. A run starts when it finds one of these:

- **Debugging:** a check that failed three times and passed after an edit, or a fault you reported that was then fixed.
- **Research:** four or more lookups (web, library docs, a research agent) and then an edit or your next prompt.
- **A correction:** you told Claude it understood or did something wrong, and then went on without correcting it again.

A compaction and the end of a session look once more, for what had not settled. A stretch with none of these costs nothing. A one-shot `claude -p` run is learned from only when it compacts.

**What a run is.** One or two `claude -p` calls with no tools, no MCP servers and none of your settings.

1. The first call reads the stretch: what you typed, what Claude said, every tool call and what it returned. Keys, tokens and passwords are masked before anything is cut. When there is no pattern, it ends here.
2. The second call is the check. Node finds the closest skills and memories you have. The call says whether the pattern is safe, reusable and specific, and picks one: **save**, **improve** (it rewrites the weak parts, then it is saved), **absorb** (it is added to a learned skill) or **drop**.

If the second call can't be made, nothing is saved. The stretch is tried once more, and then left.

**What keeps a bad skill out.** Nobody looks before a save, and a session holds text from web pages and tools. So Node refuses a skill that pipes a download into a shell, deletes your home folder, turns permission checks off or says to ignore instructions, and one the second call does not call safe. A run writes only learned skills in `~/.claude/skills/learned-<name>/`. It never changes a skill you wrote, a plugin's, or any file in a repo.

**Your commands.**

```
/ad:learn list                 every learned skill: new, disabled, how often used, and the month's cost
/ad:learn disable <name>       switch one off
/ad:learn enable <name>        switch it on again
/ad:learn                      learn from this session now
/ad:learn --project            the same, saved in this repo's .claude/skills/
```

A disabled skill keeps its file, renamed to `SKILL.md.disabled`, and a pattern like it is not learned again. A skill in a repo is disabled with `--project`, and the message you get already has the right line. A file in a repo can be committed and pushed, and then others see it, so only a command you type puts one there or changes it.

**When you are told.** In the session that learned it, at your next prompt or the end of the next turn. When that session has ended, at the first prompt you type in any session. Each skill once.

**What it costs.** Each run is paid on your login and capped at $0.50. Measured on 2026-12-15 with the `sonnet` alias: 2 to 12 cents for a short stretch, 10 cents for a full one that finds nothing, 15 cents for a full one that saves a skill. On a month of real sessions 32 runs would have started, about $4. At the pace of the busiest week it is about $15. **Learning stops for the rest of a calendar month before it passes $20.** The option `learn_month`, or `AGENTICDADDY_LEARN_MONTH`, changes that limit. A run that is still going counts as $0.50, so sessions that learn at the same moment stay under it together.

**What is left out.** At most 50,000 characters go to the first call. Of a longer stretch, long tool output is cut first. When that is not enough, only the parts around the signals are sent. `learn.log` says how much was left out each time. Never included: the model's thinking, images, hook output, attachments and what a sub-agent did. The option `learn_digest` (20,000 to 180,000) changes the size, and `learn_model` the model.

**Limits.** One pattern a run, two skills a session in 24 hours. A better version of a learned skill replaces it, and the old one stays beside it as `SKILL.md.prev`; with the skill loop on, it waits as a proposal instead. A skill not used for 90 days is switched off (`SKILL.md.unused`), and `enable` brings it back for at least 90 more. Nothing is deleted. If a secret ever reaches a learned skill, delete its folder by hand.

**To turn it off.** Set `AGENTICDADDY_DISABLED=learn` for one run, or add `learn` to the plugin option `disabled`. Then no run starts and nothing is spent. Each run writes one line to `~/.claude/agenticdaddy/learn.log`: the time, the signal, the result, the skill's name, the cost and what was left out. A run that will cost something writes a `started` line first. It never holds text from the session.

## The skill loop

It is off until the option `loops` (or `AGENTICDADDY_LOOPS`) names `skill`, and it stays off in the profile `observe`. Then:

- A new skill from debugging, research or a correction saves by itself, as above.
- A new version of a learned skill, and an addition to one (**absorb**), does not replace it. It becomes a proposal in `~/.claude/agenticdaddy/proposals/`, and its gate checks it: the guardrails above, the form of a skill, and a line of the ledger from that session as its evidence. A proposal that fails the gate is closed, and nothing is spent on a rewrite.
- A trigger of the skill loop starts a run too: a plan task that needed three or more `ad.ts done` runs, a root cause found after two failed fixes, review threads or a failing CI check and the commit that fixed them. Each piece of evidence starts one run at most, and its draft always waits as a proposal, also when it is a new skill. These runs share at most $5 a month of the $20.
- You are told once, at your next prompt or the end of a turn: `Proposal <id> waits`, with the lines to see, keep and reject it. `/ad:proposal keep <id>` writes it only when you typed it, and `/ad:proposal revert <id>` puts back the exact bytes it replaced.

## The lens loop

The six lenses of the `spec` roster of `/ad:panel` each have a loop that may propose one lesson for that lens. The business roster keeps the record only. It is off until the option `loops` (or `AGENTICDADDY_LOOPS`) names `lens`, and it stays off in the profile `observe`; then a due lens writes one line to `~/.claude/agenticdaddy/observe.jsonl` and nothing runs. `ad.ts panel loops` shows where each lens stands.

- **When a lens is due.** 20 of its findings since its current version have a known outcome (picked, not picked, applied or left), from at least five panel runs on at least three documents. At most one proposal a lens in 30 days, and none in the 60 days after a revert. The worker for a due lens starts at most once a day, so one that stopped before it paid (no baseline yet, five proposals waiting) tries again the next day; a draft is paid for at most once in 30 days, also when it wrote no proposal.
- **The draft.** One tool-less run reads the lens's question, its lessons and its own findings with what became of each, masked and marked as data. It may add, replace or remove one lesson of at most 300 characters and must name at least three findings. Nothing is paid for a draft that could not be used: while five proposals wait, while the ledger holds its outcomes from fewer than five runs on three documents, or while the lens's baseline numbers are not on record (`ad.ts panel baseline <lens>`). A lessons file holds at most six lessons in 1,200 characters, under a version line.
- **The gate.** Check 4 runs the lens alone, with the proposed lessons, once on each planted document of its roster (three paid calls), counts what it finds against the approved fault lists, and fails it when it finds fewer of its own faults than its baseline or current version, more on clean passages or of other lenses' faults, or no longer finds the trap for agreement. A lesson that shares more than 30% of its words with another lens fails first, before anything is paid. The numbers of the current version are worked out once and kept beside the baseline in `panel/<lens>/numbers.json`. A proposal that fails is closed with no rewrite.
- **Keep and probation.** It waits for `/ad:proposal keep <id>`, which writes `panel/<lens>/lessons.md`; `/ad:panel` reads the kept lessons with `ad.ts panel lessons`. The next 20 findings with a known outcome are counted against the 20 before the keep. When the share picked or applied falls by a fifth or more (never this alone for Architecture), or the share of serious findings or the findings a run rise by a fifth or more, the loop writes the lessons before back, every byte, and says so in the ledger and the observe log. A revert that stopped half way is finished the next time the worker runs. Lessons you changed by hand since the keep are left as they are.
- **What it costs.** A draft is one call, at most $0.10, and a gate try three, at most $0.30, plus three once a version to work out its numbers. Each paid run writes a `started` line and an end line with `"loop": "lens"` and its `part` (`draft`, `gate` or `numbers`) to `learn.log`. They count against the $20 a month, and with the skill loop they share at most $5 a month of it.

The ledger in `~/.claude/agenticdaddy/outcomes/` counts each proposal written, kept, rejected and reverted, and each paid run with its cost and the month's limit.
