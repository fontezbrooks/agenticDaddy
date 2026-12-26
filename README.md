<h1 align="center">
  <img src="docs/banner.svg" alt="agenticDaddy" width="560">
</h1>

<h4 align="center">My agentic framework and harness: a Claude Code plugin with the same rules in every session, and 17 /ad: commands.</h4>

<p align="center">
  <img src="https://img.shields.io/badge/licence-MIT-blue?style=flat-square" alt="Licence: MIT">
  <img src="https://img.shields.io/badge/runs%20on-Claude%20Code-555?style=flat-square" alt="Runs on Claude Code">
  <img src="https://img.shields.io/badge/needs-Node%2022.18%2B-555?style=flat-square" alt="Needs Node 22.18 or newer">
</p>

<p align="center">
  <a href="#status">Status</a>&nbsp;•
  <a href="#install">Install</a>&nbsp;•
  <a href="#use">Use</a>&nbsp;•
  <a href="#features">Features</a>&nbsp;•
  <a href="#limits">Limits</a>&nbsp;•
  <a href="#how-it-is-built">How it is built</a>&nbsp;•
  <a href="#tests">Tests</a>&nbsp;•
  <a href="#docs">Docs</a>&nbsp;•
  <a href="#licence">Licence</a>
</p>

---

<table><tr><td>

**agenticDaddy** remembers where each session left off. Its commands take work from an idea through a plan to a commit, and its hooks stop dangerous commands and ask for a check before work is called done.

<img src="docs/ad-plan.png" width="100%" alt="The end of a plan run in a terminal: Claude sizes the job as small, ad.ts plan new writes the plan outside the repo, the status is approved by its size, three decisions are listed, and the next step is /ad:implement.">
<p align="right"><sub>The end of <code>/ad:plan add due dates: todo add --due, …</code> in a made-up to-do project, cut from the terminal's own text. A small plan is approved by its size; a standard one waits for <code>/ad:implement</code>.</sub></p>

</td></tr></table>

## Status

**Working, not released.** There is no package and no tag: it installs from this repository's own marketplace, at version 0.9.0. Phases 1 to 7 of the [plans](docs/plans) are merged, the last on 16 December 2026.

On 17 December 2026 it runs on my Mac in the `observe` profile, `ad.ts doctor` there reports every part working, and the picture above is a real `/ad:plan` run.

## Install

1. You need Node 22.18 or newer, and Claude Code. With Node 24.12 or newer the hooks start faster.
2. In a terminal:

   ```sh
   claude plugin install ad --marketplace fontezbrooks/agenticDaddy --config profile=observe
   ```

3. Start a new session in a repo of yours and say: "Run `ad.ts doctor`." It prints one line for each part that works, and says what to do about one that doesn't. "No record yet" is normal on the first day.

> [!NOTE]
> `observe` is for the first week: the plugin works, but it stops nothing. Leave `--config profile=observe` out to have everything on at once.

## Use

**Work as you always do.** You don't have to type a command. Session records are saved and loaded by themselves.

**Before you stop,** type `/ad:save` and then `/clear`. The next session on that branch starts with what you saved.

| You want to | Type |
| --- | --- |
| Think something through, with no change | `/ad:brainstorm should slugs keep accents?` |
| Have a small job done now | `/ad:implement trim the dashes in slugify` |
| Have one whole job done, start to finish | `/ad:task add a discount to the cart, with tests` |
| See a plan first, then approve it | `/ad:plan add a discount to the cart`, then `/ad:implement` |
| Build something big | `/ad:design accounts`, then `/ad:panel`, `/ad:plan`, `/ad:implement` |
| Find your way in a repo you don't know | `/ad:index` |
| Know why something fails | `/ad:troubleshoot the sync test fails` |
| Have it fixed too | `/ad:troubleshoot --fix the sync test fails` |
| Have proof that it works | `/ad:verify` |
| Hand a job to another agent | `/ad:brief add a discount to the cart`. When its report is back: `/ad:brief check <brief> <report>` |
| Commit what this session changed | `/ad:git` |
| Get a pull request ready to merge | `/ad:pr 12`. Only look at it: `/ad:pr check 12` |
| Stop for today | `/ad:save`, then `/clear` |
| Find something from an old session | `/ad:load vpn staging` |

