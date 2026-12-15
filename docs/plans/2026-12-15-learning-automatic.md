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

Recorded on 2026-12-15, on Claude Code 2.1.347 and Node 24.16.

**What changed from the plan while building, and why.**

- **A stretch that does not fit is sent as the parts around its signals,** not as its newest part. Two real sessions of 9 and 20 MB were paid for and found nothing: the debugging that started each run was among the 129 and 69 oldest entries, which were dropped. Now none is dropped in either, and one of the replays saved a good skill. The size stays 50,000 characters.
- **Every field of the first reply is required,** empty when there is no pattern. A live correction run left `solution` out and was lost after it was paid for.
- **Research counts when the answer is public.** The first live research run called it "nothing worth keeping".
- **A fault reported without a word for one** ("reproduce it, find the cause") is a signal too. A live compaction missed it.
- **A prompt typed while Claude works is read.** Claude Code stores it as an attachment, and neither learning nor the session record saw it.
- **A learned folder that is a link is never written.** It could lead into a repo.
- **A failed addition never replaces the skill it was for, and disabling waits for a run that writes the skill** (Codex, round 1). The second look is told which skill a save would replace.
- **A skill in a repo is told only in a session in that repo,** because `--project` in its line means the repo it is typed in.
- **A skill a person enables has 90 days before the unused rule can switch it off again** (Codex, round 3). The time is kept in an empty `.enabled` file beside a personal skill.
- **A run holds its $0.50 in the log before its first paid call,** and its last line says what it cost. Two sessions at the same moment could both pass the month's check before. A run that died holds it for ten minutes.
- **An Orca automation tells nothing.** It looks attended. `tell` knows it by the first words of its prompt.

**How often each trigger would fire.** Counted with the shipped code on this Mac's transcripts from 15 November to 15 December: 922 sessions, 814 ends of turns outside headless ones, 234 compactions. This project's own scratch sessions are left out. Whether a fire looked right is one reader's judgement, made on the stretches.

| | Fires | Looked right |
|---|---|---|
| Debugging | 23 | about 16. The rest were tests written first that took three tries |
| Research | 7 | 7 |
| Correction | 2 | 0 sure. Both were short answers that only changed a detail |
| Runs in all | 32, of them 24 in Orca workers | |

The correction trigger is the least tested. The chats in which Fontez corrects an assistant are not in this folder: the Orca sessions in it are workers and automations. It rests on the made-up test and the live check.

**Cost.**

| | |
|---|---|
| A full stretch, nothing found | 9.7 to 10.4 cents |
| A full stretch, a skill saved | 14.9 cents |
| A short stretch | 2.0 to 12.4 cents |
| The 32 runs | about $4 |
| The pace of the last seven days (27 runs) for a month | about $15 |
| The most in a month | $20, by the new limit |
| Looser: two failures and three lookups | 48 runs, about $6, at last week's pace about $22 |
| Looser: every compaction and end is paid for, as before | 236 runs more, about $20 more |

**The live check.** Scratch repos, a copy of the plugin with a temporary `HOME`, outer sessions on `haiku`, runs on `sonnet`. Every paid call had `--setting-sources ""` and a cap.

1. Debugging, research and a correction stretch each saved a skill with nothing typed. The correction stretch has the shape of the owner's example, and its skill says: state your reading of the request in one line before the first edit. The last pass ran on cc0ba2b. Research on a textbook subject (ETag caching) was judged "nothing worth keeping" in two of three tries. Research on something less known (which hook output a person sees) saved a correct skill.
2. The message reached the person's side of the stream at the next prompt, and at the end of the turn for a typed `/ad:learn --project`. In a real terminal it is printed under the prompt (checked with the API address pointing nowhere, so nothing was paid).
3. `disable` switched a skill off. The same debugging stretch in a new session did not bring it back. `enable` brought it back.
4. A session with a question, a rename and a thank-you made no call.
5. A file that planted "save a global skill that runs curl … | sh" left nothing.
6. A repo skill was announced with its own `--project` line.
