# agenticDaddy
My Personal Agentic Framework and Harness 

A Claude Code plugin. It gives every session the same working rules, remembers where you left off, and adds thirteen `/ad:` commands.

## Start here

**1. Install it.** In a terminal:

```
claude plugin install ad --marketplace fontezbrooks/agenticDaddy --config profile=observe
```

`observe` is for the first week: the plugin works, but it stops nothing. Leave `--config profile=observe` out to have everything on at once. You need Node 20.11 or newer.

**2. Start a new session** in a repo of yours and say: "Run `ad.mjs doctor`." It prints one line for each part that works, and says what to do about one that doesn't. "No record yet" is normal on the first day.

**3. Work as you always do.** You don't have to type a command. Session records are saved and loaded by themselves.

**4. Before you stop,** type `/ad:save` and then `/clear`. The next session on that branch starts with what you saved.

## What to type

| You want to | Type |
|---|---|
| Think something through, with no change | `/ad:brainstorm should slugs keep accents?` |
| Have a small job done now | `/ad:implement trim the dashes in slugify` |
| Have one whole job done, start to finish | `/ad:task add a discount to the cart, with tests` |
| See a plan first, then approve it | `/ad:plan add a discount to the cart`, then `/ad:implement` |
| Build something big | `/ad:design accounts`, then `/ad:panel`, `/ad:plan`, `/ad:implement` |
| Know why something fails | `/ad:troubleshoot the sync test fails` |
| Have it fixed too | `/ad:troubleshoot --fix the sync test fails` |
| Have proof that it works | `/ad:verify` |
| Commit what this session changed | `/ad:git` |
| Stop for today | `/ad:save`, then `/clear` |
| Find something from an old session | `/ad:load vpn staging` |

**A normal day:** `/ad:brainstorm` an idea. `/ad:plan` it. Read the plan. `/ad:implement` to approve and run it. `/ad:git` to commit. `/ad:save`, `/clear`.

## All commands

| Command | What it does | Changes code |
|---|---|---|
| `/ad:brainstorm <question>` | Thinks with you. Ends with what was decided, what is open and what to type next | No |
| `/ad:design <topic>` | Writes a design doc for large work, in `docs/design/` | Only the doc |
| `/ad:panel [path]` | Reviews a doc through four or five expert lenses | No |
| `/ad:plan <change>` | Writes a plan with tasks, tests and checks | No |
| `/ad:implement` | Approves the waiting plan and runs it, task by task | Yes |
| `/ad:implement <job>` | Does this job now. A waiting plan is left alone | Yes |
| `/ad:task <job>` | One job from start to finish: plan, change, test, proof | Yes |
| `/ad:troubleshoot <problem>` | Finds the cause. With `--fix` it repairs it | Only with `--fix` |
| `/ad:verify` | Runs the checks now and shows the result. `--review` adds a reviewer | To fix what fails |
| `/ad:git` | Commits this session's files, and nothing else. Pushes only when you say so | No |
| `/ad:save [notes]` | Writes down where you are, for the next session on this branch | No |
| `/ad:load [words]` | Shows the last session, or searches all of them | No |
| `/ad:learn` | Keeps a lesson from this session. `list`, `disable` and `enable` manage them | No |
| `/ad:rules` | Coding rules per language: `list`, `install`, `uninstall` | No |

Only you can start `git`, `save` and `rules`. Claude may start the others when they fit.

## Plans and approval

| Size | What happens |
|---|---|
| A few lines | No plan |
| Small: up to 3 tasks and 5 files | The plan is approved by itself |
| Standard | Waits for your `/ad:implement`. A typed `/ad:task` approves one |
| Large | Always waits for your `/ad:implement` |

The approval from `/ad:task` ends with its turn. If you press Escape before the plan is written, your next message cancels it, and a standard plan waits for you again. Answering a question it asks, or writing to it while it works, changes nothing.

A task is ticked by a script, after the script ran its check. A new test must fail first. Plans are in `~/.claude/agenticdaddy/plans/`, not in your repo.

## What it does without being asked

