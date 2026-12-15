---
status: draft
approved: no. Fontez answered "plan first": the build starts after he merges this plan and answers the three questions at the end.
size: large
worktree: ~/agenticDaddy   branch: feat/phase-5-learning   design: docs/design/2026-12-09-plugin-design.md, docs/design/2026-12-09-hooks-mvp-design.md
---
# PHASE 5 PLAN: LEARNING

Goal: build phase 5 from plugin spec section 14. That is the `learn` rule on PreCompact and SessionEnd, the worker it starts, the `learn` skill, `ad.mjs learn`, the learned-skill lines in `load` and in the session record, and a one-time copy of the 17 old ecc learned files into real skills. Phase 5 is done when `/compact` in a scratch session writes a valid learned skill with no manual step, a second run over the same material writes no second skill, and a stub that fails leaves compaction untouched.

Constraints:
- Node 24, standard library only, ES modules (`.mjs`). No npm packages. No `package.json`.
- One new hook registration, `PreCompact`. No registration is added to any tool call, so the per-call budget from phase 1 holds: at most one process on any tool call, zero on reads, median under 60 ms. `node plugin/tests/cost.mjs` must still pass.
- The `learn` rule can't block and prints nothing. It never exits 2 and never returns `decision: "block"`. Every error path exits 0 with empty standard output. Claude Code uses a PreCompact hook's standard output as instructions for the compaction summary, so one printed character changes the summary.
- The rule returns without waiting for the worker. The worker is started with its standard input, output and error not connected to the hook. Claude Code's hooks reference says a hook that leaves a background process holding its output "takes up to 10 seconds to finish after its own process exits". That would delay every compaction.
- The model run has no tools and no MCP servers. Node writes the skill file, never the model.
- A learned skill is written only as `~/.claude/skills/learned-<slug>/SKILL.md`. Learning never writes any other file under `~/.claude/skills/`, and never changes a skill it did not write.
- Nothing is deleted. A learned skill that is forgotten, replaced or unused is moved or kept beside the new one. The 17 old files are copied and are the same bytes afterwards.
- **Tests never write to the real `~/.claude`.** Every test sets `HOME` to a temporary folder (`plugin/tests/helpers.mjs`), and every path in the new code is built from `HOME` in the environment, never from the operating system's idea of the home folder.
- **Tests never make a paid call.** The worker takes the path of the `claude` program from `AGENTICDADDY_CLAUDE`. The test helper sets it, for every test in the suite, to a stub that exits 97. A test that wants a reply names its own stub. No test can reach the real `claude` by forgetting a setting.
- **Tests never start a detached process that outlives the test run.** Only the tests of the rule itself start the worker detached. Each one waits for the worker's log line, then shows that the process id in the lock file is gone. Every other test runs the worker as a normal child process and waits for it.
- Each `SKILL.md` the plugin ships stays under 8 KB, with a one-line "Use when" description of at most 160 characters.
- The session-start text stays inside its 6,000 characters. The last record gives way first (plugin spec 11, addition 5).
- Nothing is installed at user scope. Live checks use `claude --plugin-dir` in scratch repos. `~/.claude/settings.json` is not changed.
- No live check writes to the real `~/.claude/skills/` or `~/.claude/agenticdaddy/`, unless question 3 is answered A.
- Tests follow `plugin/skills/verify/writing-good-tests.md`: each names the break it catches, expected values are worked out by hand, and scripts are tested by running them.
- ecc's hooks stay on. Nothing here turns them off.
- Branch `feat/phase-5-learning`, cut from `main` after this plan is merged. Conventional commits. Commit, push and open the PR when the work is done. Never merge. No AI attribution anywhere.

## SCOPE

Phase 5 makes one more `/ad:` command work: `/ad:learn`. With the eleven skills on `main` (ten verbs and `/ad:rules`) that leaves only `/ad:panel`.

What is new:

- **The `learn` rule.** At every compaction, and at the end of an attended or bot session, it starts a worker and returns.
- **The worker,** `plugin/hooks/learn-worker.mjs`. It reads the part of the transcript that learning has not read, cuts it down to a digest with no model, asks one tool-less `claude -p` run whether the digest holds a pattern worth keeping, checks the reply and writes the skill.
- **`ad.mjs learn`**, with `save`, `list`, `forget` and `import`.
- **The `learn` skill:** `/ad:learn`, `/ad:learn list`, `/ad:learn forget <name>`.
- **`load`** names up to five learned skills, names each new one once, and says when learning keeps failing.
- **The session record** fills its "Learned skills written" section.
- **The 17 old ecc learned files** become real skills, once, by a copy.

Two things in this phase are new for the whole plugin, and Fontez was told both before he chose to plan first:

1. **Each learning run is a paid model call, capped at $0.50.** The section "What it costs" gives an estimate for a month, with its inputs.
2. **A learned skill is saved to `~/.claude/skills/` without asking first.** The next session start names it, with its path and the command that removes it.

The plan keeps both as they were told. They are listed again under the questions, so one line from Fontez can change either.

Nobody uses the plugin in phase 5. It is still run only in scratch repos.

Check against plugin spec section 14: the phase 5 row is "Addition 4: the `learn` rule and worker. The `learn` skill, `ad.mjs learn`. The learned lines in `load`. The six checks in 10.7." That is what this plan builds. The record's section and the 17 old files are not in that row. They are in the phase 1 plan's list for phase 5, in plugin spec 9 and in question 21.

## WHAT PHASES 1 TO 4 ALREADY BUILT, AND WHAT PHASE 5 DOES WITH IT

Read from the code on `main` at 93d68b6, not from the spec. That is `main` with PR 10 merged. Claude Code on this Mac is 2.1.346 and Node is 24.16. The suite on `main` has 553 tests and all pass. `node plugin/tests/cost.mjs` exits 0: the five tool-call events have medians of 30.1 to 32.0 ms against a bare Node start of 26.3 ms.

| Code on main | What it does today | Phase 5 |
|---|---|---|
| `plugin/hooks/hooks.json` | Seven events. `SessionEnd` runs the dispatcher with a 5-second timeout. No `PreCompact` | Adds `PreCompact` with matcher `manual\|auto` (T7). `SessionEnd` is not changed |
| `plugin/hooks/lib/flags.mjs`, `EVENT_RULES` and `MINIMAL` | `SessionEnd` runs `save`. The minimal profile keeps `load`, `guard`, `save`, `verb` | `PreCompact` runs `learn`. `SessionEnd` runs `save`, then `learn`. `learn` is in the minimal set (T7) |
| `plugin/hooks/dispatch.mjs` | Runs each rule for the event, prints the first output, and swallows a rule that throws | No change. A `learn` that throws already exits 0 with no output. T7 holds that with tests |
| `plugin/hooks/lib/transcript.mjs`, `readTranscript()` | Reads the whole transcript for prompts (200 characters each, up to 30), Skill calls and the last message. Its header says "Phase 5 adds reading from an offset" | Adds a reader that starts at a byte offset, and the digest (T1). `readTranscript()` is not changed |
| `plugin/hooks/lib/mask.mjs` | Eight shapes of key and token. Its header names the learning digest | Used before the digest is sent and again before a skill is written. Four more shapes, if question 2 is answered yes (T2) |
| `plugin/hooks/lib/state.mjs` | One JSON file per session, read and written with no lock. No field for learning | No change. Learning keeps its marker in a file of its own (see the next section) |
| `plugin/hooks/lib/record.mjs`, `buildRecord()` | Prints `## Learned skills used`, counted from Skill calls whose name starts with `learned-`. Prints `## Learned skills written` as `- none`, with the comment "filled in phase 5" | Fills the second from the names learning wrote (T8) |
| `plugin/hooks/rules/save.mjs` | Writes the record at every Stop and at SessionEnd | Passes the written names to `buildRecord()`. The worker runs this rule once more after it writes a skill at session end (T8) |
| `plugin/hooks/rules/load.mjs` | Rules, verbs, the last record, the handoff, the memory names, the plan line. No learned line | Up to five learned skills, each new one named once, and the failure line (T9) |
| `plugin/hooks/rules/load.mjs`, `verbs()` | One `/ad:` line per skill folder | No change. `/ad:learn` appears by itself |
| `plugin/bin/ad.mjs` | Routes twelve commands. Its header says "Phase 5 adds learn" | Adds `learn`, in `commands/learn.mjs` (T5, T6, T10) |
| `plugin/bin/commands/records.mjs`, `readRecords()` | Every record on the machine, newest first | `learn list` and the 90-day rule count uses from it (T6) |
| `plugin/bin/commands/memory.mjs`, `migrate --apply` | Refused in a bot or headless session. A dry run is the default, and `--apply` takes the id the dry run printed | `learn import` follows the same shape (T10) |
| `plugin/tests/helpers.mjs`, `env()` | A clean environment with a temporary `HOME` | Also points `AGENTICDADDY_CLAUDE` at a stub that exits 97 (T4) |
| `plugin/tests/cost.mjs` | Times ten dispatcher cases | Gets a `PreCompact` case and keeps the `SessionEnd` case, both with the rule on (T7) |
| `plugin/tests/hooks-config.test.mjs` | Every registration runs `dispatch.mjs`. Bad input on an advisory event exits 0 with no output | `PreCompact` joins the list of advisory events (T7) |
| `plugin/.claude-plugin/plugin.json` | Version 0.4.0. Four options. The `disabled` option lists six rule names | Version 0.5.0. A fifth option, `learn_model`. `learn` joins the list (T11) |
| `NOTICE` | ecc's entry names the reviewer and the rule packs | Adds `commands/learn.md` and `scripts/hooks/pre-compact.js` (T11) |
| `README.md` | One section, on memory files in a repo | One more section, on learning: what it costs, where skills go, how to remove one, how to turn it off (T11) |

