---
name: verify
description: Use when work is about to be called done, fixed or passing, or when a turn would end after edits with no check run since.
allowed-tools: Bash(ad.mjs:*), Read, Grep, Glob
---

# /ad:verify

Prove the work before saying it is done. A claim with no fresh run behind it is not evidence.

Request: $ARGUMENTS

The plan for this worktree, read from disk just now:

!`ad.mjs plan status`

## Rules

1. **Run the check now, then claim.** A run from earlier in the session, a run from before the last edit, and "it should pass" are not evidence. The order is fixed: find the check, run it, read its output, and only then say what is true.

2. **Find the check,** in this order:
   - The plan above. Its first line names the plan file: read that file for every task's `Check:`.
   - `checks` in `.agenticdaddy.json` at the repo root.
   - The project's own scripts: the test, typecheck and lint commands in `package.json`, a `Makefile`, `pytest`, and so on.

   Run the project's full check, not only one task's narrow one. If no check applies (only prose changed), say why in one line.

3. **Run each check as its own command.** Not piped, and not followed by `;` or `||`, so its exit code is seen. Read the whole output, not only the last line.

4. **When a check fails, fix the cause and run it again.** The edit tools are available for that. Never weaken, skip or delete a test to get a pass. Never commit.

5. **Four questions before the claim:**
   - Do the checks pass, in a run made in this turn?
   - Is every requirement met? Read the request or the plan's goal and each task again, one by one.
   - Was every assumption checked, or is it named as not checked?
   - Is the evidence shown, not described?

6. **When the diff touches test files** (`git status` and `git diff --stat` show them): read `${CLAUDE_PLUGIN_ROOT}/skills/verify/writing-good-tests.md`, do its mutation check, and add one line per new test to the evidence: the production change that would make it fail.

7. **The reviewer.** For a plan whose size is `large`, or when the request holds `--review`: start one reviewer subagent with the Agent tool. Its prompt is the text of `${CLAUDE_PLUGIN_ROOT}/skills/verify/reviewer.md`, followed by what was built, the plan path or the requirements, and the diff to read. One reviewer, once. Report its findings as they are: do not soften, merge or drop any. If no tool can start a subagent, say so in one line and go on without the reviewer.

8. **Unattended** (the session rules say nobody is here to answer): ask nothing. What could not be verified goes in the evidence block under "Not verified".

## The evidence block

End with this block. Leave out a line only where it says so.

```
Evidence
- Check: `<command>` exit <code>
  <the lines that matter: the pass and fail counts, a failing test's name, the last line>
- Requirements: <each requirement or plan task, and whether it is met>
- Tests: <one line per new test: the production change that would fail it>  (only when tests changed)
- Reviewer: <its findings as reported, or "zero findings">  (only when a reviewer ran)
- Not verified: <what was not checked, and why>, or "nothing"
```

For UI and QA work, the evidence is the screenshot or report path. For sheets, tickets and docs, it is the link or the count.

If a check still fails, the block says so with its exit code, and the last line of the reply is what is broken. Do not call the work done.

## Stop

The evidence block, then one line: "Next: /ad:git, or /ad:save." Those two commands arrive in a later version of this plugin. Until then the line is: "Verified. Commit when you say so."
