# Usage history: ecc, SuperClaude, superpowers

How one person actually used the three frameworks on one machine, from local Claude Code data. Analysis date: 2026-12-03. Aggregates only. Project directories are named by category.

Labels: **[M]** measured (counted from a log), **[I]** inferred (a reading of the counts).

## 1. Method and limits

### Sources

| Source | Covers | Used for |
| --- | --- | --- |
| `~/.claude/history.jsonl` (prompts typed in the CLI) | 2026-01-23 to 2026-12-03; 2,609 entries, 194 sessions, 174 active days | Typed commands, sequences, arguments, trends |
| `~/.claude/projects/**/*.jsonl` (511 transcript files analyzed, 20,540 user/assistant/system records) | Mostly 2026-11-03 onward, plus older parts of long resumed sessions (bulk from 2026-08; 15 stray records in May) | Model tool, Skill, Agent and MCP calls; hook blocks; compaction; interruptions |
| ecc observation log (`~/.local/share/ecc-homunculus`) | 2026-07-07 to 2026-12-03; 9,394 tool starts | Longer view of Skill, Agent and MCP calls |
| ecc `metrics/costs.jsonl`, `session-data/compaction-log.txt` | 2026-07-07 to 2026-12-03 | Session volume, compactions |
| `settings.json`, `plugins/installed_plugins.json`, plugin cache, `commands/sc`, `agents` | Current state | What is installed and enabled |

### How counts were made (to reproduce)