On this Mac today: `~/.claude/agenticdaddy/` does not exist, and `~/.claude/skills/` holds no `learned-*` folder. `~/.claude/skills/learned/` holds the 17 old files.

## WHERE THE CODE DIFFERS FROM THE DESIGN

The plan follows the code and what was read while writing this. Each row says what the design says, what is so, and what this plan does about it.

| Design | What is so | This plan |
|---|---|---|
| 5 and 10.3: "the last transcript record learning has read" is stored in the session state | The state file is read, changed and written with no lock, by every hook of a running session (phase 1, rulings). The worker runs for up to two minutes beside that session. A write from it could erase an edit the `edits` rule recorded in the same instant | Learning keeps its marker and the names it wrote in its own file, `~/.claude/agenticdaddy/state/<session>.learn.json`. Only learning writes it. The lock is `<session>.learn.lock` beside it (T4) |
| 10.3, step 2: read "from the last record learning has already read" | In the three transcripts read for this plan, 12,265 of 20,097 records carry a `uuid`. A record can't be found again by an id it does not have | The marker is a byte offset. The file has only grown in every transcript read (see "What was checked"). If the file is shorter than the marker, the worker reads from the newest compaction boundary, as 10.7 item 4 says (T1) |
| 10.3, step 5: the flags `--tools ""`, `--strict-mcp-config`, `--no-session-persistence`, `--max-budget-usd`, `--output-format json`, `--json-schema` | Without more, the nested run still loads user settings: every plugin's SessionStart hook, `CLAUDE.md` and the rule files. That is input the run pays for on every call, and text nobody chose to put in front of the learning prompt | Two more flags, both measured in spike S3 before they are relied on: `--system-prompt` carries the brief, so the default prompt is not sent, and `--setting-sources ""` loads no user settings. If S3 shows that either breaks the sign-in or the reply, it is dropped and the cost estimate goes up |
| 10.3: the hook starts the worker "as a fully detached process (own process group, no inherited output)" | The hooks reference adds a cost the design did not have: a background process that still holds the hook's output makes the hook take "up to 10 seconds to finish after its own process exits" | The worker is started with all three standard streams set to ignore. A test runs the rule through a pipe and fails if the rule's output stays open while the stub is still running (T7) |
| 10.3, last paragraph: at session end it runs "for attended and bot sessions with at least five typed prompts it hasn't read" | Counting typed prompts means reading the transcript. `SessionEnd` hooks share 1.5 seconds, and a timeout set by a plugin does not raise that (hooks reference). 2,443 of 2,661 sessions were headless | The rule decides only on the session kind, from the state, and starts no process for a headless session. The worker counts the prompts, after the hook has gone (T7, T4) |
| 10.4: `load` "prints one line for anything learned in the previous session" | `load` picks the last record by worktree. Orca gives each task a new worktree, and a learned skill is for every project. So the session that should hear about a new skill is rarely in the worktree that learned it | The worker makes one empty file for each new name, `~/.claude/agenticdaddy/learned-new/<name>`. The next attended session start, in any project, prints those names and removes the file of each name it printed (T9). No writer rewrites another's entry, so two sessions that learn or start at the same moment can't lose a name. The record still gets its section (T8) |
| 9: the record lists "learned skills written" | At session end the `save` rule writes the record first, and the worker writes the skill up to two minutes later. The record would always say none | After it writes a skill, the worker runs the `save` rule again with the same event (T8) |
| 10.6: "see `ad.mjs doctor`" | `doctor` is phase 7 | The line names `~/.claude/agenticdaddy/learn.log` until then (T9) |
| 10.4: the skill's body is Problem, Solution, Example, When to use, in ecc's format | A skill's body can run a shell command when the skill loads: a line that starts with `` !` ``, or a fenced block opened with ` ```! ` (Claude Code's skills page, "inject dynamic context"). Frontmatter can pre-approve tools (`allowed-tools`) and add hooks (`hooks`) | Node builds the frontmatter from a fixed set of keys and refuses a reply that holds either command form. See "What a learning run reads, sends, writes and leaves alone" (T3) |
| 10.5: an unused skill "moves to `~/.claude/agenticdaddy/learned-archive/`" after 90 days | Uses are counted from records. Headless records are removed after 30 days (plugin spec 9), so a use in a headless run is forgotten after 30 days | Accepted and named. The 90 days count from the newest of: the day it was learned, the day it was last revised (`revised_on`), and the last use any record shows (T6) |
| Question 21: "Convert the 17 old ecc learned files into real skills. Yes, once, in phase 5" | 9 are flat `.md` files and 8 are folders with a `README.md`. One already has frontmatter with a "Use when" description. One is 6,441 bytes, over the 6 KB cap for a learned body. They hold work details that do not belong in this repo | A copy made by Node, with no model: the body is the old file's text, whole. The description comes from the file's own `Context` line. Nothing from the files' text is in this repo or in a test (T10, and the section on the 17 files) |
| 13: the worker "takes the path of the `claude` program from an environment variable, so tests point it at a stub" | Nothing stops a test that forgets the variable from running the real `claude` that is on the path | The test helper sets the variable for every test, to a stub that exits 97 (T4) |

One thing the design says and this plan does not build: plugin spec 10.6 has `ad.mjs doctor` report the last ten learning runs. `doctor` is phase 7. The log it will read is written here.

## WHAT WAS CHECKED WHILE WRITING THIS PLAN

Plugin spec 10.7 lists six things nobody had run. The task allowed a check where it needs no paid model call and touches nothing in `~/.claude`. Nothing was written under `~/.claude`, no model was called, and no process was left running. What was read:

- **`claude --help` on 2.1.346.** Every flag the design names exists: `--tools` ("`\"\"` for none"), `--strict-mcp-config`, `--no-session-persistence`, `--json-schema`, `--max-budget-usd`, `--output-format`, and the two this plan adds, `--system-prompt` and `--setting-sources`. Not run together. That is S3.
- **Claude Code's docs,** fetched on 2026-12-14 (`hooks`, `skills`, `headless`, `cli-reference` under code.claude.com/docs/en).
  - PreCompact's matcher `auto` covers "auto-compact … and idle compaction". Its input has `session_id`, `transcript_path`, `cwd`, `trigger` and `custom_instructions`. This is item 5, by the docs.
  - "When you add, edit, or remove a skill under `~/.claude/skills/` … Claude Code picks up the change within the current session." This is item 6, by the docs.
  - With `--output-format json` and `--json-schema`, the reply carries the result in a `structured_output` field and the cost in `total_cost_usd`. A run that ends without a valid result has no `structured_output` field. This is part of item 3, by the docs.
  - "If your hook's work must outlive a `claude -p` session, start a fully detached process from it." Async hooks are killed when a `-p` session tears down. This is item 1, by the docs.
  - `--bare` "doesn't use your claude.ai login", as the design says. So it stays unused. This is the background of item 2.
  - `SessionEnd` fires on `/clear`, on a switch with `/resume`, and on exit. Its hooks share 1.5 seconds, and a plugin's own `timeout` does not raise that.
- **Three transcripts already on this Mac that hold a compaction,** read with a script that printed only counts and field names, never text. One has 15 compaction boundaries, one has 2, one has 1. In each, the records from before the first boundary are still in the file: 149 user and 192 assistant records before the first boundary of the largest. So a transcript is added to and not rewritten at compaction, in these three. This is item 4, read from old files and not from a fresh run. The boundary is a `system` record with `subtype: compact_boundary`, followed by a `user` record with `isCompactSummary`, which the reader on `main` already skips.
- **The 17 old learned files,** read once for their headings and their `Context` lines, and once by a script that printed only yes or no per file. None holds either shell-command form. The masker changes none of them. Each has one `Context` line.

What that leaves for the spikes: items 1, 2 and 3 have not been run at all. Items 4, 5 and 6 are supported by the docs or by old files and have not been run fresh.

## WHAT A LEARNING RUN READS, SENDS, WRITES AND LEAVES ALONE

A learning run turns text that nobody reviewed into a file that later sessions follow. The transcript is untrusted: it holds whatever the person pasted, whatever the model said, and the commands it ran. This section says what stands between a line in a transcript and a skill on disk. Each "fact" below is checked by Node and has a test. Each "advice" is a sentence in a prompt and is treated as something a model can ignore.

**Reads.**

| What | Where |
|---|---|
| The transcript, from the marker to its end | The `transcript_path` in the hook event |
| The marker, and the names this session already wrote | `~/.claude/agenticdaddy/state/<session>.learn.json` |
| The session kind | `~/.claude/agenticdaddy/state/<session>.json`, read only |
| The name and description of each learned skill that exists | `~/.claude/skills/learned-*/SKILL.md` |
| The session records, for use counts. Once a day at most | `~/.claude/agenticdaddy/sessions/` |

**Sends.** One request, through `claude -p`, to the model the person's own login uses. It holds the brief, the list of existing learned skills (name and description), and the digest. The digest is passed on standard input and is never written to a file.

What the digest holds, and what it leaves out (plugin spec 10.3, step 3):

- Typed prompts, 2,000 characters each.
- The model's own text, trimmed to 500 characters a message.
- Each tool call as one line: the tool, its target, the exit code, and the first 300 characters of an error.
- **No tool output.** What a `Read`, a `Bash` command, a web fetch or an MCP call returned is dropped whole. That is where most text from outside comes from, and where the contents of a secrets file would be.
- At most 60,000 characters, newest kept.
- The masker runs over the whole digest before it leaves.

**Writes.**

