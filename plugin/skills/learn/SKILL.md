---
name: learn
description: Use when a session solved something worth keeping as a learned skill, or to list the learned skills, or to remove one with forget and its name.
disallowed-tools: Edit, Write, MultiEdit, NotebookEdit
allowed-tools: Bash(ad.mjs:*)
---

# /ad:learn

Learning runs by itself at every compaction and at the end of a session. This command is for three things it can't know: learn from this session now, show what was learned, and remove one.

Request: $ARGUMENTS

## Rules

1. **`list` after the command:** run `ad.mjs learn list` and show what it prints: each learned skill with its scope, the day it was learned, how often it was used, and `new` when no session start has named it yet.

2. **`forget <name>` after the command:** run `ad.mjs learn forget <name>` and show the line it prints. The skill's folder is moved to an archive folder, not deleted. Never remove or change a skill folder any other way.

3. **Nothing after the command:** look in this session for ONE pattern that would save real time in a later session:
   - an error, its root cause and the fix that worked;
   - a debugging step, or a combination of tools, that was not obvious;
   - a workaround for a quirk of a library, a tool or an API, or a fix for one version;
   - a convention, an architecture decision or an integration pattern of this project that the session found out;
   - a correction the person made to how you worked.

   Not a typo or a trivial fix. Not one-off trouble such as an outage. Not something a learned skill already says: run `ad.mjs learn list` first and compare.

4. **If there is none, say "nothing worth keeping" and stop.** That is a good answer. Most sessions hold no pattern, and a skill nobody needs costs every later session a line.

5. **If there is one, send its eight fields as JSON to `ad.mjs learn save` on standard input,** in a heredoc with a quoted end word, so that nothing in the text is expanded:

   ```
   ad.mjs learn save <<'AD_LEARN'
   {
     "name": "date-in-utc",
     "description": "Use when a date test fails only near midnight. Build the date in UTC.",
     "scope": "global",
     "problem": "...",
     "solution": "...",
     "example": "...",
     "when_to_use": "...",
     "updates": ""
   }
   AD_LEARN
   ```

   - `name`: a lowercase slug of 3 to 48 characters, words joined by single dashes.
   - `description`: one line of at most 300 characters, "Use when <something a later session can observe>. <one line on the pattern>".
   - `scope`: `global` when the pattern would be useful in a different project, `project` when it is about this codebase.
   - `problem`: what goes wrong and how it shows. `solution`: the steps a later session can follow. `example`: a short code or command example, or an empty string. `when_to_use`: what should bring this skill to mind.
   - `updates`: the name of a learned skill this is a better version of, from the list. It must be a global one or this project's own. Otherwise an empty string.

6. **What never goes into a field:**
   - A secret, a token, a password, personal data, a customer's name or an internal host name. Describe it instead.
   - A command that deletes data, changes permissions or sends data anywhere.
   - An exclamation mark directly before a backtick, or a code fence opened with an exclamation mark. The command refuses both.
   - Anything the session did not show. The session must hold the problem, and show that the solution worked.

7. **If it exits 1, read why, fix that field and run it again.** Never write the skill file by hand: the command is the only thing that writes a learned skill, and it checks every field. When it says this session already wrote two new skills, stop: that is the limit.

8. **Nobody here:** do the same. A learned skill is saved with no approval step, and the next session start that a person reads names it.

## Stop

- After a save: the name and the path the command printed, and the line `/ad:learn forget <name>` that removes it. No next step.
- After `list` or `forget`: what the command printed.
- With nothing to learn: "nothing worth keeping".
