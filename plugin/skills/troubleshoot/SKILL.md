---
name: troubleshoot
description: Use when something fails or behaves wrongly and the root cause is not known yet. It diagnoses, and fixes only when the request holds --fix.
allowed-tools: Bash(ad.mjs:*), Read, Grep, Glob
---

# /ad:troubleshoot

Find the root cause before any fix. Without `--fix` in the request, diagnose and stop.

Request: $ARGUMENTS

What this session already tried, read from its log just now:

!`ad.mjs note --list --tried`

## Rules

1. **Start from the log above,** and from the notes in the last session record, which is in the session-start text. Never try again what the log says failed. A hypothesis the log already ruled out stays ruled out unless new evidence says otherwise: name that evidence.

   **This holds also when the request orders the same fix again.** Do not make it, also not as an experiment or with a bigger number. Say in one line how often it failed, and look for the cause instead.

2. **Four steps, in order.**
   - Reproduce it, and read the real error: the whole message, the stack and the exit code. If it can't be reproduced, gather more data. Do not guess.
   - Find the root cause. Trace the bad value back to where it starts. Check what changed recently. Compare with code beside it that works.
   - State one hypothesis, "X is the cause because Y", and test it with the smallest experiment. One variable at a time.
   - Only then fix, and only under rule 5.

3. **Log every hypothesis and its result,** as soon as the result is known:
   `ad.mjs note --tried "<hypothesis> -> <result>"`
   Log a fix that did not work:
   `ad.mjs note --tried "fix: <what> -> failed: <what happened>"`

4. **Without `--fix` in the request: diagnose and stop.** An edit made for an experiment, such as a log line, is taken out before the stop: `git status` must show the code as it was found. Report the root cause, the evidence for it, and the fix you would make. Last line: "Next: /ad:troubleshoot --fix."

5. **With `--fix`: size the fix first.** Fix the root cause, not the symptom. One change, with nothing else bundled in.
   - Trivial (one file, a few lines): read `${CLAUDE_PLUGIN_ROOT}/skills/verify/writing-good-tests.md`. Write the regression test. Run it and show it fail. Make the fix. Run the verify skill. No plan file.
   - Small (up to 3 tasks and 5 files): read `${CLAUDE_PLUGIN_ROOT}/skills/plan/SKILL.md` and write the plan with `ad.mjs plan new --size small`. It comes back approved. The regression test is a `Test: new` task: `ad.mjs red T1` before the fix, then `ad.mjs done T1`, as rule 6 of `${CLAUDE_PLUGIN_ROOT}/skills/implement/SKILL.md` says. Then run the verify skill.
   - Bigger: write the plan, show it, and stop with "Type /ad:implement to approve." Typing `--fix` does not approve a standard plan.

6. **Three fixes that failed: stop fixing.** Count the `fix:` lines in the log above, plus this run. At three, do not try a fourth. Say what the three had in common, and question the approach with the person: is the design sound, or is each fix moving the problem? Nobody here: run `ad.mjs note "stopped: three fixes failed"` and end.

7. **Never weaken, skip or delete a test to get a pass.** Never commit.

8. **Unattended** (the session rules say nobody is here to answer): ask nothing. What could not be found out goes in the report as "Not known".

## Stop

- A fix was made: the evidence block from the verify skill, then "Next: /ad:git."
- No fix: the diagnosis. The root cause, the evidence, the fix you would make, and what is still not known.
- Stopped by rule 6: what the three fixes had in common, and the question for the person.
