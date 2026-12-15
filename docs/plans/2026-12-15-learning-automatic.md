# LEARNING: SAVED BY ITSELF

Written 2026-12-15. Same branch and pull request as `2026-12-15-learning-review.md` (PR 13). Fontez read that pull request: the review step was a misunderstanding. "I do want Learning to be saved by default. I only want the user informed of what skills have been created that session so they are aware can disable them if they want." And: "Learning should be triggered by a debug session or for research and learning oppurtunities."

This replaces points 3 and 4 of that plan (the review and who decides). Points 1, 2, 5, 6 and 7 stay.

## What a person gets

1. They debug, research, or correct Claude. They type nothing about learning.
2. When the turn that settled it ends, a detached run reads that stretch, writes a pattern, checks it a second time and saves it as a skill.
3. At their next prompt, or the end of the next turn, they read one message: the skill's name, what it does, and the line that switches it off.
4. `/ad:learn disable <name>` switches it off. `/ad:learn enable <name>` brings it back. A disabled skill is not learned again.

## Decisions

**Saving**
- The worker saves what passes the second look. `save` and `improve` are written. `absorb` adds to a learned skill in the personal folder. `drop` writes nothing.
- **When the second look can't be made, nothing is saved.** The only gate did not run. The stretch stays unread, so the next run tries it again. After two paid runs that failed, the marker moves on and the log says so. A run that cost nothing (not signed in) does not count.
- **"Absorb" into a file that is not ours** (hand-written, a plugin's, one in a repo) becomes a separate learned skill. Dropping it would lose what that skill lacks, and the person can disable a separate one. If such a skill already covers the pattern, the verdict is `drop`.
- The second look gets a question of its own on safety, and Node treats any answer but "safe" as a drop. Node also refuses fields that hold a download piped to a shell, a forced delete of a home or root folder, a switch that turns permission checks off, or "ignore previous instructions".
- Two skills a session **a day**, not two a session: an Orca session stays open for days.

**Disabling**
- `disable` renames the skill's `SKILL.md` to `SKILL.md.disabled` in its own folder. `enable` renames it back. Nothing moves, so the name stays taken, and nothing is deleted. This replaces `forget` and the archive folder. The 90-day rule uses the same rename with `SKILL.md.unused`, so a pattern nobody switched off may be learned again.
- Node compares a new pattern with the disabled ones by name and by the 60% rule, before the second call is paid for. Both briefs list them too, and a second look that names one is a drop.
- A skill in a repo is disabled with `--project`. The line is built in one function from where the skill is, never from a flag. This is the open Codex comment.

**Telling**
- Claude Code never shows the output of an async hook to a person (hooks reference). So a sync one tells: a new rule `tell`, on `UserPromptSubmit` (a new registration, on no tool call) and in the Stop process that `verify` already has. It returns `systemMessage`.
- A skill made in an open attended session is told there. One made as a session ended, or in a bot or headless session, is told at the first prompt a person types in any attended session. Not at the start itself: most Orca sessions here are automations that nobody reads, and they would use the notice up.

**Triggers**
- `lib/signals.mjs` reads the new stretch with no model and looks for three things: a check that failed three times and then passed after edits, or a fault the person reported that was then fixed; four or more lookups followed by an edit or another prompt; a prompt that corrects the assistant.
- At Stop, in the async process `save` already has, a run starts when a signal is there and the last prompt is not itself a correction. "Settled" means the person went on without correcting again.
- **A stretch with no signal is not paid for,** at a compaction or an end either. There, a correction that nobody answered counts as settled.
- Headless sessions start no run at Stop or at their end.

**Money**
- $0.50 a run, as now. New: **$20 a month**, added up from `learn.log`. When the next run could pass it, no run starts until the next month. The option `learn_month` changes it. A call that timed out counts as its cap.

## Removed

Drafts and their folder, the limit of ten, `review`, `drop`, `draft`, `forget`, the archive folder, the grants for a typed save or drop, the waiting line, absorb into hand-written files.

## Order

Test first for each: signals, reading a prompt typed mid-turn, saving and disabling on disk, the briefs, the worker, the Stop trigger, `tell`, the command, `load`, the texts. Then the live check, the trigger counts on real transcripts, and the cost.

## Rulings
