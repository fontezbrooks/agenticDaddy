# agenticDaddy
My Personal Agentic Framework and Harness 

## Memory files in a repo

`/ad:save` writes a handoff, and `ad.mjs remember` keeps a note. Both are Markdown files in Serena's memory folders, so Serena's own tools read them too.

In a repo that has a `.serena/` folder they are files inside the repo: `.serena/memories/ad/handoff.md` and `.serena/memories/ad/notes/<name>.md`. They show in `git status` as untracked files. The plugin adds no ignore line for them: saving a memory writes nothing inside the `.git` folder. `/ad:git` never stages a memory file.

To hide them, add this line to the repo's `.gitignore`, or to `.git/info/exclude` to keep the line out of the repo:

```
.serena/memories/ad/
```

A repo with no `.serena/` folder gets none. Its memories go to `~/.serena/memories/global/ad/projects/<project>/`.

## Learning

The plugin turns what a session solved into a skill that later sessions can use. Nobody has to type anything.

**When a run happens.** At every compaction, manual or automatic, and at the end of an attended or bot session with five or more typed prompts that learning has not read. A one-shot `claude -p` run is not learned from when it ends. A run reads only the part of the transcript it has not read before, and it starts after the hook has returned, so it never holds up a compaction.

**What a run is.** One `claude -p` call with no tools, no MCP servers and none of your settings. It gets the typed prompts, the model's own text and one line per tool call, at most 60,000 characters, with keys, tokens and passwords masked. It never gets what a tool returned. Most runs answer "nothing worth keeping".

**What it costs.** Each run is a paid model call on your login, capped at $0.50. Measured on 2026-12-14 with the `sonnet` alias: 11 to 12 cents for a run with a full digest, and 1 to 4 cents for a short stretch. At 80 to 180 runs a month that is about $8, in a range of $4 to $20. If every run hit the cap, 180 runs would be $90. A run that goes over the cap is still paid for: the cap stops the next request, not the one that went over. The plugin option `learn_model`, or `AGENTICDADDY_LEARN_MODEL`, picks another model.

**Where a skill goes.** `~/.claude/skills/learned-<name>/SKILL.md`. It is saved without asking first. The next session start that a person reads names it, with its path and the command that removes it. Session start also lists up to five learned skills that fit the project. Nobody reviewed a learned skill: it says so in its first line.

**Limits.** One pattern a run, two new skills a session. A better version of a skill replaces it and keeps the old one beside it as `SKILL.md.prev`. A skill that is not used for 90 days is moved to `~/.claude/agenticdaddy/learned-archive/`.

**To see, remove or make one.**

```
/ad:learn list             every learned skill, with its use count
/ad:learn forget <name>    move one to the archive folder
/ad:learn                  learn from this session now
```

Nothing is deleted. To bring a skill back, move its folder from the archive to `~/.claude/skills/`. If a secret ever reaches a learned skill, forget the skill, then delete its folder in the archive by hand.

**To turn it off.** Set `AGENTICDADDY_DISABLED=learn` for one run, or add `learn` to the plugin option `disabled`. Then no run starts and nothing is spent. Each run writes one line to `~/.claude/agenticdaddy/learn.log`: the time, the result, the skill's name and the cost.