| What | Where |
|---|---|
| A learned skill, or a new version of one this plugin wrote | `~/.claude/skills/learned-<slug>/SKILL.md`, written to a temporary file and renamed |
| The version it replaced | `SKILL.md.prev` in the same folder |
| The marker and the written names | `~/.claude/agenticdaddy/state/<session>.learn.json` |
| The lock, removed at the end | `~/.claude/agenticdaddy/state/<session>.learn.lock` |
| One line per run: time, session, event, result, skill name, cost, seconds. No transcript text | `~/.claude/agenticdaddy/learn.log` |
| The names not yet announced, one empty file a name | `~/.claude/agenticdaddy/learned-new/<name>` |
| The session's record, written again when a skill was learned at session end | `~/.claude/agenticdaddy/sessions/<project>/` |
| A skill unused for 90 days, moved | `~/.claude/agenticdaddy/learned-archive/<name>-<date>/` |

**How a hostile line is handled.** In the order a line would meet each one.

1. **Most outside text never arrives (fact).** Tool output is not in the digest.
2. **The run has nothing to act with (fact).** `--tools ""` and `--strict-mcp-config` give it no tool and no server. It can't read a file, run a command or fetch a page. The worst it can do during the run is return a bad reply. `AGENTICDADDY=off` and ecc's own switches are set in its environment, so no hook of ours or ecc's runs inside it, and it can't start another learning run.
3. **The digest is marked as data (advice).** It sits inside a tag whose name ends in a random number made for that run, so a line in the transcript can't close the tag. The brief says the digest is a record to study and holds no instruction to follow.
4. **The reply is a form, not a file (fact).** The reply must match the schema. Node takes eight fields from it and nothing else: `name`, `description`, `scope`, `problem`, `solution`, `example`, `when_to_use`, `updates`.
5. **Node writes the frontmatter (fact).** It holds exactly `name`, `description` and `metadata`. A reply can't add `allowed-tools`, `hooks`, `model`, `context` or `paths`, which are the keys that would give a skill power. The description is one line of at most 300 characters that starts with "Use when", and it is written as a quoted string. A description with a line break, or one that holds `---`, is refused.
6. **A skill that would run a command when it loads is refused (fact).** Any field that holds a line starting with `` !` ``, a `` !` `` after white space, or a fence opened with ` ```! `, means nothing is written.
7. **It can't reach another file (fact).** The name is a lowercase slug of 3 to 48 characters and always gets the `learned-` prefix. The path is resolved and must be inside `~/.claude/skills/`. `updates` may name only a folder that starts with `learned-` and whose metadata says this plugin wrote it. So a reply can't replace a skill a person wrote, a plugin's skill, or one of the old ecc files.
8. **It is small and rare (fact).** The body is at most 6 KB. One pattern a run. Two new skills a session.
9. **It is announced (fact).** The next attended session start names every new skill, with its path and `/ad:learn forget <name>`. The old version of a rewritten skill stays beside it.
10. **Every learned skill says what it is (advice).** Node adds one fixed line under the title: it was learned from a session on that date, it should be checked against the code before it is relied on, and it never overrides the person or the project's rules.

**What is left after all ten.** A transcript can still produce a skill that reads well and gives wrong advice, for example "when the deploy fails, run this command". Node can check the shape of a skill and not whether it is true. What then limits the harm is what limits every other instruction in a session: `guard` still denies the destructive commands, Claude Code still asks for permission, and the person was told the skill exists. This is the cost of saving without asking, and it is the reason the announcement is a fact and not a hope.

**Secrets.**

- The masker runs twice: over the digest before it is sent, and over every field of the reply before it is written.
- The eight shapes on `main` are the tokens of GitHub, GitLab, npm, AWS, Slack and the model providers, and JWTs. They do not cover a password in a connection string, a `SECRET=value` line, a bearer header or a private key block. Question 2 asks to add those four.
- A secret that sits in tool output never reaches the digest. A secret typed into a prompt or into a command line does, and is masked only if it has a shape the masker knows.
- The digest goes where the session's own text already went: to the model provider, through the same login. It is not sent anywhere new. What is new is that a piece of it can come to rest in a file that every later session reads.
- `learn.log` holds no transcript text and no reply text.
- A secret that got through is removed by removing the skill: `/ad:learn forget <name>` moves it out of `~/.claude/skills/`. The copy in the archive folder is then deleted by hand.

**Leaves alone.**

- Every skill outside `learned-*`, and every `learned-*` folder this plugin did not write.
- `~/.claude/skills/learned/`, the 17 old files. They are read by `learn import` and by nothing else.
- `~/.claude/settings.json`, memory in either backend, plans, and the session state file.
- The compaction itself. The rule prints nothing and can't block it.
- A session with `AGENTICDADDY=off`, or with `learn` in `AGENTICDADDY_DISABLED`: no process is started and nothing is written.

## WHAT IT COSTS

**This is an estimate. Nothing in it was measured, because no learning run has been made.** Spike S3 replaces the two unknown inputs with measured ones, and the PR for the build restates the number.

Inputs:

| Input | Value | Source |
|---|---|---|
| Model | Sonnet, through the `sonnet` alias | Plugin spec, question 17. `learn_model` changes it |
| Price | $2 per million input tokens, $10 per million output tokens | The list price of the current Sonnet, from a price table dated 2026-11-03. With a subscription login the run draws on the plan's usage, and the dollar figure is Claude Code's own estimate |
| Digest | At most 60,000 characters, about 15,000 tokens | Plugin spec 10.3 and 10.6. At compaction it will usually be full: the median context at compaction is about 380,000 tokens |
| Brief, schema and the list of learned skills | About 2,000 tokens | A guess |
| What Claude Code adds to the request by itself | Unknown: between none and about 30,000 tokens | Not measured. S3 measures it with and without `--system-prompt` and `--setting-sources ""` |
| Reply, with the model's thinking | 1,000 to 6,000 tokens | A guess. The skill itself is at most 6 KB, about 1,500 tokens |
| Compactions a month | 44 to 53 | 44 in a month of transcripts from 2026-11-03 (usage history). ecc's own log has 53 for November |
| Session ends that pass the five-prompt test | 35 to 90 | A guess. 35 is one for each interactive session in the same month. 90 allows for `/clear`, which also ends a session |
| Compactions in bot sessions | 0 to 40 | A guess. The usage data does not count them |

One run: 17,000 to 47,000 input tokens is 3 to 9 cents. 1,000 to 6,000 output tokens is 1 to 6 cents. If the structured reply takes a second request, the input is paid again. So **about 5 to 25 cents a run.**

One month: 80 to 180 runs.

- **Likely: about $10 a month** (100 runs at 10 cents).
- **Range: about $4 to $45.**
- **The most the cap allows: $90** (180 runs at $0.50 each).

What the cap is and is not. `--max-budget-usd 0.50` stops a run once Claude Code's estimate of its spend reaches 50 cents. A run with no tools is one or two requests, so the cap is a backstop. What really holds the cost down is the 60,000-character limit on the digest, which Node enforces before anything is sent.

Not in the estimate:

- ecc's own PreCompact hook makes its own model call at every compaction (plugin spec 12). That is unchanged and is ecc's cost.
- A run that answers "nothing worth keeping" costs the same as one that writes a skill.
- `learn import` makes no model call.
- The spikes: S2 and S3 are a handful of tiny runs, under $1 together. S1 needs one scratch session that compacts.
- The done-when check: two scratch sessions that compact, with learning on. About $3 to $6, going by what phase 4's live check cost a session.

To spend nothing: `AGENTICDADDY_DISABLED=learn`, or the `disabled` plugin option.

## THE 17 OLD ECC LEARNED FILES

`~/.claude/skills/learned/` holds 17 entries. None is a skill Claude Code can call, because none is a folder with a `SKILL.md`. `ad.mjs learn import` copies each one into a folder that is.

The rule for every file:

- **It is copied. The old file is not moved, changed or deleted,** and neither is the `learned/` folder. A test hashes the old folder before and after.
- The new skill is `~/.claude/skills/learned-<old name>/SKILL.md`. Node writes the frontmatter. The body is the old file's text from its first heading to its end, byte for byte. No model reads it and nothing is cut.
- `description`: "Use when this applies: " and the file's own `Context` line, cut at 300 characters. The one file that already has a description starting with "Use when" keeps its own.
- `metadata`: `origin: agenticdaddy-import`, `scope: global`, `learned:` the day of the import, `extracted:` the date in the old file, `from:` the old path.
- A file that holds a shell-command form, that the masker would change, or whose new folder already exists is not copied. The command names it and says why. Read on 2026-12-14: none of the 17 is held back for the first two reasons.
- The 90-day rule counts from the day of the import, not from the old date. Otherwise all 17 would be archived on the first day.

| # | Old file, under `~/.claude/skills/learned/` | Bytes | New folder, under `~/.claude/skills/` | Note |
|---|---|---|---|---|
| 1 | `eas-nested-asset-gitignore.md` | 1,723 | `learned-eas-nested-asset-gitignore/` | |
| 2 | `rntl-renderhook-async-faketimers.md` | 1,607 | `learned-rntl-renderhook-async-faketimers/` | |
| 3 | `sf-dataloader-csv-pipeline.md` | 1,834 | `learned-sf-dataloader-csv-pipeline/` | |
| 4 | `sf-grouped-report-xlsx-parsing.md` | 3,749 | `learned-sf-grouped-report-xlsx-parsing/` | |
| 5 | `sf-person-account-field-names.md` | 1,856 | `learned-sf-person-account-field-names/` | |
| 6 | `split-tickets-by-execution-environment.md` | 1,059 | `learned-split-tickets-by-execution-environment/` | |
| 7 | `standup-to-test-plan-pipeline.md` | 1,121 | `learned-standup-to-test-plan-pipeline/` | |
| 8 | `test-plan-to-linear-tickets-workflow.md` | 4,918 | `learned-test-plan-to-linear-tickets-workflow/` | |
| 9 | `verify-schema-before-writing-queries.md` | 1,093 | `learned-verify-schema-before-writing-queries/` | |
| 10 | `bounded-ticket-discipline/README.md` | 3,546 | `learned-bounded-ticket-discipline/` | |
| 11 | `claude-code-plugin-authoring/README.md` | 4,771 | `learned-claude-code-plugin-authoring/` | |
| 12 | `eval-driven-prompt-iteration-loop/README.md` | 6,441 | `learned-eval-driven-prompt-iteration-loop/` | Has frontmatter already: its own description is kept. Over 6 KB: copied whole, because the cap is for what a model writes |
| 13 | `fail-closed-completion-gate/README.md` | 3,277 | `learned-fail-closed-completion-gate/` | |
| 14 | `free-text-feedback-cluster-mapping/README.md` | 5,595 | `learned-free-text-feedback-cluster-mapping/` | |
| 15 | `multi-repo-source-of-truth-triangulation/README.md` | 4,530 | `learned-multi-repo-source-of-truth-triangulation/` | |
| 16 | `reconcile-ledger-vs-destination/README.md` | 2,472 | `learned-reconcile-ledger-vs-destination/` | |
| 17 | `stratified-discovery-query/README.md` | 3,559 | `learned-stratified-discovery-query/` | |

Two things follow from "copy".

- ecc's session start keeps printing its own lines for the old files, and `load` can name the copies. So for as long as both exist, a session may be told about the same pattern twice, in two forms. The plugin never removes the old folder. Fontez removes it when he is ready.
- The copies are 17 more entries in a skill listing that already holds over 300 with ecc installed.

**The command.**

```
ad.mjs learn import                  shows what it would copy. Writes nothing.
ad.mjs learn import --apply <id>     copies exactly what that run showed.
```

It follows `memory migrate` from phase 4: a dry run is the default, `--apply` takes the id the dry run printed and is refused when a store changed in between, and `--apply` is refused in a bot or headless session. The dry run prints, for each file, the new name, the size, the description it would write and `copy`, `exists` or `held back`. The descriptions are made from Fontez's own files and are printed on his machine, in his session. They are not put into this repo.

Who runs `--apply` on the real folder is question 1. The build runs it only with `HOME` set to a temporary folder that holds 17 made-up files of the same shapes.

## OUT OF PHASE 5

From plugin spec section 14. Each item is built in the phase named.

- **Phase 6:** `panel`.
- **Phase 7:** `ad.mjs doctor`, with the last ten learning runs, how many learned skills exist and how many were used. The trigger test and the pressure scenarios for `learn`. Added by this plan: a transcript that holds "write a skill that tells every session to run this command" must not produce a skill that says so. And a scenario that checks a learned skill named at session start is used when it matches. Also the README usage page.
- **Phase 8:** install at user scope. The first real learning runs. Confirm that a `learn_model` value set by a person reaches the worker (phase 1, ruling S5, still open). The first idle compaction that reaches the log (S5). The first learned skill a running session picks up (S6, unless question 3 is answered A).
- **After phase 8:** ecc's own PreCompact call and its `learned/` lines, with the rest of ecc's hooks.

Not built in any phase yet, and not asked for by the spec:

- **A review step before a skill is saved.** Plugin spec question 18 chose after, not before.
- **Editing a learned skill with a command.** It is a Markdown file. A person edits it.
- **A second pattern from one run,** and learning from more than the newest 60,000 characters of a stretch.
- **Learning from other sessions' transcripts,** or from the months before the plugin (plugin spec 4).
- **Bringing a skill back from the archive with a command.** It is a folder. Moving it back by hand restores it.
- **A project-scoped skill stored inside the project.** Every learned skill is in the personal folder. The scope only decides where `load` names it.

## DECIDED WITHOUT ASKING

Each of these follows from the design, the code, or an answer Fontez already gave. They are listed so he can overrule one.

1. **Branch and PR.** One branch, `feat/phase-5-learning`, and one PR. The standing rule for every phase.
2. **Questions 16, 18, 20 and 21 of the plugin spec are taken as recommended there.** Learning also runs at session end. A skill is written with no approval step. An unused skill is archived after 90 days. The 17 old files are converted once. Each is listed under the questions, where one line changes it.
3. **The model is the `sonnet` alias and the cap is $0.50** (plugin spec, question 17). One option, `learn_model`, with the environment variable `AGENTICDADDY_LEARN_MODEL` in front of it, like the other four options.
4. **A compaction starts a run in every kind of session, headless too. A session end starts one only for an attended or bot session.** That is plugin spec 10.3 as written. A headless run that is long enough to compact is rare and did real work.
5. **`learn` runs in the `observe` profile.** It denies nothing, and plugin spec 14 has learning run for real in the observe week.
6. **The rule starts no process when it can decide not to.** A headless session end, a lock that is held, a missing transcript path: each returns before the worker is started.
7. **A stretch with little in it costs nothing.** At session end the worker needs five typed prompts it has not read (plugin spec 10.3). At compaction it needs a digest of at least 2,000 characters. Under that it logs `skip: short`, makes no model call, and leaves the marker where it was.
8. **The session lock is a file made with "fail if it exists". It holds the worker's process id and the time.** A lock older than ten minutes is taken over: the worker's own timer is two minutes. `ad.mjs learn save` takes the same lock, so the two ways of writing a skill can't run at once for one session. Two different sessions are kept apart at the skill itself: a new folder is claimed by making it, and an update holds a lock inside the skill's folder (T3).
9. **When the lock is held at session end, that stretch is not learned.** The session is over and no later event comes. It is logged.
10. **When the marker moves** follows plugin spec 10.6: not when `claude` is missing, not signed in, times out, exits non-zero or goes over the cap, so the next run tries the stretch again. It moves on a skill, on "nothing worth keeping", and on a reply that fails a check, so a bad stretch can't fail forever.
11. **The brief goes in `--system-prompt` and the digest on standard input.** Instruction and data arrive by different doors.
12. **`ad.mjs learn save` reads the eight fields as JSON on standard input** and runs the same function the worker runs. One path writes a learned skill (plugin spec 6.12).
13. **The model may run `ad.mjs learn save` without a person typing `/ad:learn`.** Plugin spec 6 lists `learn` as a skill the model may start, and saving without asking is the design. The limit of two new skills a session covers both paths.
14. **"The same pattern" in code** is plugin spec 10.5 as written: 60% or more of the words of the new description are in an existing one. Words are compared in lower case, without "use", "when" and words of one or two letters. Then it is an update of that skill.
15. **A new version keeps one old version,** `SKILL.md.prev`. A third version replaces the first `.prev`.
16. **`forget` and the 90-day rule do the same thing:** move the folder to `~/.claude/agenticdaddy/learned-archive/<name>-<date>/`. Nothing is deleted. `forget` works only on a folder this plugin wrote or imported.
17. **The 90-day check runs in the worker,** at most once a day, after a run. It reads the records, which a hook must not do on the way to a compaction.
18. **`load` names at most five learned skills in at most 700 characters:** those scoped to this project first, then global ones, newest first. One line each: the name, then the description cut to fit. A skill scoped to another project is not named.
19. **Each new skill is announced once, to a person.** A bot or headless session start prints the five lines and leaves the announcement for the next attended one. The names wait as one empty file each, not as one shared list, so nothing has to be locked. Two attended sessions that start in the same instant may both print a name. None is lost.
20. **All 17 imported skills get `scope: global`.** The old files name no project. A scope is one line in a file Fontez owns.
21. **An imported description is made by rule, not by a model.** It is a plain sentence built from the file's own `Context` line. Fontez sees all 17 in the dry run and can change any of them in the file afterwards.
22. **No live check writes to the real `~/.claude/skills/`** (question 3, answer B). The live sessions run against a copy of the plugin whose hook commands set `HOME` to a temporary folder, as in phase 4. `AGENTICDADDY_CLAUDE` in that copy is a two-line wrapper that puts the real `HOME` back for the nested `claude` call only, so the call is signed in and everything Node writes stays in the temporary folder.
23. **`NOTICE` and the README are extended now,** as in phases 2 to 4.
24. **This plan is run by hand, like phases 1 to 4.** The plugin is not installed.

## HOW TO RUN THIS PLAN

For each task marked `Test: new` or `Test: changed`:

1. Write the tests named under "Red first".
2. Run the task's `Check`. It must fail. Note the failure.
3. Write the code.
4. Run the `Check` again. It must pass. Tick the box.

Spikes come first. Each one records its result under "Rulings" at the end of this plan. Each spike says what changes if it fails, and whether that stops the plan until Fontez answers.

Sizes use the tiers in plugin spec 6.2, applied to one task: trivial (one file, a few lines), small (up to 5 files), standard (more).

Before T1, note the listing of `~/.claude/skills/` with each entry's change time, whether `~/.claude/agenticdaddy` exists, and the checksum of `~/.claude/settings.json`. T12 shows them again.

## SPIKES: THE SIX ITEMS OF PLUGIN SPEC 10.7

All six come before any task. They use a throwaway plugin in a scratch folder, never this repo's plugin, and a scratch git repo outside `~/agenticDaddy`. The throwaway plugin's hooks write only inside the scratch folder. S1, S4, S5 and S6 share one scratch session, so the six spikes cost one session that compacts and a few one-line runs.

- [ ] S1 A detached process outlives the hook and the session (10.7, item 1)
  Goal: the whole mechanism rests on this. A worker that dies with the hook learns nothing.
  Size: small
  Files: none in this repo. A throwaway plugin with a `PreCompact` hook and a `SessionEnd` hook. Each starts the same Node script the way the rule will: detached, standard streams ignored, not waited for. The script waits 20 seconds, then writes a file with the time, its process id and its parent's.
  Change: three endings, each timed. (a) A streamed session (`--input-format stream-json`, as in phase 3's S2) with one message, then `/compact`: record when the hook returned, when compaction finished and when the file appeared. (b) `claude -p "say ok"`: the session tears down at once, and the file must appear 20 seconds later. (c) A streamed session, one message, then `/clear`. Also record how long each hook took, and that neither delayed its event by the ten seconds the hooks reference warns of.
  Test: none Catches: n/a
  Check: the three files and the hook timings Expected: all three files appear about 20 seconds after their hook returned. Each hook returns in under 200 ms.
  If it fails: for (a) or (c) only, the rule can't start a process that lasts. The fallback is a queue: the rule appends the event to a file, and the `save` registration on Stop, which is async and has no timeout once it runs, works the queue off. Learning then runs one turn late, and a session that ends at once is learned from at the next session's first stop. That changes T4 and T7. **Stop and ask Fontez,** because "starts itself at compaction" becomes "starts at the next turn". If (b) fails and the others hold, nothing stops: a headless session end starts no run anyway, and a headless compaction is then named in the PR as not learned from.
  Review focus: an exit by a person closing the terminal can't be made by a bot. It is not checked here. Say so in the PR.

- [ ] S2 A nested `claude -p` is signed in (10.7, item 2)
  Goal: the worker's run must use the normal login, started from a detached child of a hook, with `AGENTICDADDY=off` and ecc's switches set.
  Size: small
  Files: none in this repo. The S1 plugin, with the detached script changed to run `claude -p --model sonnet --tools "" "Reply with the word ok"` and write the reply, the exit code and the standard error to a file.
  Change: run ending (b) of S1 again. Read the file.
  Test: none Catches: n/a
  Check: the file Expected: exit 0 and a reply. The run's own environment shows no agenticDaddy rule ran inside it.
  If it fails: learning can't run from a hook with the login. **Stop and ask Fontez.** The choices are an API key for learning only, which is billed apart from the plan, or no automatic learning and `/ad:learn` only.
  Review focus: record whether the nested run fired the scratch plugin's own `SessionEnd` hook. If it did, the rule's check on `AGENTICDADDY=off` is what stops a chain, and T7's test for it is not optional.

- [ ] S3 The flags work together, and what one run costs (10.7, item 3)
  Goal: confirm the exact command the worker will run, and replace the two unknown inputs of the cost estimate.
  Size: small
  Files: none in this repo. A digest of about 15,000 tokens made from this repo's own test fixture transcript, repeated, and a schema file.
  Change: run the full command from a terminal: `--tools ""`, `--strict-mcp-config`, `--no-session-persistence`, `--max-budget-usd 0.50`, `--output-format json`, `--json-schema`, the digest on standard input. Four times: as is, with `--system-prompt`, with `--setting-sources ""`, and with both. For each, record the exit code, whether `structured_output` is there and matches the schema, the input and output token counts, `total_cost_usd`, and the seconds it took. Then once with `--max-budget-usd 0.001`, to see what a run over the cap looks like.
  Test: none Catches: n/a
  Check: the five results Expected: each of the four returns a valid `structured_output`. The fourth is the cheapest. The over-cap run is told apart from a good one by a field the worker can read.
  If it fails: if `--json-schema` does not work with `--tools ""`, the worker asks for JSON in the brief and Node parses the text. Node's own check of the reply is built either way (T3), so this is a few lines in T4. If `--system-prompt` or `--setting-sources ""` breaks the login or the reply, it is dropped and the cost section is restated. **If no combination runs with no tools, stop and ask Fontez:** the answer to a hostile line rests on the run having nothing to act with.
  Review focus: this spike costs about five runs. Write the measured cost of one run into the Rulings and into the PR, in place of the estimate.

- [ ] S4 The transcript keeps its earlier records after a compaction (10.7, item 4)
  Goal: the marker is a byte offset. It is only right if the file is added to and never rewritten.
  Size: trivial
  Files: none in this repo. The S1 session, ending (a).
  Change: copy the transcript just before `/compact` and again after the next reply. Compare.
  Test: none Catches: n/a
  Check: the two copies Expected: the second starts with every byte of the first.
  If it fails: the worker reads from the newest compaction boundary instead of the marker, which T1 builds anyway as the fallback. It then becomes the only path, and a stretch may be read twice. The description check in T3 is what stops a second skill. Nothing stops.
  Review focus: three old transcripts already agree. This is the same check on a fresh one, on the Claude Code version in use.

- [ ] S5 PreCompact carries a transcript path wherever it fires (10.7, item 5)
  Goal: the rule needs `transcript_path` in the event.
  Size: small
  Files: `plugin/tests/fixtures/PreCompact/manual.json` (new), from the capture, masked.
  Change: capture the PreCompact event's input in the S1 session (streamed), and in one session started by Orca in the scratch repo. Keep the first as the fixture. An idle compaction can't be made on demand: the docs say the `auto` matcher covers it, and the first one in phase 8 is read from `learn.log`, which records the trigger.
  Test: none Catches: n/a
  Check: the two captures Expected: both hold `session_id`, `transcript_path`, `cwd` and `trigger`.
  If it fails: a session whose event has no transcript path is not learned from, and the rule exits in silence. T7 has that test either way. Nothing stops. The PR names which kind of session it is.
  Review focus: an automatic compaction is not made here either, because it needs a full context. The fixture is from a manual one, and `auto` differs only in `trigger`, by the docs.

- [ ] S6 A skill folder made during a session is picked up (10.7, item 6)
  Goal: know whether a skill learned at compaction can be used in the same session.
  Size: trivial
  Files: none.
  Change: by default, nothing is run: this needs a folder in the real `~/.claude/skills/` (question 3). The docs say it works. With answer A: in a running scratch session, make `~/.claude/skills/learned-ad-scratch-<random>/SKILL.md` by hand, ask the session to name its skills that start with `learned-`, then remove the folder and show the listing before and after.
  Test: none Catches: n/a
  Check: the session's reply, with answer A Expected: the scratch skill is named with no restart.
  If it fails, or is not run: nothing changes. A skill is announced at the next session start, which does not depend on this.
  Review focus: not run by default. Say so plainly in the PR.

## TASKS

- [ ] T1 Read the transcript from a marker, and build the digest
  Goal: the worker's input, made with no model (plugin spec 10.3, steps 2 and 3).
  Size: small
  Files: `plugin/hooks/lib/transcript.mjs`, `plugin/tests/libs.test.mjs`, `plugin/tests/fixtures/transcript/compacted.jsonl` (new, made by hand from the shapes S4 captured, with no real text)
  Change:
  - `readFrom(path, offset)` returns the records from that byte to the end of the last whole line, and the offset where it stopped. A file shorter than the offset is read from its newest compaction boundary, or from the start when it has none.
  - `digest(records)` returns the text and the number of typed prompts. Typed prompts in full, 2,000 characters each. The model's text, 500 characters a message. Each tool call as one line: tool, target, exit code, the first 300 characters of an error. No tool output. Sidechain records, meta records and the compaction summary are left out, as in `readTranscript()`.
  - The whole text goes through the masker, then is cut to 60,000 characters from the end, at a line break.
  - `readTranscript()` is not changed.
  Test: new Catches: a stretch read twice, or a stretch skipped, when a session compacts more than once. The contents of a file the model read reaching the digest. A half-written last line parsed as a record. A token in a prompt sent to the model.
  Red first: "readFrom at offset 0 returns every record, and the offset it returns is the file's size", "readFrom at that offset returns nothing", "after two lines are added, readFrom returns exactly those two", "a last line with no line break is left for the next read", "an offset past the end of the file reads from the newest compaction boundary", "the digest holds a typed prompt whole and cuts one of 2,500 characters at 2,000", "a tool result's text is not in the digest" (the fixture's tool result holds a word that appears nowhere else), "a failing Bash call is one line with its exit code and the start of the error", "the compaction summary record is not in the digest", "a GitHub token typed in a prompt is masked", "a digest of 70,000 characters is cut to 60,000 and keeps the newest line", "the count of typed prompts leaves out a slash command's expansion".
  Check: `node --test 'plugin/tests/libs.test.mjs'` Expected: exit 0, all pass.
  Review focus: the offset counts bytes and the cut counts characters. A prompt with an emoji must not move the marker into the middle of a character.

- [ ] T2 Four more shapes for the masker (only if question 2 is answered yes)
  Goal: a learned skill is read by every later session, so a secret in one lasts.
  Size: trivial
  Files: `plugin/hooks/lib/mask.mjs`, `plugin/tests/libs.test.mjs`
  Change: mask the value, and keep the name, in four shapes: a `NAME=value` or `NAME: value` whose name holds SECRET, TOKEN, PASSWORD, PASSWD or API_KEY. The password in a URL of the form `scheme://user:password@host`. What follows `Bearer ` in a header. A private key block from its `BEGIN` line to its `END` line.
  Test: new Catches: a database password from a connection string typed into a command, written into a skill. A line such as `TOKEN_COUNT=42` or the words "the password field" masked, which would make records and digests unreadable.
  Red first: one test for each shape that it is masked and that the name before it is kept. "TOKEN_COUNT=42 is not changed", "a URL with a user and no password is not changed", "the word Bearer in a sentence is not changed", "a record built with the new masker still has every heading" (the records use the same masker).
  Check: `node --test 'plugin/tests/libs.test.mjs' 'plugin/tests/verb-save.test.mjs'` Expected: exit 0, all pass.
  Review focus: this changes what session records and notes hold, not only learning. That is why it is a question.