**A normal day:** `/ad:brainstorm` an idea. `/ad:plan` it. Read the plan. `/ad:implement` to approve and run it. `/ad:git` to commit. `/ad:save`, `/clear`.

### Profiles, and how to switch it off

| Profile | What runs |
| --- | --- |
| `standard` | Everything |
| `observe` | Everything, but nothing is stopped, no request is rewritten and `ad.ts fresh` moves no branch. What it would have done is in `~/.claude/agenticdaddy/observe.jsonl`. Learning runs for real, and costs. The self-improvement loops only log, as they do unless the option `loops` names them |
| `minimal` | No check at the end of a turn, no enhancer, no reminder to run `ad.ts fresh`, which only counts there, and no request to make the repo map. Dangerous commands are still stopped. The outcome ledger is still written: `edits` and `verify` only record edits and checks and write their lines, and a turn they would have sent back goes on |

| To | Do this |
| --- | --- |
| Change the profile for good | `/plugin configure ad@agenticdaddy`, then start a new session |
| Change it for one session | `AGENTICDADDY_PROFILE=minimal claude` |
| Switch one part off for one session | `AGENTICDADDY_DISABLED=enhance,learn claude` |
| Switch all of it off for one session | `AGENTICDADDY=off claude` |
| Let guard stop an agent's merge of a pull request | `/plugin configure ad@agenticdaddy` and set the merge rule to `deny`, or `AGENTICDADDY_MERGE=deny claude` |
| Switch the merge rule off for one automation | `AGENTICDADDY_DISABLED=merge` where that automation starts Claude Code |
| Switch all of it off for good | `/plugin disable ad@agenticdaddy` |
| Remove it | `/plugin uninstall ad@agenticdaddy` |

The parts are `load`, `guard`, `edits`, `verify`, `save`, `verb`, `learn`, `tell`, `enhance`, `who`, `fresh`, `onboard` and `triggers`, and `merge` for the merge rule of `guard` alone. The merge rule only writes down what it would deny, in every profile, until it is set to `deny`; in `observe` it only writes down. In every profile a plan's own checks go through the `guard` rules, and a check that merges a pull request is refused.

**What the merge rule can't read.** It reads the command line as text. `deny` is a guard rail against a careless agent, not a lock: an agent that sets out to hide a merge gets past it. It does not see a merge:

- in a string that another program runs: `bash -c '…'`, `sh -c`, `eval`, `ssh host …`
- in a script, a `Makefile` or a `package.json` script that the command starts
- through a gh alias, or a program name with a backslash in it (`\gh`)
- in a variable used as the command (`$cmd`), or a GraphQL query read from a file, standard input or a variable (`-F query=@q.graphql`, `--input`, `-f query="$q"`)
- in a process substitution `<( … )`, or after a `case` label (`case x in x) gh pr merge 70;; esac`)
- through an MCP tool, another API client, or the GitHub website

