# Framework profiles (phase one of agenticDaddy)

Review of the three frameworks in `../framework_inspiration/` and of how they are used here. Written 2026-12-03. This is reference material; nothing in it is a design decision yet.

| File | What it is |
| --- | --- |
| [ecc.md](ecc.md) | Everything Claude Code: how it works, stack, what is unique, what to take or leave |
| [superclaude.md](superclaude.md) | SuperClaude |
| [superpowers.md](superpowers.md) | superpowers |
| [usage-history.md](usage-history.md) | What the session history shows was actually used |

## Side by side

|  | ecc | SuperClaude | superpowers |
| --- | --- | --- | --- |
| Version reviewed | 2.2.3 plus unreleased | 4.3.1 | 7.0.2 |
| Unit of work | hooks, plus a very large library | typed slash commands (prose templates) | skills that trigger themselves |
| Size | 328 skills, 72 agents, 99 commands, 121 rule files, 28 hook registrations | 30 commands, 20 agents, 7 modes, 3 plugin hook events | 15 skills, 1 hook event |
| Always-loaded cost (estimate) | up to about 41,800 tokens | about 1,440 to 1,800, before MCP schemas | about 1,577 |
| Runtime | Node hook scripts | Python CLI that copies markdown | markdown plus shell |
| Enforcement | hooks that can deny a tool call | none; the prompt asks | prompt text, disk ledger, `task-done` runs the tests |
| Tests | 537 JS test files | 215 test functions, none on Claude's behaviour | skills tested against pressure scenarios; evals live outside the repo |
| Best idea | hook enforcement and profiles, ownership-tracked installer | short verbs with clear stop points, expert panels | brainstorm to verified finish, with state that survives compaction |
| Main cost | context size, 4 to 9 Node processes per tool call, duplicates | documented parts that are not connected (modes, PM agent, confidence code) | heavy process |
| Typed here, Jan to Dec 2026 | 14 | 2,042 | 2 |

## What the usage says the framework must do

Measured in `usage-history.md`:

1. Keep the seven verbs that carry 93% of use: brainstorm, save, implement, troubleshoot, load, task, git. Twelve SuperClaude commands were never typed.
2. Make load and save the spine. 150 of 163 framework sessions start with load, 110 end with save.
3. Treat brainstorm as the front door. Its share rose from 24% to 54% of `sc:` commands; plain `implement` often follows with no arguments, so the plan has to survive between commands.
4. Do not depend on the model choosing to delegate. Agent and skill calls are rare, even with rules that demand them.
5. Keep hooks cheap and few. GateGuard passed 592 of 596 blocked calls on the next try, so it added a step and rarely changed the outcome.
6. Support unattended runs. Most hook blocks (381) were in headless sessions, where nobody is there to answer.
7. Carry the repeated corrections as defaults: no AI attribution, less verbosity, show evidence.

## Candidate parts to combine (for the design step)

| Need | Source | Why |
| --- | --- | --- |
| Command names and stop-here boundaries | SuperClaude | already habit |
| Approved design, plan, verification, disk ledger | superpowers | gives `implement` something durable to run from |
| A small set of real hooks, with profiles | ecc | the only one that enforces anything |
| Session save and load on disk | SuperClaude habit, ecc and superpowers mechanics | strongest habit, weakest implementation today |
| Testing skills against pressure scenarios | superpowers | the only method here that tests behaviour |

## Not settled

- Token figures are bytes divided by 4, and hook timings came from a sandbox.
- Transcripts older than about 30 days are pruned, so what the model did before August is mostly unknown. Desktop and web prompts are not in the history.
- superpowers had one day of use, so low use says little about fit.
- `usage-history.md` describes personal habits. The GitHub repo is private as of 2026-12-03; look again before making it public. Nothing here is committed yet.