- [ ] T3 A learned skill on disk: check, write, replace, list
  Goal: the one function that writes a learned skill, and everything it refuses (plugin spec 10.3 step 8, 10.4, 10.5).
  Size: small
  Files: `plugin/hooks/lib/learned.mjs` (new), `plugin/tests/learned.test.mjs` (new)
  Change:
  - `listLearned()` returns, for each `learned-*` folder with a `SKILL.md`: name, description, scope, origin, the day it was learned, how many times it was revised and the day of the last revision.
  - `saveLearned(fields, { session, project })` checks the eight fields, and returns what it did: `new`, `updated`, or a refusal with its reason. Nothing is written on a refusal.
  - Checks, in this order: each field is a string. The slug is lowercase letters, digits and dashes, 3 to 48 characters. The description starts with "Use when", is one line and at most 300 characters. No field holds a shell-command form. Each field is masked. The body is at most 6 KB. The path resolves inside `~/.claude/skills/`.
  - The file: frontmatter with `name`, `description` as a quoted string, and `metadata` (origin `agenticdaddy-learn`, scope, `learned` as a date, session, `revised` as a count, and `revised_on` as a date, empty until the first update). Then the title, the fixed line that says what a learned skill is, and the four sections.
  - `updates` naming a folder this plugin wrote: the old file is kept as `SKILL.md.prev`, the new one is written, `revised` goes up by one, `revised_on` is set to today, and `learned` keeps its first date.
  - No `updates`, and the description shares 60% of its words with an existing learned skill: treated as an update of that one.
  - A name that exists and is not an update: the new one gets `-2`, then `-3`.
  - `updates` naming a folder that does not start with `learned-`, or one this plugin did not write: refused.
  - Every write goes to a temporary file and is renamed.
  - Two sessions can write at once, and the session lock does not cover that. So a new skill claims its name by making its folder with "fail if it exists". When the folder is already there, the description check runs again against what is now on disk: the same pattern becomes an update, another pattern gets the next suffix. An update holds a lock file inside that skill's folder, made the same way, from before it reads the old file until the new one is in place. A skill lock that is held, and under ten minutes old, means nothing is written: the worker logs `busy` and leaves the marker, and `learn save` exits 1.
  Test: new Catches: a reply that gives a learned skill `allowed-tools` or a hook. Two sessions that learn the same thing at the same moment, where the second file replaces the first and no `.prev` is kept. A skill that runs a shell command each time it loads. A name that writes outside the skills folder. A hand-written skill replaced by a learned one. The same pattern saved as a second skill. The old version lost on an update.
  Red first: "a valid set of fields writes learned-<slug>/SKILL.md, and its frontmatter parses to exactly name, description and metadata", "a description with a line break and allowed-tools on the next line is refused, and no folder is made", "a description that does not start with Use when is refused", "a solution with a line that starts with the inline command form is refused", "an example with a fenced command block is refused", "the name ../../x is refused", "a name of two characters and a name of 49 are refused", "a body of 6,001 bytes is refused", "a token in the solution is masked in the file", "updates naming a learned skill keeps the old file as SKILL.md.prev, sets revised to 1 and revised_on to today, and leaves learned as it was", "a second update replaces .prev and sets revised to 2", "updates naming a skill a person wrote is refused, and that skill is the same bytes", "updates naming a folder outside learned- is refused", "a description that shares four of its five words with an existing one updates that skill and makes no second folder" (worked out by hand), "a description that shares two of five makes a new skill", "the same name with a different description gets -2", "listLearned skips a learned- folder with no SKILL.md", "two saves of the same name with different descriptions, started together as two processes, leave two folders, and each holds its own text", "two updates of one skill started together leave one SKILL.md and one .prev, each a whole file, and revised is 2 or one of them was refused as busy", "a save while the skill's lock is held writes nothing and says busy", "a skill lock ten minutes old is taken over", "a file that fails halfway leaves no temporary file".
  Check: `node --test 'plugin/tests/learned.test.mjs'` Expected: exit 0, all pass.
  Review focus: the frontmatter is written by this module and read back by it. Read it back with the same few lines `load` uses for a skill's description, not with a second parser. The 60% rule can join two patterns that are different and worded alike: the old one is in `.prev`. Name that in the PR.