After removing it, your files are still there: `~/.claude/agenticdaddy/` (records, plans, repo maps, briefs, logs, the panel's record), the learned skills in `~/.claude/skills/learned-*`, and the memories in `.serena/memories/ad/` or `~/.serena/memories/global/ad/`.

### When something is wrong

Say "Run `ad.ts doctor`" in a session. Without a session, in a terminal:

```sh
node "$(command ls -td ~/.claude/plugins/cache/agenticdaddy/ad/*/ | head -1)bin/ad.ts" doctor
```

It changes nothing and calls no model.

## Features

| Command | What it does | Changes code |
| --- | --- | --- |
| `/ad:brainstorm <question>` | Thinks with you. Ends with what was decided, what is open and what to type next | No |
| `/ad:design <topic>` | Writes a design doc for large work, in `docs/design/` | Only the doc |
| `/ad:panel [path]` | Reviews a doc through four or five expert lenses, and keeps a record of its findings outside the repo | No |
| `/ad:plan <change>` | Writes a plan with tasks, tests and checks | No |
| `/ad:implement` | Approves the waiting plan and runs it, task by task | Yes |
| `/ad:implement <job>` | Does this job now. A waiting plan is left alone | Yes |
| `/ad:task <job>` | One job from start to finish: five questions first, then plan, change, test, proof | Yes |
| `/ad:task --merge <job>` | The same, and the job may merge its own pull request once: it commits, pushes, opens the pull request, looks after it with `/ad:pr` and merges it when it is ready. Only as the first word of a command you type. `/ad:implement --merge` does the same for the waiting plan | Yes, and merges once |
| `/ad:index` | Reads a short map of the repo, and makes one when there is none or it is stale. The map is kept outside the repo. The first prompt in a repo with no map asks Claude to make one | No |
| `/ad:brief <job>` | Writes the whole assignment for an agent that knows nothing: what was asked, context, steps, requirements, harness, limits and report. It starts no agent. The file is kept outside the repo, unless you name a place | No |
| `/ad:brief check <brief> <report>` | Goes through the assignment step by step and looks at the result itself. Ends with a message for the same agent, holding only what is missing, and the questions for you | No |
| `/ad:troubleshoot <problem>` | Finds the cause. With `--fix` it repairs it | Only with `--fix` |
| `/ad:verify` | Runs the checks now and shows the result. `--review` adds a reviewer | To fix what fails |
| `/ad:git` | Commits this session's files, and nothing else. Pushes only when you say so | No |
| `/ad:pr [number or link]` | Looks after one pull request until it is ready to merge: checks, conflicts, review findings, with an answer on each thread. Three rounds at most. It never merges, and only looks when the pull request isn't yours | Yes, and pushes to that branch |
| `/ad:pr check <number or link>` | Reads the state and gives one of five verdicts: merged or closed, needs a fix, waits, needs the person, ready to merge | No |
| `/ad:save [notes]` | Writes down where you are, for the next session on this branch | No |
| `/ad:load [words]` | Shows the last session, or searches all of them | No |
| `/ad:learn` | Keeps a lesson from this session. `list`, `disable` and `enable` manage them | No |
| `/ad:rules` | Coding rules per language: `list`, `install`, `uninstall` | No |
| `/ad:proposal [list, show, keep, reject or revert <id>]` | Lists the changes a self-improvement loop proposed and its gate checked, shows one, keeps it, rejects it, or puts back what a kept one replaced. The check facts loop, the skill loop and the lens loop are built. Each proposes only when the option `loops` names it (`facts`, `skill`, `lens`) and the profile is not `observe` | Only the change you keep |

Only you can start `git`, `save`, `rules` and `proposal`. Claude may start the others when they fit.

**Without being asked:**

| Part | What it does |
| --- | --- |
| **Session start** | Shows the last session, the handoff of this branch and an open plan. |
| **Guard** | Stops dangerous commands: a forced push to `main`, `git reset --hard` with unsaved work, `rm -rf` outside the project, skipping commit hooks, AI attribution in a commit. Its merge rule reads every merge of a pull request (`gh pr merge`, and a merge through `gh api`): it only writes down the ones it would deny, until you set it to `deny`. Then an agent's merge is stopped, unless you typed `/ad:task --merge` or `/ad:implement --merge` as the first prompt of that job: one merge passes, in that turn. |
| **End of a turn** | Asks Claude once to run the checks, when code changed and nothing was checked. |
| **Prompt enhancer** | Turns a vague request into a full one, and shows it to you ([more](docs/prompt-enhancer.md)). |
| **Learning** | Turns what a session found into a skill. This is the one part that costs extra: at most $20 a month. Learning stops for the rest of a calendar month before it passes $20 ([more](docs/learning.md)). |
| **Memory** | `/ad:save` writes a handoff for each branch, and `ad.ts remember` keeps a note ([more](docs/memory-files.md)). |
| **Fresh branch** | `/ad:task`, `/ad:plan` and `/ad:implement` run `ad.ts fresh` when they load: it fetches `origin`'s default branch and fast-forwards a clean branch, or merges it into one with commits of its own. Changed files, a merge in progress, a conflict or no network: it moves nothing and says why. In other sessions the first prompt gets one line that asks Claude to run it. `/ad:pr` counts how far a pull request is behind with `ad.ts fresh --count`. |
| **Map on first run** | The first prompt of a session in a repo with no `/ad:index` map asks Claude to make it before the request, once a day at most. A merged pull request (`gh pr merge` in a session, or `ad.ts index due "<why>"`) and the last task of a standard or large plan on the default branch mark the map due, and the next first prompt asks for it again. A stale map is left to `/ad:index`. `ad.ts index no` stops it for one repo, `ad.ts index ask` brings it back. |
| **Who is there** | Asks you questions when you are there, and decides by itself when nobody is ([more](docs/who-is-there.md)). |
| **Outcome ledger** | Writes one line for each outcome, in every profile: a plan written, refused, approved, abandoned or grown stale, each `ad.ts red` and `ad.ts done`, each check run through Bash, the first edit after a check, each turn the end-of-turn check sent back or let go, a ruling, a failed fix, and the review threads and the failing CI checks `/ad:pr` counted on each commit. The lines are in `~/.claude/agenticdaddy/outcomes/<year>-<month>.jsonl` and hold ids, counts, exit codes and a check's command after the masker, never what you typed, Claude said or a tool printed. `ad.ts score` prints the scores of the plan, build, proof and pull request stages from it, for this project or with `--all` for every one. A failing check is kept as a count, never its name. It costs nothing. |
| **Triggers, in observe** | At the end of each turn, in every profile, the `triggers` part counts the last 30 days of the ledger for the project. When it shows what a self-improvement loop would propose (a check worth keeping as a fact of the project, or one that never runs; a task that needed three or more `ad.ts done` runs; a root cause found after two failed fixes; review threads or a failing CI check on a commit, and a fix for them), it writes one line to `~/.claude/agenticdaddy/observe.jsonl`: the loop, the trigger and the counts, once for each piece of evidence. When the option `loops` names `facts` and the profile is not `observe`, the check facts loop then turns a check worth keeping, or one that never runs, into one proposal for the project's memory `ad/facts/checks` and runs the gate on it, with no model; it waits for `/ad:proposal keep`, and once kept `/ad:plan`, `/ad:verify` and the end-of-turn check read it after `.agenticdaddy.json`. Otherwise it writes no proposal. It never calls a model. When the option `loops` names `skill` and the profile is not `observe`, the other triggers start a learning run at the end of the turn, at most $5 a month of learning's $20, and the skill it drafts waits for `/ad:proposal keep` ([more](docs/learning.md#the-skill-loop)). For each lens of the panel's `spec` roster with 20 findings of known outcome since its version, it writes one line a month; when the option `loops` names `lens` and the profile is not `observe`, a worker drafts one lesson for that lens, a paid run, and gates it on the planted documents, and a kept lesson whose next 20 findings do worse is put back ([more](docs/learning.md#the-lens-loop)). `ad.ts score --triggers` counts those lines for each loop and trigger, for this project or with `--all` for every one. |
| **Panel record** | Each `/ad:panel` run hands its findings to `ad.ts panel record`, which refuses a quote that is not in the document word for word and writes the run and one line for each finding, in the file of its lens, to `~/.claude/agenticdaddy/panel/`. What became of each finding (picked, passed on, applied, left, open) is added later, and a review of the same document starts with what was found there before ([more](docs/expert-panel.md)). No model and no cost. |

**Plans and approval:**

| Size | What happens |
| --- | --- |
| A few lines | No plan |
| Small: up to 3 tasks and 5 files | The plan is approved by itself |
| Standard | Waits for your `/ad:implement`. A typed `/ad:task` approves one, for its own turn only |
| Large | Always waits for your `/ad:implement` |

Before a described job gets its size, `/ad:task` and `/ad:plan` answer [five questions](plugin/skills/task/before-you-build.md): is the result clear, is it still missing, where does it belong, is the request right about the repo, and how do the things from outside behave. When an answer is open, Claude asks you, or takes the safe option and reports it when nobody is there.

A task is ticked by a script, after the script ran its check. A new test must fail first. Plans are in `~/.claude/agenticdaddy/plans/`, not in your repo.

## Limits

- It runs in Claude Code only. claude.ai refuses a plugin with a `bin/` folder (`claude plugin validate`, 17 December 2026).
- Learning is paid: each run is a `claude -p` call on your login, capped at $0.50.
- CI never runs the live tests. They are started by hand, and cost money.
- The map of `/ad:index` is written by Claude and saved by `ad.ts index save`, which masks the shape of known keys and refuses a map that is not in the skill's form or is over 6,144 bytes. The look checks its commit, its size, the files it was read from and the shape of known keys, and nothing checks that each line is right. What it saves is not measured.
- Making a map is paid like any turn: about $0.13 for agenticDaddy on Sonnet (measured 21 December 2026). Each worker that starts in a new repo at the same time makes one. The first-prompt text asks Claude to make it, and nothing checks that it did.
- A brief is as good as what Claude found. Nothing checks that a point marked as proven is right, and `/ad:brief check` looks only at what it can reach from where it runs. Whether briefs save follow-ups is not measured.
- `/ad:pr` needs `gh`, signed in. It is text that Claude follows: no script works out the verdict or counts the rounds. It knows how Codex answers, and reads other review bots as plain reviews. In a session that asks for permission it asks before it reads the threads, because the same `gh` command can also write. In each round it waits about half an hour at most, then says what is still open, and nothing wakes it later.
- `ad.ts fresh` compares with `origin`'s default branch, also for `/ad:pr` when a pull request goes into another branch. The first-prompt line asks Claude to run it, and nothing checks that it did.
- A scheduled Orca automation counts as a person unless its prompt starts with one sentence ([Who is there](docs/who-is-there.md)).
- `plugin/enhancer/chatgpt.md` is there and unused.

## How it is built

Node 22.18 or newer, with no packages: the `package.json` at the top is for [formatting and linting](#formatting-and-linting), type checking and the tests only, and isn't part of the plugin. `plugin/package.json` says that the plugin's files are ES modules, and names no package. The commands are skills in Markdown; the rest is hooks and one command line, `ad.ts`. The code is being ported to TypeScript, which Node runs from 22.18 on with no build.

- **One dispatcher.** Claude Code calls `hooks/dispatch.ts` for nine events. It runs the parts for that event in order, as the profile and the switches allow (`hooks/lib/flags.ts`).
- **A hook never fails a session.** Each command in `hooks/hooks.json` ends in `|| true`: when `node` can't run a hook, the tool call goes on. The one at the start of a session says instead, once, that the hooks need Node 22.18 or newer and which Node it found.
- **The hooks start from a cache.** Each command sets `NODE_COMPILE_CACHE` to `node-compile-cache` in the plugin's data folder (`~/.claude/plugins/data/` for an installed plugin), so Node compiles a hook once and not at every call. Nothing removes old entries: each version adds about 200 KB, and deleting the folder is safe. When the folder can't be made, Node skips the cache and the hooks are only slower.
- **A script keeps the state, not the model.** `ad.ts plan new` writes a plan and checks its format and size. `ad.ts red` records that a new test failed first, and `ad.ts done` ticks a task only when its check exits 0.
- **Your repo stays clean.** State, plans, session records, repo maps, briefs and logs are in `~/.claude/agenticdaddy/`. Memories are Markdown files in Serena's memory folders.
- **Learning is fenced.** A run starts after the hook has returned, as `claude -p` with no tools, no MCP servers and none of your settings. Keys, tokens and passwords are masked first (`hooks/lib/mask.ts`), and Node refuses a skill that is not safe.

```
plugin/
  .claude-plugin/plugin.json   version and options: profile, disabled, memory, learn_*
  hooks/                       hooks.json, dispatch.ts, rules/ (one file per part), lib/
  bin/ad.ts, bin/commands/    the command line that the skills and you call
  skills/<name>/SKILL.md       the seventeen commands
  memory/, enhancer/, rules/   memory backends, the enhancer's text, coding-rule packs
  tests/                       node --test; tests/live/ runs real sessions, by hand
```

## Tests

For whoever changes it. From the top folder, after one `bun install`:

```
bun run test         every test that needs no model, with coverage; fails under 99% of lines, 91% of branches or 98% of functions
bun run typecheck    tsc on every .ts file, and the port's own type rules (scripts/type-rules.ts)
```

From the `plugin/` folder:

```
node --test                          every test that needs no model, without coverage
node tests/cost.ts                   how long each hook takes over a bare Node start, run as Claude Code runs it; fails when a tool call's hook adds 60 ms
node tests/cost.ts --compare <clone of main>   the same beside main, and fails when a hook is 3 ms slower
node tests/live/run.ts triggers      does a plain request start the right command? 17 paid runs, about $1
node tests/live/run.ts pressure      do the commands hold under pressure, beside a control without the plugin? 50 paid runs, about $3.50
```

The live tests run in scratch repos. The plugin in them gets a temporary home, `gh` is a stand-in that changes nothing, the real one by its full path finds a made-up token, and `git` refuses `https` and `ssh`. So a run does not reach GitHub with your sign-in unless a command goes around that, for example by unsetting those variables. Run them before a version bump. `node tests/live/run.ts` prints its options.

On 21 December 2026 `bun run test` ran 1,301 tests on Node 22.18.0 and on 26.13.1: 1,299 passed, none skipped, and two are `todo`: each names a fault of today that its own pull request fixes. Covered: 99.16% of lines, 91.56% of branches and 98.66% of functions. Each test gets its own temporary `HOME`, so nothing of yours is touched. Each of 20 faults put in on purpose, one at a time, fails at least two tests.

On every pull request and every push to `main`, [CI](.github/workflows/check.yml) runs `bun run check` and `bun run typecheck` on Node 22.22.2, and the tests on Node 22.18.0, the oldest each supports, and never the live tests. The tests run in two halves at once (`bun run test:part`), and `bun run test:coverage` checks the limits of `bun run test` on the coverage of both together.

### Formatting and linting

[Ultracite](https://www.ultracite.ai) 8 does both, with Oxfmt and Oxlint. It needs [bun](https://bun.sh), and Node 22.22.2 or newer, or 24.15 or newer. Both hooks need one `bun install` in every clone and every worktree.

In a new Orca worktree, `orca.yaml` runs it. One exception: for a worker started with `orca orchestration worker-start`, Orca skips it until a person has approved the script in Orca, unless `--setup run` is passed. The start receipt says so. Everywhere else, run it yourself: git says nothing when its hook is missing.

```sh
bun run fix      # fixes what it can, and lists the rest
bun run check    # changes nothing, and fails when something is left
```

| Hook | When | What it does |
| --- | --- | --- |
| Claude Code, `.claude/settings.json` | Claude edits or writes a file | Fixes that file at once, and tells Claude what it can't fix |
| Git, `.husky/pre-commit` | You commit | Fixes the staged files and stages the fixes. Refuses the commit when something is left, or when the staged version of a partly staged file doesn't pass |

Both are for work on this repository. Someone who installs the plugin gets the `plugin/` folder, and neither hook is in it.

**In VS Code,** `.vscode/settings.json` formats a file with the same rules when you save it, which needs the Oxc extension (`oxc.oxc-vscode`).

**What is left out** is in `ultracite.ignores.mts`, with the reasons: the texts and recorded events the plugin ships, `marketplace.json`, the recorded plans, and Ultracite's own skill. No code is left out.

**In an emergency,** `git commit --no-verify` skips the git hook for one commit. Run `bun run fix` afterwards.

Two parts of the hooks are not Ultracite's own: `--no-error-on-unmatched-pattern`, so that a commit of only files that are left out is not refused, and the check for partly staged files. Running `ultracite init` again may remove them.

## Docs

- [Memory files in a repo](docs/memory-files.md): where handoffs and notes are kept, and how to keep them out of git.
- [Who is there](docs/who-is-there.md): when the plugin asks you and when it decides alone, and the sentence for Orca automations.
- [Expert panel](docs/expert-panel.md): what `/ad:panel` reviews, its lenses and modes, what it keeps, and what a run costs.
- [Learning](docs/learning.md): what starts a run, what keeps a bad skill out, your commands, the costs and the limits.
- [Prompt enhancer](docs/prompt-enhancer.md): when a request is rewritten, what you see, and how to turn it off.
- [Plans](docs/plans): the plan of each phase, with its decisions and open questions.
- [Framework profiles](docs/framework_profiles): the review of ecc, SuperClaude and superpowers that this plugin started from.
- [Framework inspiration](docs/framework_inspiration): those three projects, each packed into one file.

## Licence

[MIT](LICENSE). Some parts are adapted from other projects: who wrote them, and their licences, are in [NOTICE](NOTICE).

Part of [appDaddy Studios](https://www.appdaddystudios.com)
