# Prompt enhancer

When you type a vague or incomplete request, Claude first turns it into a full prompt, shows it to you, and then does the work. You approve nothing.

```
> we need discounts

  (Claude reads the repo, then asks at most three questions in one go, each with a recommended answer)

Enhanced prompt
Goal: Add percent-off discounts to total() in src/price.mjs.
Limits: An optional third argument, a percent. Applied before tax. Calls without it return the same results as now.
Done when: node --test passes, and total(100, 'CA', 10) returns 96.53.
Assumed: A missing discount counts as 0.
Starting on it now.
```

**When it runs.** On what a person types in a session they are in: a terminal, a chat in the Orca app, the Code tab of Claude's desktop app, or the VS Code extension. The JetBrains plugin runs Claude Code in the IDE's terminal, so it counts as a terminal. Not on slash commands, `claude -p`, SDK scripts, the desktop app's scheduled tasks, cloud sessions, Orca workers and automations, messages from other agents, or the plugin's own learning runs. Every rule of this plugin sees the same sessions as attended. An editor that runs Claude Code in another way counts as unattended: set `AGENTICDADDY_KIND=attended` there.

**What it leaves alone.** An answer, "yes", "go on", a small follow-up, or a request that is already clear. Then you see nothing of it. `/ad:brainstorm`, `/ad:design` and `/ad:plan` ask their own questions, and you are not asked twice.

**Questions** come only when the answer changes the result and is not in the conversation or the repo. What Claude decides for you stands on the "Assumed" line.

**What you see in the terminal.** Two lines of the plugin's own: one after you answer, under Claude Code's heading "hook reported a problem" (it is no problem, and the heading can't be changed), and "Stop hook says: The enhanced prompt is shown." after the enhanced prompt.

**What it costs.** No call to a second model. The instructions add about 1,100 tokens once a session and again after a compaction, and about 70 to each later prompt. An enhanced request takes one more step in the session, and an answer such as "yes" adds nothing.

**The files.** `plugin/enhancer/claude.md` is the one in use. `plugin/enhancer/chatgpt.md` is a version for ChatGPT. It is there and unused: nothing in the plugin loads it. Both follow the method of Lyra, by Anand Tyagi (see `NOTICE`).

**To turn it off.** Set `AGENTICDADDY_DISABLED=enhance` for one run, or add `enhance` to the plugin option `disabled`. It is part of the `standard` profile and not of `minimal`. In `observe` it changes nothing and writes one line to `~/.claude/agenticdaddy/observe.jsonl` for each prompt it would have joined, without the prompt's text.