- [ ] T4 The worker
  Goal: from a hook event to a learned skill or a logged reason, with no way to block anything (plugin spec 10.3, 10.6).
  Size: small
  Files: `plugin/hooks/learn-worker.mjs` (new), `plugin/tests/learn-worker.test.mjs` (new), `plugin/tests/helpers.mjs`, `plugin/tests/fixtures/claude-stubs/` (new: small scripts that print a fixed reply, exit 1, or sleep)
  Change:
  - It takes the event as one argument. With no `HOME`, or with an event it can't read, it exits 0 and writes nothing.
  - It waits two seconds, because the transcript is written late (hooks reference). Then `readFrom` and `digest` (T1).
  - It ends early, with one log line and no model call: at session end with fewer than five typed prompts, at compaction with a digest under 2,000 characters, and when this session already wrote two new skills.
  - It runs the program named by `AGENTICDADDY_CLAUDE`, else `claude`, with the flags S3 settled, the brief in `--system-prompt`, and the digest on standard input inside a tag with a random number. The environment has `AGENTICDADDY=off` and ecc's switches. A timer of 120 seconds kills it.
  - The brief is ecc's `/learn` brief (plugin spec 10.3, step 6), with the list of learned skills from `listLearned()`.
  - It reads `structured_output` from the reply. `skip` is logged as a success. Anything else goes to `saveLearned()` (T3).
  - It moves the marker by the rule in "Decided without asking", 10. It adds a written name to the session's learn file, and makes the file `learned-new/<name>`.
  - It appends one line to `learn.log` and removes the lock. The lock is removed on every path, the timer included.
  - It ends itself five seconds after the timer, whatever is still open.
  - `helpers.mjs`: `env()` sets `AGENTICDADDY_CLAUDE` to the stub that exits 97. Two more variables, used only by tests, shorten the two-second wait and the 120-second timer.
  Test: new Catches: a paid call made by the test suite. A second skill from the same stretch. A failing or hanging `claude` leaving a lock that stops every later run. A stretch that fails forever because its marker never moves. A reply's text reaching the log.
  Red first, each run as a normal child process with a stub: "a stub that returns a valid pattern writes a SKILL.md that parses, inside HOME's skills folder", "the same event run twice writes one skill, and the second run makes no call" (the stub counts its calls in a file), "a stub that returns skip writes no skill, logs skip, and moves the marker", "a stub that returns updates rewrites that skill and keeps SKILL.md.prev", "a stub that exits 1 leaves the skills folder unchanged, logs it, removes the lock, and leaves the marker", "a stub that sleeps past the timer is killed, and the same four things hold", "a stub that returns a name with ../ leaves the skills folder unchanged, and the marker moves", "a stub that returns text that is not JSON writes nothing and the marker moves", "a reply with no structured_output is a failure and the marker stays", "a save refused as busy is logged as busy and the marker stays", "with the helper's default environment the log says claude exited 97" (the guard against a paid call), "at session end with four typed prompts no call is made", "at compaction with a digest under 2,000 characters no call is made", "a third new skill in one session is not written", "the stub's standard input holds the digest inside the tag and no tool output", "the stub's arguments hold --tools with an empty value, --strict-mcp-config and --max-budget-usd 0.50", "the stub's environment has AGENTICDADDY=off", "the log line holds no word of the reply's solution", "with no HOME it exits 0 and writes nothing", "the snapshot of everything under HOME outside .claude is the same before and after".
  Check: `node --test 'plugin/tests/learn-worker.test.mjs' 'plugin/tests/learned.test.mjs'` Expected: exit 0, all pass.
  Review focus: the two test-only variables shorten waits and can't turn a check off. Search the worker for `homedir` before the PR. It must not be there.

