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

The plugin turns what a session solved into a **draft** of a skill. You see the draft, and it becomes a skill only when you type the command that saves it.

**When a run happens.** At every compaction, manual or automatic, and at the end of an attended or bot session with five or more typed prompts that learning has not read. A one-shot `claude -p` run is not learned from when it ends. A run reads only the part of the transcript it has not read before, and it starts after the hook has returned, so it never holds up a compaction.

**What a run is.** One or two `claude -p` calls with no tools, no MCP servers and none of your settings.

1. The first call reads the session: what you typed, what the model said, every tool call with what it was given (the text of an edit too) and what it returned. Keys, tokens and passwords are masked before anything is cut. Most runs answer "nothing worth keeping", and then there is no second call.
2. The second call checks the draft. Node first looks for the closest skills (learned, hand-written, in the repo, from plugins), drafts that wait and memories. The call fills a checklist and picks a verdict: **save**, **improve** (it rewrites the weak fields), **absorb** (the draft becomes an addition to a skill you already have) or **drop** (nothing is kept).

**What is left out.** At most 50,000 characters of a stretch go to the first call. A longer one is fitted in steps: tool results and edit texts are cut first, keeping the start and the end of each, then long prompts and replies, and last the oldest part is dropped. At a full compaction most tool output is cut. The line in `learn.log` says how much was left out each time. Never included: the model's thinking, images, hook output, attachments and what a sub-agent did.

**The review.** Your next session start says how many drafts are waiting.

```
/ad:learn review                     every draft, with its verdict and the lines to type
/ad:learn save <draft>               save it in your personal skills folder
/ad:learn save <draft> --project     save it in this repo
/ad:learn drop <draft>               remove it
/ad:learn                            draft one from this session now
/ad:learn list                       every learned skill, with its use count
/ad:learn forget <name>              move one to the archive folder
```

To change a draft, say what to change. It is shown again before you save it. Only a command you type saves or drops a draft: a "yes" in the chat does not, the model can't do it by itself, and a bot or `claude -p` session is refused whatever was typed. Drafts wait in `~/.claude/agenticdaddy/learned-drafts/`, where no session loads them. At most ten wait. At ten, no run makes a model call until you save or drop some.

**Where a skill goes.** `~/.claude/skills/learned-<name>/SKILL.md`, or with `--project` `.claude/skills/learned-<name>/SKILL.md` in the repo. A file in the repo can be committed and pushed, and then others see it. An absorb adds to the skill the review names and keeps the old file beside it as `SKILL.md.prev`. A plugin's files are never changed. Session start lists up to five learned skills that fit the project.

**What it costs.** Each run is paid on your login and capped at $0.50 for both calls together. Measured on 2026-12-15 with the `sonnet` alias: 13 cents for a full run that makes a draft, about 10 cents for one that finds nothing, and 1 to 6 cents for a short stretch. At 80 to 180 runs a month that is about $11, in a range of $6 to $20. The plugin option `learn_digest`, or `AGENTICDADDY_LEARN_DIGEST`, lets a run read more, up to 180,000 characters: 36 cents a full run, about $28 a month, in a range of $17 to $63. The cap stops the next request, not the one that went over. The option `learn_model`, or `AGENTICDADDY_LEARN_MODEL`, picks another model.

**Limits.** One pattern a run, two automatic drafts a session. A better version of a learned skill replaces it and keeps the old one as `SKILL.md.prev`. A personal learned skill that is not used for 90 days is moved to `~/.claude/agenticdaddy/learned-archive/`. One in a repo is the repo's file: remove it like any other.

Nothing is deleted from your skills. To bring one back, move its folder from the archive to `~/.claude/skills/`. If a secret ever reaches a learned skill, forget the skill, then delete its folder in the archive by hand.

**To turn it off.** Set `AGENTICDADDY_DISABLED=learn` for one run, or add `learn` to the plugin option `disabled`. Then no run starts and nothing is spent. Each run writes one line to `~/.claude/agenticdaddy/learn.log`: the time, the result, the draft's name, the cost and what was left out. It never holds text from the session.