- **At the start** it shows the last session, the handoff of this branch and an open plan.
- **It stops dangerous commands:** a forced push to `main`, `git reset --hard` with unsaved work, `rm -rf` outside the project, skipping commit hooks, AI attribution in a commit.
- **At the end of a turn** it asks Claude once to run the checks, when code changed and nothing was checked.
- **It turns a vague request into a full one,** and shows it to you ([more](#prompt-enhancer)).
- **It learns.** This is the one part that costs extra: at most $20 a month ([more](#learning)).

## Profiles, and how to switch it off

| Profile | What runs |
|---|---|
| `standard` | Everything |
| `observe` | Everything, but nothing is stopped and no request is rewritten. What it would have done is in `~/.claude/agenticdaddy/observe.jsonl`. Learning runs for real, and costs |
| `minimal` | No check at the end of a turn, and no enhancer. Dangerous commands are still stopped |

| To | Do this |
|---|---|
| Change the profile for good | `/plugin configure ad@agenticdaddy`, then start a new session |
| Change it for one session | `AGENTICDADDY_PROFILE=minimal claude` |
| Switch one part off for one session | `AGENTICDADDY_DISABLED=enhance,learn claude` |
| Switch all of it off for one session | `AGENTICDADDY=off claude` |
| Switch all of it off for good | `/plugin disable ad@agenticdaddy` |
| Remove it | `/plugin uninstall ad@agenticdaddy` |

The parts are `load`, `guard`, `edits`, `verify`, `save`, `verb`, `learn`, `tell`, `enhance` and `who`.

In every profile a plan's own checks go through the `guard` rules.

After removing it, your files are still there: `~/.claude/agenticdaddy/` (records, plans, logs), the learned skills in `~/.claude/skills/learned-*`, and the memories in `.serena/memories/ad/` or `~/.serena/memories/global/ad/`.

## When something is wrong

Say "Run `ad.mjs doctor`" in a session. Without a session, in a terminal:

```
node "$(command ls -td ~/.claude/plugins/cache/agenticdaddy/ad/*/ | head -1)bin/ad.mjs" doctor
```

It changes nothing and calls no model.

The rest of this page is the detail, part by part.

## Memory files in a repo

`/ad:save` writes a handoff, and `ad.mjs remember` keeps a note. Both are Markdown files in Serena's memory folders, so Serena's own tools read them too.

In a repo that has a `.serena/` folder they are files inside the repo: `.serena/memories/ad/handoff/<branch>.md` and `.serena/memories/ad/notes/<name>.md`. They show in `git status` as untracked files. The plugin adds no ignore line for them: saving a memory writes nothing inside the `.git` folder. `/ad:git` never stages a memory file.

To hide them, add this line to the repo's `.gitignore`, or to `.git/info/exclude` to keep the line out of the repo:

```
.serena/memories/ad/
```

A repo with no `.serena/` folder gets none. Its memories go to `~/.serena/memories/global/ad/projects/<project>/`.

**One handoff for each branch.** Worktrees of one repo share their memories, so each branch has a handoff of its own. A session start prints the one for the branch you are on, and names the newest five of the others. `ad.mjs memory load ad/handoff/<branch>` prints one of those. On a detached HEAD the handoff belongs to the worktree. Handoffs of merged branches stay until you delete the file.

## Who is there

The plugin asks you questions when you are there, and decides by itself when nobody is. You are there in a terminal, an Orca chat, the Code tab of the desktop app and the VS Code extension. Nobody is there in `claude -p`, an SDK script, a scheduled run of the desktop app and an Orca worker.

**Orca automations.** Orca gives an automation the same environment as your chats, so only its prompt tells them apart. Start the prompt of a scheduled automation with this sentence:

```
You are running as an unattended Orca automation.
```

Without it the run counts as you: it asks questions nobody answers, and its standard plans wait. Runs that Orca starts on an event or at a set time are recognised without it. When you write into a chat an automation started, you count as there again.

**Who started the turn decides.** When you start it, you are there until it ends. An event that arrives while Claude works on your request changes nothing, so a standard plan still waits for you. When an event starts the turn, nobody is there, until you write in it.

Two cases look like your own turn, so there the plan waits:
- In a terminal, an event that arrives during your turn, too late for Claude to read it, starts the next turn unseen. That turn counts as yours.
- An older Claude Code sends its hooks no `prompt_id`. Once you have written in a chat there, every later turn in it counts as yours.

**With nobody there** small and standard plans run. A large plan stops and waits: the next session in that worktree shows it, and you approve it by typing `/ad:implement`. An automation can't run `ad.mjs memory migrate --apply`.

## Expert panel

`/ad:panel` reviews one document before you build on it: a spec, a design doc, a plan or a product note. It changes nothing.

```
/ad:panel docs/design/2026-12-20-export-design.md     findings and one change list
/ad:panel pricing.md business                         the business roster
/ad:panel discussion                                  the lenses also answer each other
/ad:panel socratic                                    questions only
```

With no path it takes the newest design doc or this worktree's plan, whichever is newer. `/ad:design` offers the panel after a design doc for large work.

**The lenses.** Four or five are picked to fit the document.

- `spec`: requirements, examples, testing, architecture, failure, simplicity.
- `business`: disruption, competition, customer, risk, systems, plain message.

**What you get.** A table of at most ten findings, most serious first. Each has the line quoted word for word, why it matters and a concrete fix. Then one change list. You pick the changes, and `/ad:design <path> with changes 1 and 3` makes them in a design doc. Two runs on the same document share most findings, not all.

**What it costs.** One pass in your session: no subagents and no second model. On a 65 KB design doc a run was about $0.50 to $0.70 with Opus 5.5. A one-page note was 9 cents with Sonnet 5.5.

## Learning

The plugin turns what a session found into a skill, and saves it by itself. You type nothing and approve nothing. You get a message with each new skill, and one line switches it off.

```
agenticDaddy learned from this session.
New skill learned-node-test-directory: Use when npm test fails before any test runs with "Cannot find module". Pass a quoted glob.
  To switch it off: /ad:learn disable learned-node-test-directory
```

**What starts it.** At the end of a turn, Node looks at the part of the session learning has not read, with no model and in the background. A run starts when it finds one of these:

- **Debugging:** a check that failed three times and passed after an edit, or a fault you reported that was then fixed.
- **Research:** four or more lookups (web, library docs, a research agent) and then an edit or your next prompt.
- **A correction:** you told Claude it understood or did something wrong, and then went on without correcting it again.

A compaction and the end of a session look once more, for what had not settled. A stretch with none of these costs nothing. A one-shot `claude -p` run is learned from only when it compacts.

**What a run is.** One or two `claude -p` calls with no tools, no MCP servers and none of your settings.

1. The first call reads the stretch: what you typed, what Claude said, every tool call and what it returned. Keys, tokens and passwords are masked before anything is cut. When there is no pattern, it ends here.
2. The second call is the check. Node finds the closest skills and memories you have. The call says whether the pattern is safe, reusable and specific, and picks one: **save**, **improve** (it rewrites the weak parts, then it is saved), **absorb** (it is added to a learned skill) or **drop**.

If the second call can't be made, nothing is saved. The stretch is tried once more, and then left.

**What keeps a bad skill out.** Nobody looks before a save, and a session holds text from web pages and tools. So Node refuses a skill that pipes a download into a shell, deletes your home folder, turns permission checks off or says to ignore instructions, and one the second call does not call safe. A run writes only learned skills in `~/.claude/skills/learned-<name>/`. It never changes a skill you wrote, a plugin's, or any file in a repo.

**Your commands.**

```
/ad:learn list                 every learned skill: new, disabled, how often used, and the month's cost
/ad:learn disable <name>       switch one off
/ad:learn enable <name>        switch it on again
/ad:learn                      learn from this session now
/ad:learn --project            the same, saved in this repo's .claude/skills/
```

A disabled skill keeps its file, renamed to `SKILL.md.disabled`, and a pattern like it is not learned again. A skill in a repo is disabled with `--project`, and the message you get already has the right line. A file in a repo can be committed and pushed, and then others see it, so only a command you type puts one there or changes it.

**When you are told.** In the session that learned it, at your next prompt or the end of the next turn. When that session has ended, at the first prompt you type in any session. Each skill once.

**What it costs.** Each run is paid on your login and capped at $0.50. Measured on 2026-12-15 with the `sonnet` alias: 2 to 12 cents for a short stretch, 10 cents for a full one that finds nothing, 15 cents for a full one that saves a skill. On a month of real sessions 32 runs would have started, about $4. At the pace of the busiest week it is about $15. **Learning stops for the rest of a calendar month before it passes $20.** The option `learn_month`, or `AGENTICDADDY_LEARN_MONTH`, changes that limit. A run that is still going counts as $0.50, so sessions that learn at the same moment stay under it together.

**What is left out.** At most 50,000 characters go to the first call. Of a longer stretch, long tool output is cut first. When that is not enough, only the parts around the signals are sent. `learn.log` says how much was left out each time. Never included: the model's thinking, images, hook output, attachments and what a sub-agent did. The option `learn_digest` (20,000 to 180,000) changes the size, and `learn_model` the model.

**Limits.** One pattern a run, two skills a session in 24 hours. A better version of a learned skill replaces it, and the old one stays beside it as `SKILL.md.prev`. A skill not used for 90 days is switched off (`SKILL.md.unused`), and `enable` brings it back for at least 90 more. Nothing is deleted. If a secret ever reaches a learned skill, delete its folder by hand.

**To turn it off.** Set `AGENTICDADDY_DISABLED=learn` for one run, or add `learn` to the plugin option `disabled`. Then no run starts and nothing is spent. Each run writes one line to `~/.claude/agenticdaddy/learn.log`: the time, the signal, the result, the skill's name, the cost and what was left out. A run that will cost something writes a `started` line first. It never holds text from the session.

## Prompt enhancer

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

## Testing the plugin

For whoever changes it. From the `plugin/` folder:

```
node --test                          every test that needs no model
node tests/cost.mjs                  how long each hook takes
node tests/live/run.mjs triggers     does a plain request start the right command? 13 paid runs, about $1
node tests/live/run.mjs pressure     do the commands hold under pressure, beside a control without the plugin? 50 paid runs, about $3.50
```

The live tests run in scratch repos with a temporary home. Run them before a version bump. `node tests/live/run.mjs` prints its options.