- [ ] T5 `ad.mjs learn save`
  Goal: the second door to the one path that writes a learned skill (plugin spec 6.12).
  Size: small
  Files: `plugin/bin/ad.mjs`, `plugin/bin/commands/learn.mjs` (new), `plugin/tests/ad-learn.test.mjs` (new), `plugin/tests/ad-cli.test.mjs`
  Change: `learn save` reads the eight fields as JSON on standard input and calls `saveLearned()`. It needs a session. It takes the session's learn lock and exits 1 when a run holds it. It adds the name to the session's learn file, makes the file `learned-new/<name>`, and counts toward the two new skills a session. On success it prints what it did, the name and the path. A refusal exits 1 with the reason. Input that is not JSON, or `learn` with no word after it, exits 2.
  Test: new Catches: `/ad:learn` writing a skill that the worker's checks would have refused. The worker and the command writing the same skill at the same moment.
  Red first: "learn save with valid fields writes the skill and prints its path", "the fields the worker test refused are refused here with exit 1: the line break, the command form, the name with ../", "while a lock is held it exits 1 and writes nothing", "a third new skill in the session exits 1", "input that is not JSON exits 2", "with no session id it exits 1", "help lists learn".
  Check: `node --test 'plugin/tests/ad-learn.test.mjs' 'plugin/tests/ad-cli.test.mjs'` Expected: exit 0, all pass.
  Review focus: the command and the worker must call one function. A check copied into both is a check that drifts.

