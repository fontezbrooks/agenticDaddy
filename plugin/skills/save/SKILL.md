---
name: save
description: Use when a person types it to write down where the work stands, before a /clear or a break. Only a person starts it. It changes no code.
disable-model-invocation: true
disallowed-tools: Edit, Write, MultiEdit, NotebookEdit
allowed-tools: Bash(ad.mjs:*)
---

# /ad:save

Write down where the work stands, so a session that knows nothing can go on from it. The text goes into this session's record and becomes the handoff of this branch, which the next session on it prints.

The person's notes: $ARGUMENTS

What this session changed, read from its state and from git just now:

!`ad.mjs changed`

## Rules

1. **Change nothing.** No edit, no commit, no check run. This command only writes down where the work stands.

2. **Write the summary:** five to ten lines, to be read cold by a session that knows nothing about this one. Use these labels, and leave one out when it has nothing:
   - `Done:` what was finished.
   - `Decided:` what was decided, and why in a few words. What a brainstorm landed on goes here, in its own words.
   - `Next:` the next step.
   - `Open:` what is not finished, not decided or not checked.

   Name the files, the branch, the plan and the numbers. "Fixed the bug" tells the next session nothing.

3. **The person's notes go in last, under `Notes:`, word for word.** They are the words after the command, printed above. Never drop, shorten or reword them. With no words after the command, leave `Notes:` out.

4. **From the text printed above:**
   - "Changed this session" lists files: `Open:` says they are not committed, and names up to ten of them.
   - "Unverified" is printed: `Open:` says the edits are unchecked.

5. **Send the whole text to `ad.mjs note --save` on standard input,** in a heredoc with a quoted end word, so that nothing in the text is expanded:

   ```
   ad.mjs note --save <<'AD_SAVE'
   Done: ...
   Next: ...
   Notes: ...
   AD_SAVE
   ```

   The limit is 1,000 characters for the summary and the notes together.

6. **If it exits 1, read why.**
   - Over the limit: shorten the summary, never the notes, and run it again.
   - The notes alone are too long: keep the long part with `ad.mjs remember`, and name that note under `Notes:`.
   - The handoff was not written: the summary is still in the session record. Say so, with the reason.

7. **If the stop is then blocked because edits are unchecked:** do not run a check and do not change code. Say in one line that the edits are unchecked, and end again with "Saved. Safe to /clear."

## Where the handoff is kept

In a repo that has a `.serena/` folder, the handoff is the file `.serena/memories/ad/handoff/<branch>.md`, one for each branch, and each note is a file under `.serena/memories/ad/notes/`. They show in `git status` as untracked files. `/ad:git` never stages them. To hide them, the person adds the line `.serena/memories/ad/` to the repo's `.gitignore`, or to `.git/info/exclude` to keep the line out of the repo. Say this only when the person asks about those files.

## Stop

The line the command printed, then: "Saved. Safe to /clear."

If the handoff was not written, say that instead, with the reason.
