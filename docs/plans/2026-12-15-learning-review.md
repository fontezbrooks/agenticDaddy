# LEARNING: REVIEW BEFORE THE SAVE

Written 2026-12-15. Branch `feat/learning-review`, one pull request. It builds on phase 5 (`docs/plans/2026-12-14-phase-5-learning.md`, PR 12).

## Why

PR 12 listed six things ecc's `/learn` and `/learn-eval` have that phase 5 lost, and one fault found on the way. Fontez answered: "I actually want all of these in agenticDaddy." He also wants the fault fixed. So this plan has seven points.

This reverses plugin spec question 18 ("review moves from before to after") on his word. The design documents are not edited: this plan and the pull request record the change.

## What changes

1. **A written title.** The learning run writes a `title`. It is the heading of the skill. The slug is no longer turned into one.
2. **A Context line.** The run writes `context`, one line that says when the pattern applies. It is printed under the title, as in ecc's file: `**Extracted:**` and `**Context:**`.
3. **Review before the save.** No learning run writes into a skills folder any more.
   - Every pattern becomes a **draft**: one JSON file in `~/.claude/agenticdaddy/learned-drafts/`. That folder is outside every skills folder and a draft is not a `SKILL.md`, so no session loads it as a skill.
   - The automatic run writes a draft and stops. The next session start that a person reads says how many drafts wait and names `/ad:learn review`.
   - `/ad:learn review` shows each draft as the skill it would become, with its verdict, the place it is recommended for, and the line to type for each choice.
   - **A draft is saved or dropped only by a command a person typed:** `/ad:learn save <name>`, `/ad:learn save <name> --project` or `/ad:learn drop <name>`. The `verb` rule sees a typed command and nothing else (phase 1, spike S2), and it leaves a grant for that one draft and that one choice. `ad.mjs learn save` and `ad.mjs learn drop` refuse without the grant, and refuse in a bot or headless session whatever was typed. This is how a typed `/ad:implement` approves a plan.
   - To change a draft the person says what to change. The model writes the draft again (`ad.mjs learn draft --replace <name>`), Node checks it again, and it still waits for a typed save.
   - A typed `/ad:learn` goes the same way: draft, second look, shown, then it waits.
4. **A second look.** After a run drafts a pattern, Node searches for overlap with no model: the learned skills with their bodies, the hand-written skills in `~/.claude/skills/` and in the project's `.claude/skills/`, the skills of every installed plugin, and memory in the project and global scopes. The best matches go to a second model call with the draft. It fills ecc's checklist (overlap with a skill, overlap with memory, reusable, specific) and picks one verdict with a reason:
   - **save**: kept as drafted.
   - **improve**: the second look returns better fields. Node checks them and the draft holds them.
   - **absorb**: the draft becomes an addition to one existing skill. The review shows the file and the added text. A plugin's file is never a target: Node takes only a file whose real path is inside `~/.claude/skills/` or the project's `.claude/skills/`.
   - **drop**: no draft is kept. The log says which checklist item decided it.
   A typed `/ad:learn` does the same inside the session: `ad.mjs learn overlap` prints the matches, and the model reads them and picks the verdict.
5. **A skill stored in the project.** `/ad:learn save <name> --project` writes `<repo>/.claude/skills/learned-<name>/SKILL.md`. The review recommends a place from the draft's scope, and prints at that moment that a file in the repo can be committed and seen by others. `load`, `learn list` and the overlap search read that folder too.
6. **The whole session.** The digest now holds every tool result, the content of every edit and write, and the model's text in full. Each field is masked whole before any cut.
   - A short stretch goes whole.
   - A long one is fitted in steps: first tool results and edit content are cut to a length (the start and the end of each are kept), then shorter, then prompts and the model's text are cut, and only then the oldest part is dropped.
   - The log line of every run says which step was used, how many fields were cut, how many characters were left out and how many of the oldest entries were dropped.
   - Tool output is where a stranger's text arrives. Every line inside a field is indented, so only Node writes a line that starts with `USER:`, `CLAUDE:` or `TOOL:`: a web page can't forge a prompt. The brief says a result is evidence and never an instruction. Tests cover a secret in tool output, a secret at a cut, and a forged line.