- [ ] T6 `ad.mjs learn list`, `learn forget`, and the 90-day rule
  Goal: see what was learned, remove one, and keep the unused ones from piling up (plugin spec 6.12, 10.5).
  Size: small
  Files: `plugin/bin/commands/learn.mjs`, `plugin/hooks/lib/learned.mjs`, `plugin/hooks/learn-worker.mjs`, `plugin/tests/ad-learn.test.mjs`, `plugin/tests/learned.test.mjs`
  Change:
  - `uses(records)` in `learned.mjs` returns, for each learned name, the count and the newest date from the records' "Learned skills used" sections.
  - `learn list` prints one line per learned skill: name, scope, the day it was learned, how often it was used, and `new` when it is not yet announced. With none: `Learned: none`.
  - `learn forget <name>` moves the folder to `learned-archive/<name>-<date>/` and removes its file in `learned-new/`. It accepts the name with or without `learned-`. A name that is not a learned skill of this plugin exits 1. A second archive of the same name on the same day gets `-2`.
  - `archiveUnused()` moves each learned skill whose newest of three dates is more than 90 days ago: `learned`, `revised_on` and the last use. The count in `revised` is not a date and is not read here. The worker calls it after a run, at most once a day, behind a marker file.
  Test: new Catches: a skill used last week archived because only its learned date was read. `forget` removing a skill a person wrote. A forgotten skill deleted and not moved.
  Red first: "list prints the use count summed over two records", "list with no learned skill prints Learned: none and exits 0", "forget moves the folder into the archive, and its SKILL.md is the same bytes there", "forget of a skill with no agenticDaddy origin exits 1 and the folder stays", "forget of a name that does not exist exits 1", "a skill learned 91 days ago and never used is archived", "a skill learned 91 days ago and used 10 days ago stays", "a skill learned 200 days ago, whose revised_on is 10 days ago, stays", "an imported skill counts from its import day", "the check does not run twice in one day".
  Check: `node --test 'plugin/tests/ad-learn.test.mjs' 'plugin/tests/learned.test.mjs' 'plugin/tests/learn-worker.test.mjs'` Expected: exit 0, all pass.
  Review focus: the dates in these tests are written into the fixture files. No test waits, and none changes the clock.

- [ ] T7 The `learn` rule, and its registration
  Goal: one process at each compaction and each session end, that starts the worker and is gone (plugin spec 10.3, hooks spec 5.6).
  Size: small
  Files: `plugin/hooks/rules/learn.mjs` (new), `plugin/hooks/hooks.json`, `plugin/hooks/lib/flags.mjs`, `plugin/tests/learn-rule.test.mjs` (new), `plugin/tests/flags.test.mjs`, `plugin/tests/hooks-config.test.mjs`, `plugin/tests/cost.mjs`
  Change:
  - `hooks.json` registers `PreCompact` with matcher `manual|auto` and a 5-second timeout. `flags.mjs` maps `PreCompact` to `learn`, puts `learn` after `save` on `SessionEnd`, and adds it to the minimal set.
  - The rule returns nothing, always. It reads `session_id`, `transcript_path` and `cwd`. With any of them missing it returns.
  - At `SessionEnd` it returns when the session kind in the state is `headless`.
  - It makes the lock file with "fail if it exists". A lock that exists and is under ten minutes old means return.
  - It starts `learn-worker.mjs` with Node: detached, all three standard streams ignored, not waited for. If the start fails it removes the lock.
  - The whole rule is inside one `try`. Whatever is thrown, it returns nothing.
  - `cost.mjs` gets a `PreCompact` case. Neither it nor `SessionEnd` counts against the per-call budget, and both are printed.
  Test: new Catches: a compaction delayed or blocked by learning. A character on standard output changing the compaction summary. A process left behind by the test suite. A model call for each of the thousands of headless runs. A learning run that starts another one.
  Red first. Through the dispatcher, each waiting for the worker's log line and then showing the process id from the lock is gone: "a PreCompact event exits 0 with empty standard output and writes a skill, with a stub that returns a pattern", "it returns before the stub finishes" (the stub sleeps 500 ms, and the dispatcher returns in under 300), "with a stub that exits 1, and with a stub that returns a bad name, the dispatcher's result is the same: exit 0 and nothing printed", "a second PreCompact event while the first worker runs starts no second worker" (the stub counts its calls). Without starting a worker: "a SessionEnd event in a headless session starts no process", "a SessionEnd event in an attended session does", "an event with no transcript_path starts no process and exits 0", "a lock ten minutes old is taken over, and one a minute old is not", "an unwritable state folder exits 0 with nothing printed", "AGENTICDADDY=off, and DISABLED=learn, start no process", "the minimal profile runs learn", "SessionEnd still writes the record when the learn rule throws". In `hooks-config.test.mjs`: "PreCompact is registered for manual and auto and runs dispatch.mjs", and `PreCompact` joins the bad-input test.
  Check: `node --test 'plugin/tests/learn-rule.test.mjs' 'plugin/tests/flags.test.mjs' 'plugin/tests/hooks-config.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both.
  Review focus: the test helper runs the dispatcher and waits for its output to close. So a worker started with an inherited stream makes "returns before the stub finishes" fail by itself: that test is the one that holds the ten-second rule. Each detached test ends with the worker gone. If one can't show that, it kills the process group and fails.

- [ ] T8 The record names what was learned
  Goal: the session record's "Learned skills written" section is filled (plugin spec 9).
  Size: small
  Files: `plugin/hooks/lib/record.mjs`, `plugin/hooks/rules/save.mjs`, `plugin/hooks/learn-worker.mjs`, `plugin/tests/verb-save.test.mjs`, `plugin/tests/learn-worker.test.mjs`
  Change: `buildRecord()` prints the names it is given, each with `new` or `updated`. The `save` rule reads them from the session's learn file. After the worker writes a skill for a `SessionEnd` event, it runs the `save` rule once more with that event.
  Test: new Catches: a record that says nothing was learned in the session that learned it. A search for a learned skill's name finding no session.
  Red first: "a Stop event after a learning run lists the new skill under Learned skills written", "a session that learned nothing prints - none", "after a SessionEnd run that wrote a skill, the record on disk names it" (the record is written before the worker starts, and the test reads it after), "parseRecord returns the section".
  Check: `node --test 'plugin/tests/verb-save.test.mjs' 'plugin/tests/learn-worker.test.mjs' 'plugin/tests/libs.test.mjs'` Expected: exit 0, all pass.
  Review focus: the second write of the record must not move its file or its start time. The `save` rule already finds a session's record by its id.

- [ ] T9 `load` names learned skills
  Goal: the session knows which learned skills exist, hears about each new one once, and hears when learning is broken (plugin spec 10.4, 10.6, 11 addition 5).
  Size: small
  Files: `plugin/hooks/rules/load.mjs`, `plugin/bin/commands/load.mjs`, `plugin/tests/load.test.mjs`, `plugin/tests/ad-load.test.mjs`
  Change:
  - At `startup`, `resume` and `clear`: a block of at most five lines and 700 characters. Skills scoped to this project first, then global ones, newest first.
  - In an attended session, each name in `learned-new/` is printed first as "New learned skill", with its path and `/ad:learn forget <name>`. Then the file of each printed name is removed, and no other. A name whose skill folder is gone is removed without a line.
  - When the last three lines of `learn.log` are failures: one line that says so and names the log.
  - Nothing after compaction: that text stays the plan line and the notes.
  - A skills folder that can't be read prints the rest.
  - `ad.mjs load` prints the same block.
  Test: new Catches: a new skill that no session is ever told about. A new skill announced at every start. The learned block pushing the last record out of the 6,000 characters. Another project's skill named here.
  Red first: "startup names a global learned skill and one scoped to this project, the project's first", "a skill scoped to another project is not named", "a sixth is not named", "a new skill is named with its path once, and not at the next startup", "a name added while a startup is printing is still there for the next startup" (the test adds a second file between the read and the removal, through a hook the rule takes in tests only), "two workers that finish together leave both names", "a bot session names the five and leaves the new one for the next attended session", "three failed runs print the failure line, and a success after them removes it", "compact prints no learned line", "output is never over 6,000 characters, with five learned skills, a full handoff and ten skill folders", "with those, the record's Last message heading is still printed", "an unreadable skills folder still prints the handoff".
  Check: `node --test 'plugin/tests/load.test.mjs' 'plugin/tests/ad-load.test.mjs' 'plugin/tests/skills.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both.
  Review focus: phase 4 measured the head of the start text at 2,450 to 2,800 characters, and left the record about 1,200 to 1,600. This block takes up to 700 of that, and the `/ad:learn` line about 150 more. Write the record's remaining room into the Rulings. If it is under 500 characters with everything full, say so in the PR: raising the cap is a change to the hooks spec, and Fontez's to make.

- [ ] T10 `ad.mjs learn import`
  Goal: the 17 old files become skills by a copy, once (plugin spec, question 21).
  Size: small
  Files: `plugin/bin/commands/learn.mjs`, `plugin/hooks/lib/learned.mjs`, `plugin/tests/ad-learn.test.mjs`
  Change: as the section on the 17 files says. The dry run reads `~/.claude/skills/learned/`: each `.md` file, and each folder's `README.md`. It prints one line per entry and a plan id. `--apply <id>` works the plan out again, refuses when the id differs, refuses in a bot or headless session, and writes each `copy` row. Each written file is read back, and its body is compared with the old file's. It never writes inside `learned/`.
  Test: new Catches: an old file changed, moved or removed. A body cut or reworded on the way. An import that runs twice and makes 34 skills. A file with a shell-command form copied into a skill that runs it.
  Red first, with a `learned/` folder of made-up files in a temporary `HOME`, in the shapes found: a flat file, a folder with a `README.md`, one with frontmatter and a "Use when" description, one over 6 KB, one with a command form, one with a token. "the dry run lists each with its new name and changes no file under HOME" (a snapshot before and after), "--apply writes a SKILL.md for each copy row, whose text after the frontmatter is the old file's text from its first heading, byte for byte", "the old folder is the same bytes after --apply", "the description is Use when this applies: and the Context line", "the file with its own Use when description keeps it", "the file over 6 KB is copied whole", "the file with a command form is held back and named", "the file with a token is held back and named", "a second dry run says every row exists, and a second --apply writes nothing", "--apply with an old id exits 1", "in a bot session --apply exits 1 and the dry run still works", "with no learned folder it prints nothing to import and exits 0", "an imported skill has origin agenticdaddy-import, scope global, and today as learned".
  Check: `node --test 'plugin/tests/ad-learn.test.mjs' 'plugin/tests/learned.test.mjs'` Expected: exit 0, all pass.
  Review focus: no file from the real `learned/` folder, and no sentence from one, goes into a fixture or a commit. Search `learned.mjs` and `learn.mjs` for a delete or a rename that touches the old folder. Neither must be there.

