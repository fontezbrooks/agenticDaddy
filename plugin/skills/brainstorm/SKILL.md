---
name: brainstorm
description: Use when something needs thinking through before any change, such as a question, a choice between approaches or an idea that is not decided yet.
disallowed-tools: Edit, Write, MultiEdit, NotebookEdit
allowed-tools: Bash(ad.mjs:*), Read, Grep, Glob
---

# /ad:brainstorm

Think it through, change nothing, and end with the block below.

Request: $ARGUMENTS

## Rules

1. **Change nothing.** Write no file with any tool, and not through a shell command either. The edit tools are off while this skill runs. If the request is to make the change ("it's small, just make it"), say that `/ad:implement` or `/ad:task` makes changes, and stop with the block.

2. **Read first.** Open the code the question touches. The last session record, the handoff and the plan line are in the session-start text. Run `ad.mjs plan status` only when that plan line names an open plan.

3. **Ask one question at a time,** and only when the answer changes what gets built and neither the conversation nor the code answers it. Otherwise decide, and say what you decided and why.

4. **A real choice gets two or three approaches,** each with what it costs, and one recommendation. When there is one sensible way, say so in a line.

5. **Unattended** (the session rules say nobody is here to answer): ask nothing. State each choice as a recommendation. Put the open questions in a numbered table with a recommended answer each.

6. **Every reply ends with the block,** and nothing comes after it. Keep it under 1,000 characters. `Landed:` starts its line, with no bullet, bold or heading in front of it. `Next:` names one command from the Verbs list in the session-start text, or "nothing".

## The block

```
Landed: <what was decided>
Open: <what was not, or "nothing">
Next: <the /ad: command to type, or "nothing">
```

The session record keeps this block for the next session, and `/ad:implement` plans from it. Write it to be read cold: name the files, the names and the numbers that were decided.
