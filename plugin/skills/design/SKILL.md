---
name: design
description: Use when large work needs a design doc before a plan, or when a design doc should be written or revised.
allowed-tools: Bash(ad.ts:*), Read, Grep, Glob
---

# /ad:design

Write a design doc, and nothing else. No code, no plan, no commit.

Request: $ARGUMENTS

## Rules

1. **Docs only.** The only file this skill writes or changes is the design doc. The panel's record outside the repo gets a line from `ad.ts panel pick` (rule 8). No code, no tests, no config. The edit tools stay on because the doc is written and revised with them: use them for nothing else.

2. **The subject.** The words after the command. With no words, it is what this conversation decided, or the "Landed" block in the last session record, which is in the session-start text. If neither holds a decision, say so and name `/ad:brainstorm`.

3. **Where.** Read `.agenticdaddy.json` at the repo root. The folder is its `designDir`, else `docs/design/`. The file is `YYYY-MM-DD-<topic>-design.md`, with today's date. When the request is to revise a doc that exists, change that file. Do not write a second one.

4. **Read the code before writing.** A design that names a file or a function has opened it. Say how the relevant parts work today before saying what changes.

5. **Sections,** in this order:
   - Goal
   - Non-goals
   - Approaches considered, with what each costs, and a recommendation
   - The design
   - Testing
   - Open questions, each with a recommended answer

   A design records decisions and their reasons. It holds no task list: that is the plan's job.

6. **Unattended** (the session rules say nobody is here to answer): ask nothing. Every choice is a recommendation, and every open question has a recommended answer.

7. **Never commit,** push or open a PR. Do not stage the doc.

8. **Changes picked from a panel run.** Typed as `/ad:design <path> with changes 1 and 3`, or `with changes none`, the pick is recorded already. When the person named them in other words, pass the numbers on before you revise: `ad.ts panel pick '<path>' 1 3`, or `ad.ts panel pick '<path>' none`.

## Stop

The path of the doc, then the first line below and one of the other two, each with the doc's path filled in, and end the turn:

- "A bare /ad:git does not stage this doc. To commit it, name it: /ad:git <path>."
- For large work (a new subsystem, several sessions, or more than one repo): "Next: /ad:panel <path> for a review first, or /ad:plan. Pass the doc with --design."
- Otherwise: "Next: /ad:plan. Pass the doc with --design."