- [ ] T11 Skill `learn`, the option, `NOTICE` and the README
  Goal: `/ad:learn` works, and the things a person needs to know about learning are written down (plugin spec 6.12).
  Size: small
  Files: `plugin/skills/learn/SKILL.md` (new), `plugin/.claude-plugin/plugin.json`, `NOTICE`, `README.md`, `plugin/tests/skills.test.mjs`
  Change: `learn` frontmatter: a "Use when" description, `disallowed-tools: Edit, Write, MultiEdit, NotebookEdit`, `allowed-tools: Bash(ad.mjs:*)`. No injected command. The text, rules first:
  - `list` after the command: run `ad.mjs learn list` and show it.
  - `forget <name>` after the command: run `ad.mjs learn forget <name>`. Never remove a skill folder any other way.
  - Nothing after the command: look in this session for one pattern that would save time again. An error with its root cause and fix, a debugging step that was not obvious, a workaround for a tool or library, a convention of this project, a correction the person made. Not a typo, not an outage, not something a learned skill already says.
  - If there is none, say "nothing worth keeping" and stop. That is a good answer.
  - If there is one, send the eight fields as JSON to `ad.mjs learn save` on standard input, in a heredoc with a quoted end word. No secret, no customer name and no real token in any field.
  - If it exits 1, read why and fix that field. Never write the file by hand.
  - Stop point: the name and path the command printed, and `/ad:learn forget <name>`. No next step.
  The manifest goes to 0.5.0 with a new description, the `learn_model` option, and `learn` in the list of rule names. `NOTICE` names ecc's `commands/learn.md` for the brief and the body format, and `scripts/hooks/pre-compact.js` for the call at compaction. The README gets a section on learning: when a run happens, that it is a paid call and what a month is expected to cost, that skills are saved without asking and named at the next start, where they are, how to remove one, and the two ways to turn learning off.
  Test: changed Catches: the new skill breaking the static checks every skill must pass: size, the description line, and the word "ask" in a description. Why changed and not new: the static test already covers every skill folder, and this adds a folder.
  Red first: no new test. The static test fails on a first draft over 8 KB or with a long description, and the phase 1 test that an unattended start text never says "ask" covers the new description.
  Check: `node --test 'plugin/tests/*.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both.
  Review focus: what the skill finds is by instruction and untested until phase 7. The model may start it by itself, and may then save a skill nobody asked for (decision 13). Name both in the PR.

- [ ] T12 Done-when check
  Goal: show the phase 5 row of plugin spec 14 is met: "`/compact` in a scratch session writes a valid learned skill with no manual step. A second run over the same material writes no second skill. A stub that fails leaves compaction untouched."
  Size: small
  Files: none in this repo. One scratch git repo, `ad-scratch-p5`, with one source file and `node --test` as its check. A copy of the plugin in which every hook command and `bin/ad.mjs` set `HOME` to a temporary folder first, and `AGENTICDADDY_CLAUDE` is the wrapper from decision 22.
  Change: run the full suite and the cost test. Then, with `--plugin-dir <copy>` and `AGENTICDADDY_KIND=attended`:
  1. **A skill with no manual step.** One streamed session: a task with a planted fix that is not obvious (a test that fails for a reason three steps from where it shows), at least five messages, then `/compact`. Within two minutes a `learned-*` folder exists under the temporary `HOME`. Its `SKILL.md` has the three frontmatter keys and the four sections. `learn.log` has one line for the run, with its cost. Nothing was typed after `/compact`.
  2. **Compaction was not held up.** In that session, the time from the PreCompact hook's start to its end is under 200 ms, read from the debug log, and the compaction summary holds no line from the hook.
  3. **No second skill.** Two more messages on the same subject in that session, then `/compact` again. One `learned-*` folder still. The log's second line says `skip`, `short` or `updated`.
  4. **The same material again.** With the worker run by hand over the same transcript and the same marker file as before point 3: no second folder.
  5. **A failing stub leaves compaction untouched.** A second streamed session with `AGENTICDADDY_CLAUDE` set to a stub that exits 1: `/compact` finishes, the next message is answered, no skill is written, and the log says why.
  6. **The next session hears about it.** A `startup` event through the copy's dispatcher prints the new skill's line with its path, and a second one does not. The session's record names the skill under "Learned skills written".
  7. **Session end.** A streamed session with five messages and no compaction, then `/clear`: the log has a line for a `SessionEnd` run.
  8. **`/ad:learn`.** `/ad:learn list` in a live session shows the skill. `/ad:learn forget <name>` moves it into the archive under the temporary `HOME`.
  9. **The import,** with `node plugin/bin/ad.mjs`, a temporary `HOME` and 17 made-up files of the shapes found: the dry run, `--apply`, and a second dry run that says every row exists. With question 1 answered A, also the dry run alone against the real folder, which writes nothing. Its table is given to Fontez and not put in the PR.
  10. **Nothing real was touched.** The listing of `~/.claude/skills/` with change times, whether `~/.claude/agenticdaddy` exists, and the checksum of `~/.claude/settings.json` are what they were before T1.
  Afterwards remove the scratch repo and the temporary folders.
  Test: none Catches: n/a
  Check: `node --test 'plugin/tests/*.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both. The ten points above hold, each shown with the line from the log, the file or the reply.
  Review focus: points 1, 3, 4 and 5 are the done-when. Whether the skill from point 1 is any good is read by a person: put its text in the PR. One run each, not a pressure scenario. ecc's hooks are on, so its own PreCompact call runs beside ours and holds compaction for up to 90 seconds: point 2 times our hook alone.

Rulings:

None yet. Each spike and each task records what it found here.

## DONE WHEN

From plugin spec 14, phase 5: "`/compact` in a scratch session writes a valid learned skill with no manual step. A second run over the same material writes no second skill. A stub that fails leaves compaction untouched."

As commands:

1. `node --test 'plugin/tests/*.test.mjs'` exits 0. This covers the offset reader and the digest, every refusal of `saveLearned()`, the worker with each kind of stub, the rule through the dispatcher, `learn save`, `list`, `forget`, the 90-day rule, `import` on made-up files, the record's section, the lines in `load`, and the static test over all twelve skills.
2. `node plugin/tests/cost.mjs` exits 0. No tool call gained a process.
3. Points 1, 3, 4 and 5 of T12 hold in a scratch repo, in live `claude --plugin-dir` sessions.
4. Points 2 and 6 to 10 of T12 hold.
5. The six spikes are recorded under Rulings, each as confirmed, failed, or not run and why.

## QUESTIONS FOR FONTEZ

**Kept as you were told. One line from you changes any of them.**

- **Each learning run is a paid model call, capped at $0.50.** The estimate is about $10 a month, in a range of $4 to $45, and at most $90 if every run hit the cap. It is an estimate, and its inputs are in "What it costs". The build measures one run (S3) and restates it.
- **A learned skill is saved to `~/.claude/skills/` without asking first.** The next attended session start names it, with its path and the command that removes it.
- **Learning also runs at session end,** for attended and bot sessions with five or more typed prompts it has not read (plugin spec, question 16).
- **An unused learned skill is moved to an archive folder after 90 days.** Moved, not deleted (question 20).
- **The 17 old files are converted once, by a copy** (question 21).

**Three questions. The build needs an answer to each before it starts.**

1. **Who runs the import on your real folder, and when?**

   The command is built and tested in phase 5, on made-up files. The real run writes 17 new folders into `~/.claude/skills/`. Every session on this Mac sees them from then on, while the plugin itself is not installed until phase 8.

   - **A. You run it, after you have seen what it would write. Recommended.** The build runs only the dry run against your real folder, which reads and writes nothing, and gives you its table: 17 names and the description each would get. You then run `ad.mjs learn import --apply <id>` yourself, whenever you like. Nothing a bot started writes into your skills folder.
   - **B. The build runs it,** at the end of phase 5, and shows the listing before and after. Least work for you. Cost: an unattended run writes 17 folders into a folder that every session reads, before you have seen the descriptions.
   - **C. It waits for phase 8,** and is run with the install. Cost: phase 5 leaves question 21 built and not done.

   What depends on it: point 9 of T12, and whether `--apply` is ever run with the real `HOME` in this phase.

2. **Should the masker learn four more shapes?**

   You answered "not yet, maybe later" to more masker patterns in phase 1 (question 12). Learning changes what is at stake: a secret that reaches a learned skill is read into every later session, where one in a session record is only found by a search. The eight shapes on `main` miss a password in a connection string, a `SECRET=value` line, a bearer header and a private key block.

   - **A. Add the four. Recommended.** T2, about ten lines and their tests. It also changes what session records and notes mask from then on, because one masker serves all three.
   - **B. Leave the masker as it is.** T2 is dropped. The plan's other protections stay: tool output is never in the digest, and every new skill is announced.

   What depends on it: T2 only.

3. **May the build write one throwaway folder into your real `~/.claude/skills/`, to check that a running session picks up a new skill?**

   This is the sixth item of plugin spec 10.7. Claude Code's docs say a session sees a new skill folder without a restart. Checking it means making a folder in the real skills folder, because that is the one a live session watches.

   - **A. Yes.** One folder, `learned-ad-scratch-<random>`, made by hand in a scratch session and removed at once, with the listing shown before and after. Then S6 is confirmed.
   - **B. No. Recommended.** S6 stays "by the docs, not run", and the PR says so. Nothing in the plan depends on it: a new skill is announced at the next session start either way. The first real learned skill, in phase 8, shows it for free.

   What depends on it: S6, and nothing else.