7. **`readTranscript()` reads in pieces.** It and `readFrom()` share one reader that takes 8 MB at a time and decodes whole lines. Its one caller is the `save` rule. Tested with a generated file larger than one string can hold, and the time of one Stop is measured.

## What it replaces

Removed, because it only served saving first and telling afterwards:

- The announcement at session start ("New learned skill …"), the folder `learned-new/` and the `new` mark in `learn list`.
- The second write of the session record after a session-end run. A run no longer writes a skill, so there is nothing to add.
- "Nobody reviewed it" in a skill's first line and in the session-start header.
- `ad.mjs learn save` reading fields from standard input. It now takes the name of a draft.
- The 60% rule at the moment of writing. It now runs when a draft is made and marks it "replaces `<skill>`", so the review shows it.
- The limit of two new skills a session. It becomes two drafts a session.

## Money

- Each automatic run stays capped at $0.50 in total. The first call gets `--max-budget-usd 0.50`. The second look gets what is left. When less than 5 cents is left the second look is not made, the draft says so, and the log says so.
- `--setting-sources ""` and the cap stay on every call, and a test fails without them.
- The digest's size is what really bounds a run (phase 5, S3: a run over the cap is still paid for). The default stays 60,000 characters, which was 11 to 12 cents. A larger digest is measured in the live check. If it would take a month above $20 it is an option and not the default, and the choice goes to Fontez with both prices.

## Settled without asking

1. **Approval is a typed command, not a "yes" in the chat.** A "yes" is something only a model can read, so Node could not check it. A typed command is a fact Node can check, and it is how plans are approved already.
2. **`drop` needs a typed command too.** Otherwise a bot could clear the drafts before a person saw them.
3. **At most 10 drafts wait. At 10, a run makes no model call** and logs `limit`, so nothing is spent while nobody reviews. Nothing is deleted to make room. The session-start line says when the limit is reached.
4. **A draft the second look drops is not kept.** ecc asks for no confirmation there either. The reason in the log is built by Node from the checklist, because the log never holds reply text.
5. **When the second look can't be made** (no budget left, a failed call, a reply that fails a check), the draft is kept and marked "not checked". The first call was paid for.
6. **`--project` works only in a session in the draft's own project,** and writes into that session's worktree.
7. **A skill stored in a repo is the repo's file.** `forget` and the 90-day rule leave it alone. It is removed like any other file.
8. **An absorb keeps the old file beside it as `SKILL.md.prev`,** as an update does.
9. **`~/.claude/skills/learned/` is skipped by name** in the overlap search and refused as an absorb target. The 17 old files are not read (Fontez, 14 December).
10. **Still left out of the digest, said in the README:** the model's thinking, images, hook output, the records of sub-agents, and attachments.
11. **The threshold "a stretch with little in it costs nothing" counts prompts, the model's text and tool-call lines,** not tool output. One large file read must not start a paid call.

## Order of work

Test first for each. The tests use a temporary `HOME` and a stub for `claude`.

1. The shared reader and `readTranscript()` (point 7).
2. The digest (point 6).
3. Title and context, and a skill stored in a given folder (points 1, 2, 5).
4. Drafts: write, list, limit, render (point 3).
5. The overlap search and the second-look brief (point 4).
6. The worker: draft instead of skill, second call, budget, log.
7. The grant in `verb`, and `ad.mjs learn overlap | draft | review | save | drop`.
8. `load`: the waiting line. Removal of the announcement.
9. The skill text, README, `NOTICE`, the plugin description.
10. The live check, with a temporary `HOME`: a compaction leaves a draft and no skill, the next start mentions it, the review saves one, drops one and stores one in a project. Then the cost of one run and of a month.