- **Typed command**: a `history.jsonl` entry whose trimmed `display` matches `^/([A-Za-z][\w:.-]*)(?=\s|$)`. One entry is one command. Framework by prefix: `sc:`; `ecc:` or `everything-claude-code:` (ecc's earlier plugin name); `superpowers:`. Month is local time. Project category comes from the `project` field.
- **Sequence**: typed framework commands in time order within one `sessionId`. "Next command" keeps repeats; "transitions" collapses consecutive repeats.
- **Transcripts**: deduplicated by message `uuid` (0 repeats) and tool calls by `tool_use.id`. Session kind from `entrypoint`: `cli` and `claude-desktop` = interactive (35 files); `orca` = bot app (15); `sdk-cli` and `sdk-ts` = headless (450); subagents = separate (11).
- **Person vs model**: person = `history.jsonl`, cross-checked with `<command-name>` tags in interactive user messages that are not meta, compact summaries, task notifications or subagents. Model = `tool_use` blocks named `Skill` or `Agent`/`Task`.
- **Hook block**: a `tool_result` with `is_error` and a hook denial text. **Retry**: the next call to the same tool (same file for Write/Edit) within 10 tool calls; "passed" means the hook allowed it, even if the tool itself then failed.
- The session that produced this note is excluded (including its subagents).

### Limits

- `cleanupPeriodDays` is unset, so transcripts older than about 30 days are pruned unless the session was resumed. Model-side and hook numbers describe roughly August to December and are weighted to November. Only `history.jsonl` covers the full period.
- `history.jsonl` records CLI prompts only. Desktop app, bot app and web prompts are missing from it. Pasted text appears as a placeholder.
- Projects used on other machines or removed from disk are not visible. History lists 14 project directories; transcripts survive for fewer.
- The ecc observation log is truncated and purged by its own tool, so its counts are lower bounds. It overlaps the transcripts; the two must not be added.
- A command that internally adopts a persona or loads a file leaves no Skill or Agent record. "Never used" means "no recorded invocation".
- `~/.claude.json` (which may hold usage counters) was not read because it can hold credentials.
- Theme counts use regular expressions and are approximate.

### Cross-checks (independent grep vs script)

| Count | Script | grep | Difference |
| --- | --- | --- | --- |
| `/sc:brainstorm` in history | 702 | 702 | none |
| `/sc:save` in history | 289 | 289 | none |
| `/sc:troubleshoot` in history | 217 | 217 | none |
| `/sc:load` in history | 197 | 197 | none |
| `/sc:implement` in history | 232 | 231 | one entry starts with a non-breaking space; the script trims it |
| `/sc:task` in history | 157 | 156 | same cause |
| ecc typed commands | 14 | 14 | none |
| GateGuard denials | 619 | 619 | first grep gave 620 because it included this session's subagents |
| Google Sheets MCP calls | 388 | 388 | first grep gave 394, same cause |
| Agent calls by the model | 11 | 11 | first grep gave 15, same cause |
| Playwright MCP calls | 319 | 319 | none |
| Compaction boundaries | 44 | 44 | none |

All 303 framework commands found in CLI transcripts have a matching history entry within 15 minutes (0 missing, 1 near-duplicate under 5 seconds). Exact repeats within 60 seconds in history: 34, of which 9 are `sc:` commands, so any double-counting is under 0.5%.

A naive transcript count would be wrong: 72 headless sessions outside the background job contain at most 2 assistant messages each, and 36 of their 40 distinct framework-command texts repeat prompts that also exist in interactive sessions. They are treated as machine replays and excluded. What generates them was not established.

## 2. Headline findings

1. **[M] SuperClaude is the daily driver.** 2,042 of 2,058 typed framework commands (99.2%), in every month, 45 of 46 calendar weeks. 78% of everything typed in the CLI is an `sc:` command.
2. **[M] Seven commands carry 93% of it**: brainstorm 702, save 289, implement 232, troubleshoot 217, load 197, task 157, git 98. 12 of 30 SuperClaude commands were never typed.
3. **[M] ecc is used almost only through its hooks.** 14 typed commands in 10 months (12 were `learn`, none after June except one update command). 0 ecc skills and 2 ecc agent calls recorded since July. Its hooks ran on almost every tool call.
4. **[M] superpowers was used in one session.** Installed 2026-10-13 at local scope in one sandbox project, two commands typed, four further skills called by the model within the same hour, nothing since.
5. **[M] The load/save bracket is the most stable habit.** 150 of 163 sessions with framework commands start with `sc:load`; 110 end with `sc:save`. 40 of 52 `/clear` and 28 of 46 `/compact` came directly after `sc:save`.
6. **[M] Brainstorm is increasingly the general-purpose prompt.** Its share of `sc:` commands went from 24% (Jan-Apr) to 34% (May-Aug) to 54% (Sep-Dec). `troubleshoot` and `git` fell to 2 uses each since September.
7. **[M] GateGuard blocked 596 first-touch calls and 592 (99.3%) got through on the next attempt.** Two thirds of the blocks were in an unattended background job.
8. **[M] The model rarely delegates.** 11 Agent calls and 11 Skill calls in all retained transcripts (about 5,700 tool results).

## 3. Typed commands

### By framework and month (history)

|  | Jan* | Feb | Mar | Apr | May | Jun | Jul | Aug | Sep | Oct | Nov | Dec* | Total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SuperClaude | 160 | 243 | 216 | 123 | 187 | 425 | 159 | 121 | 118 | 105 | 174 | 11 | **2,042** |
| ecc | 0 | 0 | 3 | 0 | 5 | 5 | 0 | 0 | 0 | 0 | 1 | 0 | **14** |
| superpowers | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 0 | **2** |
| Other plugin or project command | 3 | 1 | 2 | 0 | 0 | 26 | 5 | 11 | 12 | 7 | 9 | 3 | **79** |
| Built-in command | 32 | 29 | 34 | 15 | 19 | 76 | 47 | 26 | 28 | 8 | 44 | 5 | **363** |
| Plain text | 4 | 5 | 7 | 1 | 21 | 21 | 11 | 8 | 3 | 25 | 1 | 2 | **109** |
| Active days | 6 | 12 | 19 | 14 | 16 | 21 | 15 | 19 | 18 | 18 | 14 | 2 | **174** |

*Partial months (from 23 Jan, to 3 Dec).

### By command

| Command | Total | Days used | Weeks used | Last used | Jan | Feb | Mar | Apr | May | Jun | Jul | Aug | Sep | Oct | Nov | Dec |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sc:brainstorm | 702 | 143 | 44 | 12-01 | 17 | 25 | 76 | 63 | 76 | 101 | 70 | 55 | 59 | 61 | 90 | 9 |
| sc:save | 289 | 116 | 44 | 12-01 | 37 | 41 | 34 | 7 | 19 | 60 | 25 | 13 | 20 | 10 | 22 | 1 |
| sc:implement | 232 | 96 | 42 | 11-30 | 19 | 9 | 36 | 15 | 37 | 57 | 15 | 15 | 14 | 6 | 9 | 0 |
| sc:troubleshoot | 217 | 45 | 22 | 11-03 | 14 | 102 | 32 | 13 | 3 | 42 | 7 | 2 | 1 | 0 | 1 | 0 |
| sc:load | 197 | 106 | 44 | 11-30 | 30 | 35 | 12 | 9 | 18 | 35 | 14 | 10 | 14 | 5 | 15 | 0 |
| sc:task | 157 | 73 | 35 | 12-01 | 11 | 5 | 8 | 5 | 13 | 35 | 12 | 17 | 6 | 17 | 27 | 1 |
| sc:git | 98 | 36 | 20 | 09-29 | 4 | 16 | 11 | 5 | 6 | 48 | 6 | 0 | 2 | 0 | 0 | 0 |
| sc:design | 65 | 43 | 23 | 11-30 | 6 | 3 | 0 | 2 | 8 | 27 | 7 | 2 | 1 | 1 | 8 | 0 |
| sc:explain | 26 | 20 | 14 | 11-10 | 5 | 1 | 3 | 1 | 0 | 2 | 1 | 6 | 1 | 5 | 1 | 0 |
| sc:workflow | 22 | 14 | 10 | 11-10 | 6 | 3 | 1 | 0 | 4 | 5 | 2 | 0 | 0 | 0 | 1 | 0 |
| sc:document | 14 | 10 | 8 | 08-18 | 6 | 2 | 3 | 0 | 1 | 1 | 0 | 1 | 0 | 0 | 0 | 0 |
| sc:analyze | 11 | 8 | 5 | 06-29 | 1 | 1 | 0 | 2 | 0 | 7 | 0 | 0 | 0 | 0 | 0 | 0 |
| sc:index-repo / research / sc / reflect / index / test | 4 / 3 / 2 / 1 / 1 / 1 |  |  | by 06-27 |  |  |  |  |  |  |  |  |  |  |  |  |
| everything-claude-code:learn | 12 | 12 | 8 | 06-28 | 0 | 0 | 3 | 0 | 5 | 4 | 0 | 0 | 0 | 0 | 0 | 0 |
| everything-claude-code:code-review | 1 | 1 | 1 | 06-03 |  |  |  |  |  | 1 |  |  |  |  |  |  |
| ecc:auto-update | 1 | 1 | 1 | 11-11 |  |  |  |  |  |  |  |  |  |  | 1 |  |
| superpowers:using-superpowers / brainstorming | 1 / 1 | 1 | 1 | 10-13 |  |  |  |  |  |  |  |  |  | 2 |  |  |

Current cadence, 1 Sep to 3 Dec (14 calendar weeks): brainstorm 13 weeks, save 13, load 12, implement 12, task 11, design 5, explain 4, troubleshoot 2, git 2.

Built-in commands worth noting: plugin/plugins 119, clear 52, compact 46, mcp 33, reload-plugins 33.

### By project category

|  | Work | Personal projects | Career | Personal finance | Sandbox | QA data tooling | Tooling |
| --- | --- | --- | --- | --- | --- | --- | --- |
| All history entries | 2,191 | 220 | 145 | 24 | 14 | 12 | 3 |
| SuperClaude | 1,724 | 183 | 109 | 14 | 0 | 12 | 0 |
| ecc | 13 | 1 | 0 | 0 | 0 | 0 | 0 |
| superpowers | 0 | 0 | 0 | 0 | 2 | 0 | 0 |
| brainstorm | 607 | 37 | 55 | 3 | 0 | 0 | 0 |
| save | 255 | 16 | 12 | 3 | 0 | 3 | 0 |
| implement | 180 | 31 | 20 | 1 | 0 | 0 | 0 |
| troubleshoot | 193 | 24 | 0 | 0 | 0 | 0 | 0 |
| load | 170 | 13 | 10 | 3 | 0 | 1 | 0 |
| task | 138 | 10 | 1 | 3 | 0 | 5 | 0 |
| git | 76 | 22 | 0 | 0 | 0 | 0 | 0 |
| design | 36 | 19 | 10 | 0 | 0 | 0 | 0 |

Most work sessions start from one umbrella directory that holds many repos, so directory alone cannot separate coding from QA. Keyword hits in the 1,618 `sc:` prompts that have arguments **[I]** (one prompt can match several): code change or PR 30%, QA or testing 26%, docs or writing 14%, ops, CI or environment 14%, tickets or planning 12%, data, SQL or spreadsheets 11%, career 4%.

## 4. What the model invoked

|  | Transcripts (about Aug-Dec, mostly Nov) | ecc observation log (Jul-Dec) |
| --- | --- | --- |
| Skill calls | 11 | 15 |
| of which ecc | 0 | 0 |
| of which SuperClaude | 1 (brainstorm) | 2 (brainstorm) |
| of which superpowers | 4 (writing-plans, executing-plans, test-driven-development, finishing-a-development-branch; all 10-13) | same 4 |
| of which other plugins | 6 | 9 |
| Agent calls | 11 | 25 |
| of which general-purpose or Explore | 8 | 17 |
| of which ecc | 0 | 2 (code-reviewer, typescript-reviewer; Sep) |
| of which SuperClaude agents | 1 (deep-research) | 2 (deep-research, deep-research-agent) |

The installed always-on ecc rules tell the model to use review, planning and TDD agents after every code change. Recorded use of those agents is 2 calls in five months **[M]**. The rules do not produce the behavior they describe **[I]**.

## 5. Installed and never used

| Framework | Installed | Recorded use | Never used |
| --- | --- | --- | --- |
| SuperClaude commands | 30 | 18 typed (6 of them 4 times or fewer) | 12: agent, build, business-panel, cleanup, estimate, help, improve, pm, recommend, select-tool, spawn, spec-panel |
| SuperClaude agents | 20 | 2 (deep-research, deep-research-agent), once each | 18, including quality-engineer, root-cause-analyst, requirements-analyst, pm-agent, system-architect |
| ecc commands (v2.2.3) | 98 | 3 (learn, code-review, auto-update), 14 uses | 95 |
| ecc skills | 314 | 0 | 314 as Skill calls |
| ecc agents | 71 | 2, once each | 69 |
| ecc learning | observer plus learned skills | 17 learned skill files exist (12 typed `learn` runs: Mar, May, Jun) | 0 instinct files found; 0 Skill calls to a learned skill |
| superpowers skills (v6.4.1) | 15, one project only | 6, all in one session | 9: diagnosing-superpowers, dispatching-parallel-agents, receiving-code-review, requesting-code-review, subagent-driven-development, systematic-debugging, using-git-worktrees, verification-before-completion, writing-skills |

Agent and skill "never used" claims rest on data since July only; command claims cover the full period.

**superpowers evidence**: `installed_plugins.json` shows one entry, scope `local`, one sandbox project, installed and last updated 2026-10-13. It is not in the global `enabledPlugins`. History shows two typed commands and 11 plain-text replies in that session (14:50 to 15:46). The model ran the chain brainstorming, writing-plans, executing-plans with test-driven-development, finishing-a-development-branch. No later use in any source. Why it was not adopted is not recorded.

**Also enabled**: 27 other plugins at user scope. Most had no recorded use in this period.

## 6. Observed workflow

### Session skeleton [M]

- First framework command: `sc:load` 150 of 163 sessions; `sc:brainstorm` 7.
- Last framework command: `sc:save` 110 of 163; brainstorm 13; implement 11.
- Both load and save: 121 of 162 `sc:` sessions. Load only 33, save only 3.
- 118 of 162 sessions brainstorm; 106 implement; 87 have an implement after a brainstorm; 35 contain brainstorm, then design, then implement in order. 1 session used `sc:test`.

### What follows what (next framework command, same session) [M]

| After | n | Most common next |
| --- | --- | --- |
| load | 189 | brainstorm 57%, load 8%, implement 8%, troubleshoot 7% |
| brainstorm | 689 | brainstorm 53%, implement 15%, save 10%, task 8%, design 7% |
| design | 65 | implement 62%, save 11%, workflow 11% |
| workflow | 22 | implement 55%, save 27% |
| implement | 221 | brainstorm 26%, save 23%, git 17%, implement 11%, troubleshoot 7% |
| troubleshoot | 212 | troubleshoot 64%, save 14%, brainstorm 9%, git 6% |
| task | 151 | brainstorm 32%, save 27%, task 24% |
| git | 93 | save 26%, git 25%, brainstorm 18%, troubleshoot 16% |
| save | 179 | brainstorm 30%, save 19%, load 12% |

Most frequent three-step chains (repeats collapsed): brainstorm-implement-brainstorm 42; brainstorm-design-implement 34; load-brainstorm-implement 28; implement-brainstorm-implement 28; brainstorm-task-brainstorm 26; load-brainstorm-design 25; brainstorm-implement-save 21.

### Reading of the workflow [I]

`load` -> `brainstorm` repeated as a conversation -> (`design`) -> `implement` with no arguments as "go ahead" -> short return to `brainstorm` -> `save`, then `/clear` or `/compact`, then `load`. A second loop is `troubleshoot --fix` repeated with fresh logs until green. The person is the gate between steps and moves forward by typing the next command. `brainstorm` is used for discussion in general, not only for requirements discovery.

### Arguments and flags [M]

| Pattern | Count |
| --- | --- |
| `sc:load` with no arguments | 173 of 197 |
| `sc:implement` with no arguments | 96 of 232 (preceded by brainstorm 53, design 19) |
| `sc:save` with no arguments | 96 of 289; otherwise a median 84 characters in total, often notes for next session |
| `sc:design` with no arguments | 38 of 65 |
| `sc:brainstorm` argument length | median 208 characters, 90th percentile 626; never empty |
| `sc:task execute "..."` | 154 of 157 |
| `sc:troubleshoot ... --fix` | 82 of 217 |
| `sc:git commit --smart-commit` style | `--smart-commit` in 69 of 98; `commit` is the first word in 68 |
| `sc:brainstorm --depth` | 26 of 702 |
| Other framework flags | `--phase` 6, `--type` 7, `--style` 6; the rest 4 or fewer |
| Several commands chained with `&&` | 73 prompts |
| Prompt contains pasted text or image | 335 framework or plain prompts |
| Prompt points at the working-notes folder (`claudedocs`) | 131 prompts, 54 sessions, 11 months |

SuperClaude's mode and MCP flags (`--think`, `--uc`, `--seq`, `--c7` and similar) do not appear among the recorded flags.

## 7. Sessions, context and corrections

### Session use [M]

| Measure | Value |
| --- | --- |
| Typed entries per session (history, 194 sessions) | median 10, mean 13.4, 90th percentile 28, max 86; 24 sessions have one entry |
| First-to-last span | median 5.4 hours, 90th percentile 139 hours; 61 of 194 sessions stay open over 24 hours |
| Compactions in transcripts | 44 (24 manual, 20 automatic) in 13 of 35 interactive sessions; one session compacted 15 times |
| Context size at compaction | median about 380k tokens, range 122k to 965k |
| ecc compaction log | 104 since 2026-07-09 (Jul 9, Aug 9, Sep 8, Oct 19, Nov 53, Dec 6) |
| Interruptions (Esc) | 8 in interactive sessions |
| Tool calls rejected by the person | 6 in interactive sessions |
| AskUserQuestion calls | 21 in transcripts; 62 in the ecc log since July |
| Background job | 2,443 of 2,661 sessions in the ecc cost log since July; about 46% of ecc's own cost estimate |

Context continuity is hand-built: SuperClaude load/save, an ecc session-start summary, a custom compaction override in the global instructions, and a working-notes folder **[M]** that these exist. Four overlapping mechanisms suggest none is fully trusted **[I]**.

### Recurring corrections (regex over typed prompts; approximate; general wording)

| Theme                                           | Prompts       | Sessions |
| ----------------------------------------------- | ------------- | -------- |
| Keep this in memory; remember this next time    | 90            | 55       |
| Person reports that they committed or pushed    | 54            | 25       |
| Show evidence or screenshots                    | 49            | 32       |
| No AI attribution in commits or PRs             | 26 (4 months) | 18       |
| Still failing, same error, after a fix          | 20            | 12       |
| Do not overstep on other people's work or repos | 20            | 15       |
| Too verbose; shorten comments and docs          | 15 (6 months) | 11       |
| Explore only, no code yet, or read-only         | 15            | 10       |

Broad correction-style wording matched 56 of 1,856 prompts with text (3%). A sample showed many of these report a failing test and do not correct the model, so treat 3% as an upper bound. The attribution and verbosity themes are the clearest cases of one rule stated again across sessions **[I]**.

## 8. Friction: hooks and tools

### Hook blocks (transcripts) [M]

| Hook | Session kind | Blocks | Next attempt passed the hook |
| --- | --- | --- | --- |
| GateGuard, first Bash/Write/Edit | interactive | 197 (Bash 83, Write 69, Edit 45), in 26 of 35 sessions | 197 (100%) |
| GateGuard, first Bash/Write/Edit | headless | 381, in 375 sessions | 378; 3 with no retry |
| GateGuard, first Bash/Write/Edit | bot app | 18, in all 15 sessions | 17; 1 blocked again |
| GateGuard, destructive command | interactive | 23, in 9 sessions | 21 (5 with a changed command); 2 blocked again |
| ecc commit guard (`--no-verify`, hooks path) | interactive | 6 | 6, all with a changed command |
| Bot app "look around" read-only rule | bot app | 36, in 12 sessions | 26 with a changed command; 10 blocked again |

- Interactive block rate: 226 of 4,235 tool results (5.3%).
- Bash first-touch retries in interactive sessions: 62 identical command, 16 changed, 5 passed but the command failed.
- Median delay from blocked call to retry: 9 seconds interactive, 4 seconds headless. Total about 60 and 46 minutes. These are elapsed times and include generation.
- By month (first-touch): Aug 15, Sep 44, Oct 29, Nov 412, Dec 96. The November rise follows transcript retention and the background job; it is not evidence of a behavior change.
- The person almost never mentions hooks in prompts (1 match) **[M]**, so the cost falls mostly on the model's time and tokens **[I]**.

**[I]** First-touch GateGuard never changed the outcome in interactive sessions; it adds a fixed round trip. The destructive-command gate and the commit guard did change commands (5 of 23 and 6 of 6). Whether the stated facts improved quality cannot be measured here.

### Hook load per call [M]

| Event | Hook runs recorded per call (median) | Slowest hook, median | 95th percentile |
| --- | --- | --- | --- |
| PreToolUse Bash | 6 | 207 ms | 977 ms |
| PreToolUse Edit / Write | 7 / 7 | 220 / 236 ms | 321 / 291 ms |
| PostToolUse Bash | 2 | 90 ms | 266 ms |
| SessionStart | 5 | 4.7 s | 10.3 s |

PreToolUse hook runs by owner: ecc 14,974; a domain-specific skills pack 7,598; bot app 5,773. Most asynchronous hook responses carried no output (3,136 "no output" and 2,241 "returned raw input" of 5,982).

### MCP use by server

| Server | Transcripts | ecc log since July |
| --- | --- | --- |
| Google Sheets | 388 | 374 |
| Playwright | 319 | 364 |
| Claude in Chrome | 292 | 294 |
| Linear (3 connectors) | 138 | 232 |
| Serena (used with load/save) | 57, in 9 sessions | 123 |
| Notion (2 connectors) | 18 | 77 |
| Todoist | 0 | 37 |
| Product analytics | 16 | 16 |
| Tavily | 13, all from a subagent | 0 |
| Figma | 0 | 6 |
| Context7 | 0 | 1 |
| AIRIS gateway | 1 | 1 |
| Sequential thinking, Morph, Pencil | 0 | 0 |
| ecc's bundled Chrome DevTools | 0 | 0 |

Personal-account servers are omitted. Three Linear connectors and two Notion connectors are used side by side. Of the MCP servers that SuperClaude recommends, only Serena has regular use.

## 9. Which framework for which work

| Work type | SuperClaude | ecc | superpowers |
| --- | --- | --- | --- |
| Work: QA, testing, tickets, release checks, CI | Daily; nearly all typed commands | Hooks on every session; `learn` 11 times | Never |
| Personal app projects (coding) | Regular, implement- and design-heavy | Hooks; `learn` once; about 0 commands | Never |
| Career and writing | Regular; brainstorm, implement, design | Hooks only | Never |
| Personal finance | Occasional | Hooks only | Never |
| Background automation | None typed | Hooks block the first Bash of each run | Never |
| Sandbox test automation | None | Hooks only | One session |

"Hooks" for ecc is measured from July in retained projects. Assigning work types to directories is **[I]**.

## 10. Implications as requirements evidence

Statements of evidence only; no design.

| Evidence | Status | Strength |
| --- | --- | --- |
| load, brainstorm, implement, save | Used weekly, 42 to 44 of 46 weeks | Measured |
| task (with `execute "..."`) | Used weekly or close, 35 weeks, 11 of the last 14 | Measured |
| design between brainstorm and implement | Used in bursts; 62% followed by implement | Measured |
| troubleshoot `--fix` loops, git `--smart-commit` | Heavy Feb-Jun, near zero since September; may have been absorbed into brainstorm or plain conversation | Counts measured, reason inferred |
| explain, workflow | Used occasionally | Measured |
| document, analyze | Not used since August and June | Measured |
| sc:test | Used once, although QA is the largest work theme after code change | Measured; the mismatch is inferred |
| Session continuity (load, save, then clear or compact) | The strongest habit in the data | Measured |
| Typed gates between steps; empty `implement` as approval | Established | Counts measured, meaning inferred |
| Short verb-style commands; flags other than `--fix`, `--smart-commit`, `--depth` | Flags rarely used | Measured |
| Long sessions, large contexts, frequent compaction | Established | Measured |
| ecc review, TDD and planning agents; ecc skill catalogue | Never or almost never invoked, despite always-on rules | Measured since July |
| ecc `learn` | Used in Mar, May and Jun, then stopped; output not invoked as skills | Measured; injection at session start is not counted as use |
| ecc first-touch GateGuard | Always passes on retry; also fires in unattended runs | Measured |
| ecc destructive-command gate and commit guard | Changes behavior in some cases | Measured, small n |
| superpowers chain | Tried once end to end; not adopted; not enough data to judge quality | Measured |
| Specialist agents (any framework) | Rarely invoked by the person or the model | Measured since July |
| Evidence in QA work; no AI attribution; concise output; no overstepping on others' work; person owns commits | Repeated instructions | Approximate counts, inferred priority |
| Spreadsheet, browser, ticket tracker and Serena integrations | Used regularly | Measured |
| Context7, sequential thinking, Morph, AIRIS | Available, almost never used | Measured since July |

Open questions the data cannot answer: why superpowers was not continued; why troubleshoot and git faded; whether GateGuard's facts improve results; how much SuperClaude personas contribute inside a command; usage in the desktop and bot apps before the retained transcripts.
