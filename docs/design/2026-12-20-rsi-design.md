# Recursive self-improvement in agenticDaddy: design

Commit: `874cb988e3321bc87e2b0d636009d998bcd111b7`, which was `origin/main` on 20 December 2026. Every path and line number in this document refers to that commit.

Written on 20 December 2026. This is a design. It holds no code, and nothing in it is built. Its twelve decisions were made on the same day, and section 7.1 records them. The five points that the merge switch of decision 9 left open were answered on that day too, and so were the five points that those answers left open. 7.1 records both at its end.

**Sources.**

- The RSI document: "Recursive Self-Improving (RSI) AI Agent Implementation Specification", a summary of a video. This design uses its architecture: the loop, the four layers, the gate, the three tests for a workflow. What it says about named products and incidents is not verified and is not repeated here.
- The route note: "agenticDaddy Pillars 2026-12-18". Where it and the code disagree, the code wins, and section 2.3 says where.
- The code of this repository at the commit above.

**Terms.**

- **Stage:** one of the eight agenticDaddy stages: set up, think, design, plan, build, prove and repair, commit and pull request, hand over.
- **Layer:** one of the four RSI layers: memory (facts that are kept), skills (instructions that are kept), code, model.
- **The RSI loop:** propose a change, evaluate it, keep it or revert it.
- **Lens:** one angle of review in `/ad:panel`: a question taken from the work of one expert. A **roster** is a list of six lenses.
- **Profile:** a setting of the plugin that says which of its rules run. In the profile `observe` a rule only writes down what it would have done.
- **Exit code:** the number a command ends with. 0 means that it succeeded.
- **Session state** and **transcript:** the small file the plugin keeps for each session, and the file in which Claude Code keeps everything a session said and did.
- Every other term is explained where it first appears.

**How to read a statement of fact.**

- A path with a line number, such as `plugin/hooks/lib/learn-state.ts:197`, was read in the code.
- "Local" means: counted on this Mac on 20 December from the plugin's own files under `~/.claude/agenticdaddy/` and from Claude Code's transcripts. Those files are not in the repository. Only counts were read, no text of a session.
- "Estimate" is a number that was worked out and not measured. No paid model call was made for this document.
- "Unverified" marks what could not be checked. Section 7.2 lists all of it.
- "Decision 3" and the like name a choice that the owner of the plugin made, with its date. Section 7.1 lists all twelve.

## 1. Summary

1. RSI here is one loop: propose a change, evaluate it, keep it or revert it. A plugin cannot retrain Claude, so the model layer is out of scope. A change to a prompt, a rule or the choice of model counts as skills or code.
2. Qualify: stage 4 plan, stage 5 build, stage 6 prove and repair, stage 7 commit and pull request.
3. Qualify in part: stage 3 (only the panel, and not yet, because no panel run is recorded on this Mac) and stage 8 (only learning, which is the loop that exists).
4. Do not qualify: stage 1 set up and stage 2 think. Inside stages 3 and 8, writing a design document and writing a handoff do not qualify either.
5. One mechanism serves every stage: a ledger of outcomes that scripts write, a proposal file, a gate that is a script with a pass or a fail, approval by a typed command, and a version that can be put back.
6. Three things improve: the check facts of a project (memory), the learned skills (skills), and each lens of the panel (skills, each with its own memory, score and gate). No loop writes code: a change to the plugin stays a pull request.
7. The pick of panel changes is kept as a signal and refused as the gate, because it rewards findings that are easy or welcome. The gate is a set of documents with planted faults: an agent drafts them, and a person approves each list of faults.
8. Every new loop first only logs what it would have proposed, at a cost of $0. With all loops on they stay inside today's limit of $20 a month, with at most $5 of it for the new loops (estimate).
9. Build order: the gate, then the ledger, then the loops in observe, then one loop that writes at a time. Nothing starts before the TypeScript port is done.
10. The twelve decisions are made (7.1). One of them is a change outside the loops: an agent merges a pull request only when the person switched that on for the job. In a session the person types in, the switch is a fixed word in the first prompt, and `guard` denies a merge without it. For a task given to Honey Do, the owner's own automation outside this repository, the switch is a mark on the task.

## 2. What exists today

### 2.1 The stages

A **hook** is a script that Claude Code runs at an event, such as the end of a turn. **Front matter** is the block of `key: value` lines at the top of a Markdown file.

| Stage | Current store | Current check | RSI-like behaviour already present |
| --- | --- | --- | --- |
| 1 Set up | Rule packs in the rules folder of the user or of the project (`plugin/bin/commands/rulepacks.ts:215-224`). The map of a repository in `~/.claude/agenticdaddy/index/` (`plugin/bin/commands/index.ts:93`). `ad.ts doctor` writes nothing (`plugin/bin/commands/doctor.ts:1-4`). | A command prints the state of the map: fresh, stale or not usable (`plugin/bin/commands/index.ts:136-209`). Doctor prints one line a part: ok, FAIL or note (`plugin/bin/commands/doctor.ts:44-50`). | The map says when it is stale, and is mended (`plugin/skills/index/SKILL.md:63`). |
| 2 Think | The block "Landed, Open, Next" at the end of a reply (`plugin/skills/brainstorm/SKILL.md:28-36`), kept in the session record as the last message (`plugin/hooks/lib/record.ts:93-98`). | The edit tools are off (`plugin/skills/brainstorm/SKILL.md:4`), and each later answer gets one line that says the thinking goes on (`plugin/hooks/rules/verb.ts:40-41`). | None of its own. A correction by the person can start learning in any session (`plugin/hooks/lib/signals.ts:288-302`). |
| 3 Design | The design document, in `docs/design/` or the folder the project names (`plugin/hooks/rules/edits.ts:78-94`). The panel stores nothing (`plugin/skills/panel/SKILL.md:20`). A pick reaches a file only when the person types it: as the words after `/ad:design`, cut to 200 characters (`plugin/hooks/rules/verb.ts:126-133`, `plugin/hooks/lib/record.ts:136-141`). | A finding needs a quote, a reason and a fix (`plugin/skills/panel/SKILL.md:34-39`). The model checks every quote with `grep` (`plugin/skills/panel/SKILL.md:43-51`). A test keeps the lenses and the tools of the skill as they are (`plugin/tests/skills.test.mjs:151-170`). | None. The panel has no memory of what it found or of what became of it. |
| 4 Plan | One plan file a job in `~/.claude/agenticdaddy/plans/<project>/` (`plugin/hooks/lib/plans.ts:125-126`, `plugin/bin/commands/plan.ts:171-175`). Rulings are added to it (`plugin/bin/commands/note.ts:139-162`). | The format of each task (`plugin/hooks/lib/plans.ts:350-391`). Each task's check passes the rules of `guard` (`plugin/bin/commands/plan.ts:130-133`). Approval by size, by a typed command or by a session with nobody there (`plugin/bin/commands/plan.ts:80-100`, `plugin/bin/commands/plan.ts:142-143`, `plugin/hooks/rules/verb.ts:139-153`). | None. What became of a plan is written into it and never read back. |
| 5 Build | The lines `Red:` and `Done:` in the plan file (`plugin/bin/commands/run.ts:121-129`, `plugin/bin/commands/run.ts:161-170`). The files a session changed and its last 20 checks, in the session state (`plugin/hooks/lib/state.ts:39-47`, `plugin/hooks/lib/checks.ts:7`). | `ad.ts red` refuses a test that passes before the change or that never ran (`plugin/bin/commands/run.ts:101-116`, `plugin/bin/commands/failure.ts:118-140`). `ad.ts done` ticks a task only on exit 0 (`plugin/bin/commands/run.ts:145-176`). | Red, then done, is a loop of propose, evaluate and keep. It is for the code of the project a person works on, not for the plugin. |
| 6 Prove and repair | The result of each check in the session state and the session record (`plugin/hooks/lib/checks.ts:11-23`, `plugin/hooks/lib/record.ts:131-135`). What a diagnosis tried, as notes (`plugin/bin/commands/note.ts:122-135`). In the observe profile, one line for each stop it would have made (`plugin/hooks/rules/verify.ts:70-79`). | A turn that ends with unchecked edits is sent back once (`plugin/hooks/rules/verify.ts:19-84`). Exit 0 counts only when the check must have run (`plugin/hooks/rules/edits.ts:163-175`). Three failed fixes stop the fixing (`plugin/skills/troubleshoot/SKILL.md:41`). | Learning starts when a check failed three times and passed after an edit (`plugin/hooks/lib/signals.ts:340-342`). The log of what was tried stops a fix from being made twice (`plugin/skills/troubleshoot/SKILL.md:19-21`). |
| 7 Commit and pull request | Git, and the pull request on GitHub. | `guard` denies AI attribution in a commit, skipped hooks and a forced push to `main` (`plugin/hooks/rules/guard.ts:105-171`, `plugin/hooks/rules/guard.ts:296-301`). `/ad:pr` gives one of five verdicts and stops after three rounds, as text that Claude follows: no script works out the verdict or counts the rounds (`README.md:170`). | A finding of a reviewer gets a failing test and then a fix (`plugin/skills/pr/SKILL.md:56`). Nothing is kept from it. |
| 8 Hand over | One record a session in `~/.claude/agenticdaddy/sessions/<project>/` (`plugin/hooks/rules/save.ts:85-93`). The handoff of a branch, as a memory under `ad/handoff/` (`plugin/memory/handoff.ts:43-54`). Learned skills in `~/.claude/skills/learned-<name>/` (`plugin/hooks/lib/learned.ts:137-138`, `plugin/hooks/lib/learned.ts:395-440`). | Only a typed `/ad:save` writes a handoff (`plugin/bin/commands/note.ts:77-80`). A learned skill passes checks in Node and a second model call (`plugin/hooks/lib/learned-checks.ts:178-228`, `plugin/hooks/learn-worker.ts:355-443`). | Learning is the whole loop: see 2.2. |

### 2.2 What already behaves like RSI

The spec extends these parts. It builds none of them a second time.

1. **Learning** (`/ad:learn`, and the run that starts by itself). It is a full loop for the skills layer.
   - Propose: one model call writes a pattern as ten fields (`plugin/hooks/lib/learn-brief.ts:11-31`, `plugin/hooks/learn-worker.ts:534-541`).
   - Evaluate: Node checks the fields (`plugin/hooks/lib/learned-checks.ts:257-266`) and refuses five dangerous forms (`plugin/hooks/lib/learned-checks.ts:73-99`). A second model call gives one of four verdicts (`plugin/hooks/learn-worker.ts:355-443`). The code says of it: "The second look is the only gate" (`plugin/hooks/learn-worker.ts:10`).
   - Keep: the skill is saved at once (`plugin/hooks/learn-worker.ts:596`), and the person is told (`plugin/hooks/rules/tell.ts:74-126`). A better version replaces the skill, and the old file stays beside it as `SKILL.md.prev` (`plugin/hooks/lib/learned.ts:349-375`).
   - Revert: a person switches a skill off (`plugin/hooks/lib/learned.ts:609-661`). A skill not used for 90 days is switched off by itself (`plugin/hooks/lib/learned-retire.ts:67-105`).
   - What it lacks next to the RSI loop: no score after a skill is kept, no approval, and nothing reads `SKILL.md.prev`, so an older version cannot be put back by a command. The only line in the code that names the file is the one that writes it (`plugin/hooks/lib/learned.ts:367`).
2. **Session records.** Memory that is written after every turn with no model (`plugin/hooks/rules/save.ts:73-124`). The next session gets the last one marked as history (`plugin/hooks/rules/load.ts:378-395`). Nothing evaluates a record: it is a log, not a lesson.
3. **The handoff and kept notes.** Memory a person wrote on purpose (`plugin/bin/commands/note.ts:64-103`, `plugin/bin/commands/remember.ts:38-79`). This is the human-written baseline of the memory layer.
4. **The prompt enhancer.** One text that is put beside a vague request (`plugin/hooks/rules/enhance.ts:86-100`). It improves the request, not itself: nothing scores an enhanced prompt and nothing is kept. In observe it only logs (`plugin/hooks/rules/enhance.ts:143-146`).
5. **The observe profile.** A rule writes what it would have done and does nothing (`plugin/hooks/lib/state.ts:239-247`, `plugin/hooks/lib/flags.ts:64-66`). The new loops reuse this as it is.
6. **The paid tests with a control.** Each scenario runs with the plugin and without it, and a script judges what happened in the files, never what the model said (`plugin/tests/live/run.mjs:4-9`, `plugin/tests/live/cases.mjs:1-3`). Every judge is itself tested on a staged good and a staged bad result with no model (`plugin/tests/live-judges.test.mjs:1-2`). This is a gate with a baseline, written by a person, and the gate of this design is built the same way.
7. **Red, then done** (stage 5) and **the limits of learning**: $0.50 a run and $20 a month (`plugin/hooks/lib/learn-state.ts:197-198`), two skills a session a day (`plugin/hooks/lib/learned.ts:666`), two paid tries for one stretch of a session (`plugin/hooks/learn-worker.ts:150`).

### 2.3 Where the route note and the code disagree

The code wins in each case.

| The route note says | The code says |
| --- | --- |
| `/ad:brief` and `/ad:pr` are next, and "None is started" (line 251). `/ad:pr` "is only a card in the backlog" (line 217). | Both skills are there: `plugin/skills/brief/SKILL.md:1-4` and `plugin/skills/pr/SKILL.md:1-5`. The description of the plugin names both (`plugin/.claude-plugin/plugin.json:4`). |
| The installed copy is from 16 December and has no `/ad:index` (line 25). The update waits until the log is read on 23 December (line 225). | Local: the plugin installed on this Mac is version 0.9.0 at the commit above, installed on 20 December. So, if the note is right about 16 December, the observe log of 16 to 20 December holds more than one version of the plugin. |
| Stage 8 lists `/ad:learn` beside `/ad:save` and `/ad:load` (line 21). | True as a route. For this design they are two things: the handoff is written by a person, and learning is a loop. Stage 8 treats them apart. |

### 2.4 What the local files say

These counts decide which stages repeat daily. All are local.

- **Skills started** in Claude Code's transcripts since 9 December: `ad:task` 184 times, `ad:verify` 151 times, and no other `ad:` skill. No start of `ad:panel`, `ad:design` or `ad:brainstorm` was found.
- **Typed commands:** none of 339 session states holds a typed `/ad:` command. The list is the one at `plugin/hooks/lib/state.ts:48-49`.
- **Session records:** 309, of them 64 with a person there and 245 from bots.
- **Plans:** 37, with 141 tasks, 134 `Done:` lines and 74 `Red:` lines.
- **Checks** in the records: 448, of them 75 that failed.
- **The observe log,** 16 to 20 December: the end-of-turn check would have stopped 22 turns, `guard` would have denied 69 commands, and the enhancer would have joined 62 prompts. 49 of the 69 are the rule about `core.hooksPath` (`plugin/hooks/rules/guard.ts:180-186`).
- **Learning,** 16 to 20 December: 30 paid runs for $2.79 in all, so $0.09 a run on average and $0.15 at the most. 6 skills were saved and 24 runs found nothing. The signals were debugging 20 times, research 9 times and a correction once.
- **Learned skills:** 6. All records together name one use of one of them.

## 3. The shared evaluation gate and the keep-or-revert mechanism

This part is described once. Every stage in section 4 and every lens in section 5 uses it.

### 3.1 The words

- **Unit:** one thing that improves. It has its own store, its own score and its own versions. There are three kinds: the check facts of a project, the learned skills, and a lens of the panel.
- **Signal:** an event that already happens and that says an output was good or bad, such as the exit code of a check.
- **Ledger:** a file to which scripts add one line for each signal, and from which nothing is ever removed or changed.
- **Score:** a number that a script works out from the ledger.
- **Proposal:** a file that describes one change. Writing a proposal changes nothing else.
- **Gate:** a script that reads a proposal and exits 0 for a pass or 1 for a fail.
- **Baseline:** the version a person wrote, which a change is compared against.
- **Probation:** the time after a change is kept, in which its score is watched.

### 3.2 The loop

1. **A signal is written.** A hook or an `ad.ts` command adds a line to the ledger. No model is called.
2. **A trigger fires.** A script counts the ledger. When the rule of a unit is met, a proposal is due.
3. **In observe, it ends here.** One line says what would have been proposed (3.8).
4. **The proposal is written.** For the check facts a script writes it. For a learned skill and for a lens, one capped model run with no tools writes it.
5. **The gate runs.** Fail: the reason goes back to the run that wrote the proposal, once. A second fail closes the proposal.
6. **The person is told,** with the line that keeps it and the line that rejects it.
7. **The person approves** by a typed command (3.6). Until then nothing is kept, and no session reads the proposal's text as instructions.
8. **The change is kept** as a new version. Probation starts.
9. **Probation ends** with "stays", with "reverted", or with "not judged" when there were too few uses to tell.

### 3.3 The ledger

**What it is.** One line of JSON for each signal, in `~/.claude/agenticdaddy/outcomes/<year>-<month>.jsonl`: a new file each month, so that no file grows without limit. That folder is one of the places the plugin may write (`SECURITY.md:26`). The names of new files and commands in this document are proposals. The plan may choose others.

**What a line holds.** The time, the session, the project, whether a person was there, the stage, the kind of event, the plan and the task when there is one, the exit code, and a reason from a fixed list. A check is kept as its command after the masker (the code that replaces keys, tokens and passwords with a mark), the way the session state keeps it today (`plugin/hooks/lib/checks.ts:16`). A line never holds text that a person typed, that a model said or that a tool returned. The learning log follows the same rule (`plugin/hooks/learn-worker.ts:12-13`).

**Who writes a line.** The script that sees the event today:

| Event | Where it is visible today | Is it kept today? |
| --- | --- | --- |
| A plan was written, or refused with a list of problems | `plugin/bin/commands/plan.ts:134-140`, `plugin/bin/commands/plan.ts:177-179` | Only a written plan |
| A plan was approved, abandoned, or grew stale | `plugin/hooks/rules/verb.ts:145-151`, `plugin/bin/commands/plan.ts:254-272`, `plugin/hooks/lib/plans.ts:467-474` | In the plan file |
| `ad.ts red` recorded a failing test, or refused one | `plugin/bin/commands/run.ts:94-143` | A refusal is only printed |
| `ad.ts done` ran a check: the exit code | `plugin/bin/commands/run.ts:145-176` | A failed run is kept only in the session state, among its last 20 checks |
| A check ran through the Bash tool | `plugin/hooks/rules/edits.ts:198-225` | In the session state |
| The end-of-turn check stopped a turn, or let one go with unchecked edits | `plugin/hooks/rules/verify.ts:28-37`, `plugin/hooks/rules/verify.ts:83` | As a note in the session |
| A ruling, and a fix that failed | `plugin/bin/commands/note.ts:122-164` | In the plan and the session |
| The review threads opened on each commit of a pull request | The fixed command of `/ad:pr` prints them (`plugin/skills/pr/commands.md:60`) | No |
| A learned skill was started | `plugin/hooks/lib/record.ts:69-77` | In the session record. The ledger does not repeat it |

**A hook that writes a line may never hold up a session** (`AGENTS.md:59`). A write that fails is dropped, and the dispatcher (the one script that runs every hook) already catches what a rule throws (`plugin/hooks/dispatch.ts:128-132`).

**Built in increment 2.** The writer is `writeSignal` in `plugin/hooks/lib/ledger.ts`, with its fixed lists of events and reasons. The places that write are `ad.ts plan`, `red`, `done` and `note`, the hook rules `verb`, `edits` and `verify`, and `ad.ts threads`, to which `/ad:pr` hands its counts. A plan is named by a hash of its file's path and a reviewer by a hash of the login, because a plan's file name holds its title and a login is what a tool returned. `ad.ts score` prints the scores of stages 4 to 7.

### 3.4 The proposal

**One command writes it,** the way `ad.ts plan new` is the only way a plan file is written (`plugin/bin/commands/plan.ts:1-5`). It is one file, `~/.claude/agenticdaddy/proposals/<date>-<unit>-<number>.md`, with front matter like a plan.

**It holds:**

- the unit and the one target it would change
- the text of the target before, and the text after
- the lines of the ledger it rests on
- the result of the gate, as reasons from a fixed list
- its status: proposed, passed, failed, approved, kept, rejected, reverted or lapsed
- how many times it was tried

**Limits.** One change in one proposal. One open proposal for a target: one memory, one skill, or the lessons of one lens. At most five proposals wait for the person at any time: while five wait, no trigger starts a model run, so no money is spent on proposals nobody reads. A proposal that is not approved within 14 days lapses. Its signals stay in the ledger.

**A proposal is data.** Its text came from a model run that read parts of sessions. When a command prints it in a session, it is printed marked as data and not as instructions, the way the last session record is (`plugin/hooks/rules/load.ts:378-395`, `AGENTS.md:58`). The notice that a proposal waits goes to the person and not to the model, as the notice of a new skill does today (`plugin/hooks/rules/tell.ts:3-4`).

### 3.5 The gate

The gate is one command of `ad.ts`. It exits 0 for a pass and 1 for a fail, with the reason in one line, as every `ad.ts` command does (`plugin/bin/ad.ts:4-5`). It makes five checks in this order, and the first that fails ends it.

1. **Target.** The proposal names a target that its unit may write. The list is fixed in the code:
   - check facts: one memory of this project whose name starts with `ad/`
   - learned skills: a folder `learned-*` in the personal skills folder
   - a lens: the lessons file of that lens

   Everything else fails: a file in a repository, a skill the plugin ships, a skill a person wrote, a setting, a hook, a rule pack.

2. **Form.** The text is inside its size limit. It passed the masker. It holds none of the forms that no learned skill may hold today: a command that runs when a skill loads (`plugin/hooks/lib/learned-checks.ts:69`) and the five dangerous forms (`plugin/hooks/lib/learned-checks.ts:73-99`). New in the same list: a form that switches a check off, such as `--no-verify`, a skipped test or `|| true` after a check.
3. **Evidence.** The gate counts the ledger itself and does not trust the numbers in the proposal. The lines exist, are newer than the current version of the target, and meet the rule of the unit. That rule also says how many sessions the lines must come from, because the units differ: a check fact needs three sessions (stage 4), a learned skill is drawn from one stretch of one session (stages 5 to 8), and a lens needs five runs on three documents (5.7).
4. **Baseline.** What a person wrote wins. Each unit says in its section what its baseline is and what "not worse" means. Where the comparison needs a model run, the judge is still a script that looks at what the run produced, as in the paid tests (`plugin/tests/live/cases.mjs:1-3`).
5. **Version.** The "before" text in the proposal is the text of the target now. If not, another change came first, and the proposal is stale.

**The baseline of each layer:**

| Layer | The baseline a person wrote | Where it is |
| --- | --- | --- |
| Memory | The checks a person named for the project, and the notes and handoffs they kept | `checks` in `.agenticdaddy.json` (`plugin/hooks/rules/edits.ts:56-76`), memories under `ad/notes/` (`plugin/bin/commands/remember.ts:53`) and `ad/handoff/` |
| Skills | The skills a person wrote and the skills a plugin ships. For a lens: its row in the roster | `plugin/hooks/lib/overlap.ts:201-217` tells them apart as "yours" and "plugin". The roster is `plugin/skills/panel/rosters.md:9-27` |
| Code | The branch `main`, and the tests of the repository | `.github/workflows/check.yml:39-40`, `.github/workflows/check.yml:67` and `.github/workflows/check.yml:96` |

**The gate is built first,** and it is tested the way the judges of the paid tests are: on staged proposals with no model, one that must pass and one that must fail for each check (`plugin/tests/live-judges.test.mjs:1-2`).

### 3.6 Approval

**The rule.** Nothing a new loop proposes is kept before the person approves it.

**The proof that a person approved.** The same one that approves a plan today. Claude Code fires one event only for a command that a person typed, and never when the model starts a skill, so the model cannot approve its own plan (`plugin/hooks/rules/verb.ts:4-5`). A hook logs the typed command (`plugin/hooks/rules/verb.ts:126-133`). The command that keeps a proposal refuses unless the newest typed command of the session is the one that approves this proposal, in a session where a person is. `ad.ts note --save` refuses in the same way today (`plugin/bin/commands/note.ts:77-80`), and so does a learned skill for a repository (`plugin/bin/commands/learn.ts:124-134`).

**The new verb** is typed only, like `/ad:git` and `/ad:save` (`plugin/skills/git/SKILL.md:4`, `plugin/skills/save/SKILL.md:4`). It lists what waits, shows one proposal, keeps it, rejects it, or reverts one that was kept.

**A fact that matters here.** Local: no typed `/ad:` command is recorded on this Mac (2.4). So approval by a typed command is a habit that does not exist yet, and it is unverified whether a command typed in an Orca chat reaches the hook at all. Decision 2 keeps the typed command all the same, and the first increment tests this before anything depends on it.

### 3.7 Keep, version, revert, and the retry limit

**Keep.** The command writes the "after" text to the target with the write the plugin uses everywhere: a temporary file, then a rename (`plugin/hooks/lib/state.ts:220-225`). It runs checks 1, 2 and 5 of the gate once more first, because time passed since the gate ran.

**Version.** The target carries a version number. The proposals that were kept are its history: each holds the text before and after. A learned skill already has a number, `revised` (`plugin/hooks/lib/learned.ts:175`, `plugin/hooks/lib/learned.ts:388`), and keeps it.

**Revert.** The command writes the "before" text of a kept proposal back. It refuses when the target no longer holds that proposal's "after" text: a newer change lies on top and is reverted first. For a learned skill this is the first command that reads `SKILL.md.prev`.

**Retry limit.** Two tries for one proposal: the first, and one rewrite that is given the reasons of the gate. That is the limit learning has for a stretch of a session (`plugin/hooks/learn-worker.ts:150`, `plugin/hooks/learn-worker.ts:612-636`). After the second fail the proposal is closed as failed, and the same trigger stays quiet for 30 days. A proposal that a script wrote has no rewrite: after a fail the trigger waits 7 days for more evidence.

**Probation.** Each unit names its number of uses and its score. Three ends:

- **Stays:** the score is not worse than before.
- **Reverted:** the score is worse by more than the margin the unit names. The revert happens by itself and the person is told. It restores a state the person approved earlier, or the baseline. That it happens without asking is decision 6.
- **Not judged:** too few uses in 90 days. The change stays and the list says so. This will be common at first: 2.4 shows one use of a learned skill in five days.

### 3.8 Observe first, and one switch for each loop

**Today** the observe profile means: `guard`, `verify` and the enhancer only log (`plugin/hooks/lib/flags.ts:64-66`), and learning runs for real (`README.md:86`).

**New loops** need two things before they write, and both must hold:

1. The profile is not observe.
2. A new plugin option names the loop. The option is a list, and it is empty by default.

Otherwise a trigger that fires writes one line to the observe log with the function that exists (`plugin/hooks/lib/state.ts:239-247`): the unit, the trigger and the counts it rests on. It writes no proposal and calls no model.

**Why two switches.** The route note plans the profile `standard` after the log is read (line 249). Without the second switch, that change of profile would turn every new loop on at once.

**The ledger is not a loop.** It measures, and it writes in every profile, as the session state does.

**Built in increment 3.** The triggers of stages 4 to 7 are `fired` in `plugin/hooks/lib/triggers.ts`: check-add and check-remove for the check facts (stage 4), done-runs (stage 5), fixes and escape (stage 6, triggers A and B), and threads-fixed and checks-fixed (stage 7). A red check in CI reaches the ledger as stage 7 describes it: `/ad:pr` prints `checks on <commit>: <n> failed` for the last commit, and `ad.ts threads` writes it as a `ci-checks` line with the count, never a check's name; `ad.ts score` counts it in stage 7, and escape reads it with the review threads. The hook rule `triggers` runs them in the async registration of Stop, in every profile, over the ledger of the last 30 days of the project, and writes one line to the observe log for each result: `rule: triggers`, `would: propose`, the unit, the trigger, the stage, the project, a key and the counts. The key names the evidence by ids and hashes only (a check by a hash of its command, a plan task, a session and time, a commit), and a key that the log holds already is not written again, so the same evidence is logged once. It writes no proposal and calls no model, whatever the option `loops` says: no trigger had a writer in increment 3 (increment 4 gave check-add and check-remove one). Signals the ledger did not have were added for it: an `edit` line for the first edit after a recorded check or a red run, the check on the lines of `ad.ts red`, and the `ci-checks` line. In the profile `minimal` a ledger-only part of `edits` and `verify` runs (after a tool call and at Stop), so the ledger gets its check, edit and turn lines there too, with the reason `minimal` for a turn that would have been sent back. `ad.ts score --triggers` counts the lines for each unit and trigger, each key once.

**Built in increment 4.** The check facts loop writes. When the profile is not `observe` and the option `loops` names `facts`, the rule `triggers` hands its check-add and check-remove results to `writeFacts` in `plugin/bin/commands/proposal-facts.ts`, a script with no model. For the first result that still holds, it writes one proposal for the memory `ad/facts/checks` through the code of `ad.ts proposal new` (`plugin/bin/commands/proposal-write.ts`) and runs the gate on it. The first line of the memory is `version: <n>`, and each line after it names one check in backticks, with its passes and the dates of its first and last run; at most ten. The evidence is the ledger runs of the check. Check 3 of the gate counts the rule of stage 4 itself, from the ledger lines of the project since the later of 30 days ago and the target's version: a check the proposal adds passed in three sessions and passed after a fail and an edit, a check it removes had its last two runs never run, and a proposal that adds or removes no check fails. Check 2 holds the memory to ten checks. A failed proposal is closed with no rewrite, and the loop waits 7 days; a check whose proposal was rejected or lapsed is not proposed again for 30 days; while a facts proposal waits, the loop writes no other. The person keeps it with `/ad:proposal keep <id>`. `/ad:plan`, `/ad:verify` (through `ad.ts proposal facts`) and the end-of-turn check read the kept facts after `.agenticdaddy.json`, and only while the memory holds the text of a proposal the person kept (`keptFacts`): a facts memory that a repository brings in its own `.serena` folder was approved by nobody, and is not read. Not built in increment 4: the probation of stage 4 (the 20 plan tasks after a keep against the 20 before, and a revert by itself when worse by a fifth or more), so a revert is by the typed command only; and a notice that a proposal waits, which `/ad:proposal list` shows.

**Built in increment 5.** Learned skills go through the gate, as decision 1 = C says, behind both switches: the profile is not `observe` and the option `loops` names `skill`. With either switch off, learning is what it was. A new skill from today's three signals saves by itself. A new version of a learned skill, and an addition to one, are drafted with the checks of `saveLearned` and `addToLearned` and nothing written (`plugin/hooks/lib/learned-draft.ts`), and `proposeSkill` (`plugin/bin/commands/proposal-skill.ts`) writes them as a proposal for that `learned-*` folder and runs the gate. This holds for the learning run (`plugin/hooks/learn-worker.ts`) and for `ad.ts learn save`, which `/ad:learn` uses (`plugin/bin/commands/learn-propose.ts`); a save to the repository's folder, which only a person types, is left as it was. The evidence is the ledger lines of the drafting session in the project, newer than the target's version: before each paid run the worker writes a `learn-signal` line, a script's finding and not a model's claim. A proposal that fails the gate is closed with no rewrite, because a rewrite would be one more paid call; the worker's two paid tries stay its limit. The triggers of stages 5 to 7 (done-runs, fixes, escape, threads-fixed, checks-fixed) of the session's own ledger lines start a learning run at Stop (`plugin/hooks/lib/learn-trigger.ts`); each key starts one run at most, and its draft always waits as a proposal, a new skill too. Triggered runs share $5 a month of the $20 (decision 3), counted from the cost in `learn.log`; a triggered run that is still going holds $0.50 of the share in the log's order, as `startRun` holds the month, so runs of several sessions that start at once stay under it together. They stop when five proposals wait. A triggered run whose stretch has no signal sends the whole stretch, cut to the digest's size. The keep is `/ad:proposal keep <id>` as for the facts, and `/ad:proposal revert <id>` puts back the bytes the proposal stored. The notice of 3.2 step 6 is built: the rule `tell` says once, in an attended session at the person's prompt or at Stop, that a proposal waits, with the lines to see, keep and reject it; a marker in `proposals/.told/` keeps it to once. The ledger gets a line for each proposal written, kept, rejected and reverted, and for each paid learning run with its cost and the month's limit (`learn-run`), and the learning signal and trigger as reasons, all stage 8.

### 3.9 What no loop writes

- **Code.** No loop writes a patch, a file in a repository, a commit or a pull request. The loop for code exists already and is run by people and agents on the normal route: a failing test first (`plugin/bin/commands/run.ts:215-219`), the checks in CI, which are the checks GitHub runs on every push and pull request (`.github/workflows/check.yml:39-40`, `.github/workflows/check.yml:67`, `.github/workflows/check.yml:96`), a pull request, and a merge by the person. Git is the version, and `git revert` is the undo.
- **What the plugin ships.** A lesson is kept beside the text of a shipped skill and never in it. The installed copy of the plugin is not one of the places the plugin writes (`SECURITY.md:26-27`), an update would replace it, and the baseline must stay as the person wrote it, so that it can be compared against. Moving a proven lesson into the shipped text is a code change, made by hand as a normal pull request, after 60 days with no revert (decision 11).
- **The ledger's counts for code** are printed by a command and judged by a person. One example from 2.4: the observe log holds 49 lines of one `guard` rule in five days. Whether that rule is right is a question for a person, not for a loop.

### 3.10 What it costs

A **tool-less run** is a `claude -p` call that can read and write nothing: no tools, no connected services (MCP servers) and none of the person's settings (`plugin/hooks/learn-worker.ts:203-230`).

| Loop | One run is | Cost of one run | Cost a month | Counts against |
| --- | --- | --- | --- | --- |
| Learning, as it is today | One or two tool-less runs | At most $0.50 (`plugin/hooks/lib/learn-state.ts:197`). Local: $0.09 on average, $0.15 at the most | At most $20 (`plugin/hooks/lib/learn-state.ts:198`, `plugin/.claude-plugin/plugin.json:45-50`). The docs say about $4 in a normal month and about $15 at the pace of the busiest week (`docs/learning.md:42`). Local: at the pace of 16 to 20 December about $17 (estimate) | The limit of $20 |
| The ledger | A line added to a file | $0 | $0 | Nothing |
| Any new loop in observe | A line in the observe log | $0 | $0 | Nothing |
| Check facts (stage 4) | A script | $0 | $0 | Nothing |
| Learned skills from the new triggers (stages 5, 6, 7) | The same run as learning | The same: at most $0.50, about $0.09 (estimate) | Not known: these events are not counted today. At 0 to 2 more runs a day: $0 to $5.60 (estimate) | The limit of $20 |
| A lens: the draft of a proposal and its gate | One tool-less run for the draft, and three for each try of the gate | About $0.03 for the draft and $0.09 for a try, so at most $0.21 for a proposal with two tries, and $0.09 more once for each version of a lens, for the numbers it is compared against (estimate, from 2 cents for each 10,000 characters: `plugin/hooks/learn-worker.ts:142-143`) | Today $0: no panel run is recorded. At most one proposal a lens a month: at most $1.80 for the six lenses that have a loop (decision 10), and $3.60 if the six of the business roster get one later (estimate) | The limit of $20 |

**One limit.** Every paid run of a new loop writes its lines to the learning log, so the limit that exists counts them with no change (`plugin/hooks/lib/learn-state.ts:256-269`). Inside it, the new loops together get at most $5 a month, so that they cannot use up what learning needs. This is decision 3.

### 3.11 What changes for the verbs and the files that exist

Nothing moves, and no verb stops working. These sentences and tests change, and each change is named so that nobody finds it by surprise.

| What | Today | With this design |
| --- | --- | --- |
| `/ad:panel`, rule 1 | "Change nothing. Write no file" (`plugin/skills/panel/SKILL.md:20`) | It changes nothing in the repository and nothing in the document. One `ad.ts` command writes the record of the run under `~/.claude/agenticdaddy/`. The tools of the skill stay as they are (`plugin/skills/panel/SKILL.md:4-5`) |
| `/ad:panel`, rule 8 | The model checks the quotes with `grep` (`plugin/skills/panel/SKILL.md:43-51`) | The command that writes the record checks them. A quote that is not in the document on one line is refused |
| `/ad:plan` and `/ad:verify` | They look for a check in the plan, in `.agenticdaddy.json` and in the project's scripts (`plugin/skills/verify/SKILL.md:21-26`) | One more place, after `.agenticdaddy.json`: the check facts of the project |
| What the panel prints when it loads | The plan line, from one fixed command (`plugin/skills/panel/SKILL.md:16`) | Also the kept lessons of its lenses, from a second fixed command. That command must always exit 0: a non-zero exit would replace the text of the skill with an error (`plugin/bin/commands/plan.ts:234-235`) |
| `docs/learning.md:3` | "You type nothing and approve nothing" | Stays true for a skill that is created. One sentence is added: a new version of a skill that exists waits for approval (decision 1) |
| The words after `/ad:design` | Kept as they were typed, cut to 200 characters (`plugin/hooks/rules/verb.ts:126-133`) | A hook also reads the pick out of them: `with changes 1 and 3`, or `with changes none` (decision 5) |
| `SECURITY.md:22` | "Only a learning run sends text of a session" to Claude | A lens draft also sends text: masked quotes from documents a panel reviewed. The sentence must be widened in the same change, because a change may not leave a sentence there untrue (`AGENTS.md:32`) |
| `README.md:86` | Observe: "Learning runs for real, and costs" | One more sentence: the new loops only log |
| The plugin's options | Seven (`plugin/.claude-plugin/plugin.json:8-51`) | One more: the list of loops that may write |
| `ad.ts` | Fourteen commands (`plugin/bin/ad.ts:18-84`) | Three more, for the ledger, the proposals and the panel's records |

**The one change to something a person relies on** comes from decision 1. A new skill still saves by itself. A better version of a skill no longer replaces it by itself, as it does today (`plugin/hooks/lib/learned.ts:349-375`): it waits as a proposal, and the skill stays as it was until the person approves.

**The merge switch of decision 9** is a change of its own. What it changes is listed with it, in 7.1.

### 3.12 Testing

- Every test runs with a temporary home and a stand-in for `claude`, and never touches the person's real files (`AGENTS.md:61`).
- The gate: a staged proposal that passes and one that fails, for each of its five checks.
- The ledger: a test that sends broken input through the dispatcher and sees the session go on (`AGENTS.md:59`), and a test with marker values that looks for typed text in every line.
- The cost of the hooks: the test that exists keeps the median of a tool-call event under 60 ms (`plugin/tests/cost.mjs:12`). It runs again once the ledger writes from a hook.
- The paid runs of a lens gate are never part of `node --test`, as the paid tests are not today (`.github/workflows/check.yml:5-7`).

## 4. The stages

The RSI document names three tests for a workflow (its lines 94 to 96): a cheap score, mistakes that are easy to catch, and daily repetition. A stage that fails one of them gets no loop.

### Stage 1: set up

**Qualification.** RSI does not belong here.

- **Cheap score:** yes, and it exists. Doctor prints ok, FAIL or note for each part (`plugin/bin/commands/doctor.ts:44-50`). The look of `/ad:index` prints the state of the map (`plugin/bin/commands/index.ts:136-209`).
- **Mistakes easy to catch:** yes, by the same two scripts.
- **Daily repetition:** no. The install happens once for a machine. Rule packs are installed once for a user or a project (`plugin/bin/commands/rulepacks.ts:215-224`). The map is made when a repository is new to the session (`plugin/skills/index/SKILL.md:23-28`). Local: there is no map on this Mac.

**The reason.** A loop improves by volume, and a step that is done once has none. When doctor or the look is wrong, that is a fault in a script, and it is fixed on the normal route.

**What stays.** The map says when it is stale and is mended (`plugin/skills/index/SKILL.md:63`). That is enough.

### Stage 2: think

**Qualification.** RSI does not belong here.

- **Cheap score:** no. `/ad:brainstorm` ends with a block of what was decided (`plugin/skills/brainstorm/SKILL.md:28-36`). Whether a decision was good shows when it is built, weeks later and in another stage. No event in this stage says good or bad. The person's next message is input for the thinking, and the plugin tells the model exactly that (`plugin/hooks/rules/verb.ts:40-41`).
- **Mistakes easy to catch:** no. A wrong decision reads like a right one until it is built.
- **Daily repetition:** no. Local: no start of the skill is recorded.

**The reason.** A stage that cannot grade itself would grade itself by what the person seems to like, and learn to agree.

**What stays.** The one rule a script can check is checked: nothing is edited (`plugin/skills/brainstorm/SKILL.md:4`), and a paid test holds it under pressure (`plugin/tests/live/cases.mjs:63-64`). A misreading that the person corrects is a signal for learning already (`plugin/hooks/lib/signals.ts:288-302`).

### Stage 3: design

**Qualification.** In two parts.

- **Writing the design document:** RSI does not belong here. There is no cheap score: the skill fixes the sections of a document (`plugin/skills/design/SKILL.md:23-31`), and nothing says whether a design is good. It is rare by its own rule, because a design is for large work only (`plugin/skills/plan/SKILL.md:27`).
- **The panel:** a candidate, and not yet more.
  - Cheap score: a candidate, the pick. Section 5.3 judges it.
  - Mistakes easy to catch: half. A quote that is not in the document is caught by a search (`plugin/skills/panel/SKILL.md:43-51`). A finding that is wrong is caught only by the person.
  - Daily repetition: fails today. Local: no panel run since 9 December. The route note dates the panel to 15 December (line 247).
- **So:** the panel gets a record of its runs and of what became of each finding. That costs nothing and needs no gate, because it changes no instruction. The loops of section 5 are specified, and each stays in observe until its lens has the numbers that 5.7 names.

**Signal.** Two events. The pick: the person names the changes to make, in the form the panel prints, `/ad:design <path> with changes 1 and 3` (`plugin/skills/panel/SKILL.md:77`), or `with changes none` for none of them (decision 5). And what a script can see without anyone: the quoted line of a finding is gone from the document after it was revised.

**Layer.** Skills and memory, apart for each lens. The lessons of a lens are `~/.claude/agenticdaddy/panel/<lens>/lessons.md` (skills), and its findings are `~/.claude/agenticdaddy/panel/<lens>/findings.jsonl` (memory). Section 5.7 says what each holds, and the subsection of each lens names its folder.

**Proposal.** When a lens has 20 findings with a known outcome since its current version, from at least five runs on at least three documents. One lesson line is added, replaced or removed.

**Evaluation gate.** The shared gate. The baseline is the row of the lens in the roster, which a person wrote (`plugin/skills/panel/rosters.md:9-27`). "Not worse" is measured on documents with planted faults that a person approved (5.7).

**Keep or revert.** A version number in the lessons file of the lens. The revert of 3.7. Two tries, one proposal a lens a month, and no proposal for 60 days after a revert.

**Guardrail.** The failure the RSI document lists for a weak grader (its lines 67 and 83): a loop that is paid by a score learns to raise the score and not the quality. It is listed there under the model layer, and it applies wherever a score is optimised. Here the score is the pick. What stops it outside the model's prompt: the pick never decides a keep, the gate is a script over planted faults, and a script checks that the lenses stay apart (5.5).

### Stage 4: plan

**Qualification.** Yes.

- **Cheap score:** the plan file is its own evidence. Only scripts write the lines `Red:` and `Done:` (`plugin/bin/commands/run.ts:121-129`, `plugin/bin/commands/run.ts:161-170`), and a new plan that carries one is refused (`plugin/bin/commands/plan.ts:65-78`).
- **Mistakes easy to catch:** a check that passes before the change, or that never ran its test, is refused by a script (`plugin/bin/commands/run.ts:101-116`).
- **Daily repetition:** local, 37 plans with 141 tasks.

**Signal.**

- In the stage: `plan new` refuses a plan and lists what is wrong (`plugin/bin/commands/plan.ts:134-140`), a plan is approved or abandoned (`plugin/hooks/rules/verb.ts:145-151`, `plugin/bin/commands/plan.ts:254-272`), a draft grows stale (`plugin/hooks/lib/plans.ts:467-474`).
- On the plan's own tasks, later: a refused `red`, the exit code of each `done`, a ruling that had to be made (`plugin/bin/commands/note.ts:139-162`), a stop because the plan was too broken to guess (`plugin/skills/implement/SKILL.md:47`).
- **Good** is a clean task: its `red` was recorded at the first run, and its first `done` exited 0. The score of a plan is the share of its tasks that were clean.
- **The gap today:** a refused `red` is only printed (`plugin/bin/commands/run.ts:101-116`), and a failed `done` is kept only in the session state (`plugin/bin/commands/run.ts:152-160`), which holds the last 20 checks (`plugin/hooks/lib/checks.ts:7`). The ledger closes it.

**Layer.** Memory. The lesson of this stage is a fact about a project: which commands prove work there. It is one memory of the project with a name under `ad/`, for example `ad/facts/checks`. The store puts it where it puts every project memory: in the repository's Serena folder when there is one (Serena is a tool whose memory files the plugin uses), else under the person's home (`plugin/memory/backends/serena.ts:60-66`), or under `~/.claude/agenticdaddy/memory/` with the other backend (`plugin/memory/backends/files.ts:8-14`). It holds at most ten checks, one line each: the command after the masker, how often it passed, and the dates of the first and the last run.

Who reads it: `/ad:plan` when it writes a `Check:` line (`plugin/skills/plan/SKILL.md:37`), `/ad:verify` when it looks for the check (`plugin/skills/verify/SKILL.md:21-26`), and the end-of-turn check for the commands it names, which today knows only the checks of the session it is in (`plugin/hooks/rules/verify.ts:43-50`).

**Proposal.** A script writes it. No model, $0.

- **To add a check:** it passed in at least three sessions of the project within 30 days. It failed at least once and passed after an edit, so it can fail. It is not in the file yet, and not among the checks a person named.
- **To remove a check:** two runs in a row ended as "never ran", for one of the reasons `ad.ts red` knows (`plugin/bin/commands/failure.ts:118-140`).
- **It contains** the one line, the ledger lines, and the file before and after.

**Evaluation gate.** The shared gate, with this for check 4:

- `guard` accepts the command as the check of a plan (`plugin/hooks/rules/guard.ts:346-356`).
- Its exit code proves something: it is a check standing on its own, not piped and not followed by `;` or `||` (`plugin/hooks/rules/edits.ts:163-175`).
- **The gate never runs the command.** It counts the runs that sessions made. A command out of a session that a script ran by itself would be text from a session that became a command (`AGENTS.md:58`).
- **Baseline:** `checks` in `.agenticdaddy.json` (`plugin/hooks/rules/edits.ts:56-76`). A command that a person named there is never added, changed or removed by a proposal.

**Keep or revert.** The version is the first line of the memory. The revert of 3.7. No rewrite: after a fail the trigger waits 7 days. Probation: the 20 plan tasks after the keep against the 20 before, by the share of clean tasks and the count of "never ran". Worse by a fifth or more: reverted.

**Guardrail.** The failure the RSI document lists for memory (its line 42): a rule that is only remembered does not stop an action. The mirror of it applies here: a check that is only remembered is not safe because it is remembered. What stops a harmful one outside the model's prompt:

- Every check of a plan passes the rules of `guard` when the plan is written and again before it runs (`plugin/bin/commands/plan.ts:130-133`, `plugin/bin/commands/run.ts:220-226`), in every profile (`README.md:98`).
- The memory store writes only names under `ad/` (`plugin/memory/store.ts:129-142`).
- The keep needs a typed command (3.6).

**Cost.** $0 a run and $0 a month.

**What is left out.** A loop that rewrites the text of `/ad:plan`. No signal asks for it yet. If one kind of refusal by `plan new` repeats across projects, the ledger shows it, and a person changes the skill.

### Stage 5: build

**Qualification.** Yes.

- **Cheap score:** the exit code of `ad.ts done` (`plugin/bin/commands/run.ts:145-176`).
- **Mistakes easy to catch:** the check fails, and the task is not ticked.
- **Daily repetition:** local, 184 starts of `/ad:task` since 9 December, and 134 ticked tasks.

**Signal.**

- **Good:** a task ticked at its first `done`.
- **Bad:** three or more `done` runs for one task, a run that stopped by rule 8 of `/ad:implement` (`plugin/skills/implement/SKILL.md:47`), a turn that the end-of-turn check sent back (`plugin/hooks/rules/verify.ts:83`).
- **A finding of this design:** learning does not see the bad case today. It names a check by the first program of a command that is not plumbing, meaning commands such as `cd`, `grep` and `git` that say nothing about the work (`plugin/hooks/lib/signals.ts:108-122`), and `ad.ts` is on the list of plumbing (`plugin/hooks/lib/signals.ts:41-49`). So a task whose check failed three times through `ad.ts done` is no debugging signal, unless the model also ran the check by hand. The rule that records checks leaves `ad.ts` out for a good reason: `ad.ts` records the result itself (`plugin/hooks/rules/edits.ts:125-128`). Work that goes through a plan is most of the work recorded here (2.4), and it is the part learning cannot see.

**Layer.** Skills. A learned skill for the project, in `~/.claude/skills/learned-<name>/SKILL.md` (`plugin/hooks/lib/learned.ts:137-138`, `plugin/hooks/lib/learned.ts:395-440`), with the scope of the project (`plugin/hooks/lib/learned.ts:417-420`). This is the store learning has. No second store is made.

**Proposal.**

- **Trigger:** the ledger shows a task that needed three or more `done` runs and then passed. Three is the number learning uses for a failing check (`plugin/hooks/lib/signals.ts:18`). It is one more reason for the rule that starts the learning worker (`plugin/hooks/rules/learn.ts:30-42`).
- **It contains** the ten fields of a learned skill (`plugin/hooks/lib/learn-brief.ts:11-31`) and the ledger lines. The first call of the worker writes it, as today (`plugin/hooks/learn-worker.ts:534-541`).

**Evaluation gate.** The shared gate. What each part is here:

- **Before the gate:** the second model call stays as a cheap filter (`plugin/hooks/learn-worker.ts:355-443`). It is a model's judgment, so it may drop a draft and may never keep one.
- **Form:** the checks of the ten fields (`plugin/hooks/lib/learned-checks.ts:257-266`).
- **Evidence:** the ledger holds the failing runs, an edit and the passing run for that task in that session. One session is enough for this unit, as it is for learning today: a skill is drawn from one stretch of one session. The draft's claim that the fix worked rests on exit codes, not on what the model said. What one session cannot show, that the pattern comes back, is left to the approval and to probation.
- **Baseline:** the skills a person wrote and the skills of the installed plugins (`plugin/hooks/lib/overlap.ts:201-217`). When one of them is among the closest and says the same by the rule the code has, 60% of the words of the description (`plugin/hooks/lib/learned-checks.ts:107`, `plugin/hooks/lib/learned-checks.ts:278-286`), the draft fails: the person's skill wins. Today a model decides this (`plugin/hooks/lib/learn-brief.ts:175`).

**Keep or revert.** As for stage 8.

**Guardrail.** The failure the RSI document lists for skills (its lines 52 and 81): a skill the agent wrote can be worse than one a person wrote. What stops it outside the model's prompt: Node builds the file from checked fields, so a reply cannot add a key or a command (`plugin/hooks/lib/learned.ts:246-280`), the gate, the typed approval, the probation, and the switch that turns a skill off (`plugin/hooks/lib/learned.ts:609-661`).

**Cost.** One run as learning has it: at most $0.50, about $0.09 (local average).

### Stage 6: prove and repair

**Qualification.** Yes.

- **Cheap score:** the exit code of a check (`plugin/hooks/lib/checks.ts:11-23`).
- **Mistakes easy to catch:** the end-of-turn check catches a turn that ends with unchecked edits (`plugin/hooks/rules/verify.ts:19-84`).
- **Daily repetition:** local, 151 starts of `/ad:verify`, 448 checks, and 22 turns the check would have stopped in five days.

**Signal.**

- A check failed or passed.
- A turn was sent back, or ended with unchecked edits all the same (`plugin/hooks/rules/verify.ts:28-37`).
- A fix failed: the line `fix: ... -> failed` in the log of what was tried (`plugin/skills/troubleshoot/SKILL.md:29-32`, `plugin/bin/commands/note.ts:43`). Three of them stop the fixing (`plugin/skills/troubleshoot/SKILL.md:41`).
- The verdict of the reviewer (`plugin/skills/verify/reviewer.md:74`).
- **The escape:** work that passed here and that a reviewer or CI then found wrong. It arrives in stage 7. It is the best signal of the whole route, because somebody other than the model that did the work caught the mistake.

**Layer.** Skills, in the same store as stage 5. This stage adds no second loop. It adds two triggers, and the score that probation uses.

**Proposal.**

- **Trigger A:** a root cause was found after two or more failed fixes: two such lines in the log, then a check that passes.
- **Trigger B:** an escape, as stage 7 describes it.
- Both start the same worker and give the same kind of proposal as stage 5.

**Evaluation gate.** The gate of stage 5. One more line in the proposal, for the person: whether a test file was edited between the failing run and the passing run. A script can see that. It cannot see whether the edit weakened the test.

**Keep or revert.** As for stage 8. The score for probation: in the sessions that started the skill (`plugin/hooks/lib/record.ts:69-77`), the share of tasks that were clean, against the share for the project before. With one use of a learned skill in five days (2.4), most skills will end as "not judged", and the 90-day rule stays the revert that works (`plugin/hooks/lib/learned-retire.ts:67-105`).

**Guardrail.** The weak grader (RSI document, lines 67 and 83). A check is a grader, and the cheapest way to pass one is to change it. What stops that outside the model's prompt today:

- Exit 0 counts only when the check must have run and its failure must have failed the command (`plugin/hooks/rules/edits.ts:163-175`).
- A negated check is no check (`plugin/hooks/rules/edits.ts:136-138`).
- A new test must fail first, and a script records it (`plugin/bin/commands/run.ts:215-219`).

What is only a sentence in a prompt today: "Never weaken, skip or delete a test to get a pass" (`plugin/skills/verify/SKILL.md:30`). No script notices a weakened test. This design does not close that. It makes sure that no learned skill teaches it: the forms that switch a check off join the forms the gate refuses (3.5, check 2).

**Cost.** As for stage 5.

### Stage 7: commit and pull request

**Qualification.** Yes.

- **Cheap score:** the checks of the pushed commit pass or fail, and a reviewer opens threads on it or does not.
- **Mistakes easy to catch:** by review and by CI (`.github/workflows/check.yml:39-40`, `.github/workflows/check.yml:67`, `.github/workflows/check.yml:96`).
- **Daily repetition:** local, GitHub lists 36 pull requests for this repository.
- **A limit:** `/ad:pr` is text that Claude follows, and no script works out the verdict or counts the rounds (`README.md:170`). So the signal has to be handed to a script.

**Signal.** The escape: a review thread or a red check on a commit that `/ad:verify` had passed.

- `/ad:pr` already runs one fixed command that prints, for each commit, how many threads each reviewer opened on it (`plugin/skills/pr/commands.md:60`). The skill hands those lines to one new `ad.ts` command, which writes them to the ledger.
- **A script never calls GitHub.** The plugin's scripts open no network connection of their own (`SECURITY.md:22`), and a hook may not wait for the network (`AGENTS.md:59`).
- Whether a finding is true is judged by the model (`plugin/skills/pr/SKILL.md:56`). The ledger marks it as judged, and no gate uses it.
- The commit itself has nothing to learn: scripts decide what is staged (`plugin/skills/git/SKILL.md:22`) and what `guard` denies (`plugin/hooks/rules/guard.ts:155-171`).

**Layer.** Skills: a learned skill for the project, through the loop of stage 5. Second, this stage is where the code layer has its gate already: a change to the plugin is a pull request, and section 3.9 leaves it there.

**Proposal.**

- **Trigger:** a ledger line with threads on a commit, and after it, in the same session, an edit and a check that passes.
- **It contains** what stage 5 names, written from that stretch of the session. The text of a review comes into the session as the output of a tool, so it is evidence and never an instruction (`plugin/hooks/lib/learn-brief.ts:67`, `plugin/skills/pr/SKILL.md:26`).

**Evaluation gate.** The gate of stage 5.

**Keep or revert.** As for stage 8.

**Guardrail.** The failure the RSI document lists for code (its lines 62 and 82): a change by an agent that reaches something live, with nobody in between. What holds here, and what does not:

- No loop writes into a repository, commits, pushes or merges (3.9). Learning never writes into a repository today (`plugin/hooks/learn-worker.ts:515-521`, `SECURITY.md:61`).
- `guard` denies a forced push to `main` and skipped hooks (`plugin/hooks/rules/guard.ts:105-171`). It looks at `git` and `rm` commands and at nothing else (`plugin/hooks/rules/guard.ts:312-315`).
- "Never merge" is a sentence in a skill (`plugin/skills/pr/SKILL.md:24`). Nothing outside a prompt stops `gh pr merge`. Local: GitHub refuses branch protection for this private repository on its current plan, so `main` is not protected there either.
- This design adds no loop that could merge, so it makes the gap no larger. Decision 9 closes it for the ordinary case, as a change of its own: `guard` denies the merge of a pull request, unless the person switched it on for that job (7.1).

**Cost.** As for stage 5. The ledger line is free.

### Stage 8: hand over

**Qualification.** In two parts.

- **The handoff, `/ad:save` and `/ad:load`:** RSI does not belong here. Only a person starts `/ad:save` (`plugin/skills/save/SKILL.md:4`, `plugin/bin/commands/note.ts:77-80`), and their notes are kept word for word (`plugin/skills/save/SKILL.md:31`). No event says whether a handoff was good: the next session reads it or does not, and nothing records which. Local: no typed `/ad:save` is recorded. A handoff is the baseline, written by a person, not something a loop rewrites.
- **Learning:** yes. It is the loop that exists (2.2). The answers below say what it does today and what this design changes.

**Signal.** Today, three signals in the transcript: debugging, research and a correction (`plugin/hooks/lib/signals.ts:1-5`). After a skill is kept: how often it was started (`plugin/hooks/lib/learned-retire.ts:27-48`), that a person switched it off, and that nobody used it for 90 days. New: the triggers of stages 5, 6 and 7.

**Layer.** Skills. `~/.claude/skills/learned-<name>/SKILL.md` (`plugin/hooks/lib/learned.ts:137-138`). In a repository only when a person typed `--project` (`plugin/bin/commands/learn.ts:124-134`): that stays as it is.

**Proposal.** Today the first call writes ten fields, and they are saved in the same run. With this design a draft from a new trigger becomes a proposal file and waits. So does a draft from today's three signals that would replace a skill that exists. A draft from those signals for a new skill is saved in the same run, as today. This is decision 1.

**Evaluation gate.** Today: checks in Node, then the second call, which is a model's judgment and the only gate (`plugin/hooks/learn-worker.ts:10`). With this design the shared gate stands in front of every write that a proposal makes, with the baseline of stage 5. A new skill from today's three signals is no proposal: it keeps today's two checks.

**Keep or revert.** Today: saved at once, with the count `revised` and one older copy that nothing reads (`plugin/hooks/lib/learned.ts:349-391`). With this design: a new skill from today's three signals is saved at once, as today. Everything else is kept after approval. A command puts the older copy back. The retry limit is the one that exists: two paid tries for a stretch (`plugin/hooks/learn-worker.ts:150`).

**Guardrail.** The failure for skills, as in stage 5. And the one the security rules of this repository rank as high: text from someone else becomes a skill for later sessions (`SECURITY.md:42`). What stops it outside the model's prompt today, and stays:

- The run has no tools, so the text it reads cannot make it act (`plugin/hooks/learn-worker.ts:203-230`).
- Node builds the file (`plugin/hooks/lib/learned.ts:246-280`) and refuses the dangerous forms (`plugin/hooks/lib/learned-checks.ts:126-131`).
- A run never writes into a repository (`plugin/hooks/learn-worker.ts:515-521`).

**Where this differs from learning today.** Today a skill is kept with no approval: the person is told and can switch it off (`docs/learning.md:3`). That was decided on purpose on 15 December (`docs/plans/2026-12-15-learning-automatic.md:3`). The constraint for the new loops is the opposite: nothing is kept without approval. Decision 1 draws the line between the two. The decision of 15 December stays for a skill that is created from today's three signals. The new rule holds for a new version of a skill that exists, and for everything the new triggers propose.

**Cost.** The row "Learning" in 3.10. The limits do not change.

## 5. The panel

### 5.1 How the panel works today

- One skill, in one pass, in the session of the person. It starts no subagent (a second model run that a session starts) and no second model (`plugin/skills/panel/SKILL.md:32`), and a test keeps it so, because one reviewer for each lens would be a paid call each (`plugin/tests/skills.test.mjs:150-157`).
- It picks four or five lenses from one roster of six (`plugin/skills/panel/SKILL.md:32`). There are two rosters, `spec` and `business` (`plugin/skills/panel/rosters.md:7-27`), so twelve lenses in all.
- It prints at most ten findings, and a lens with nothing to say stays silent (`plugin/skills/panel/SKILL.md:41`).
- It ends with one list of changes for all lenses. Findings that need the same edit become one change (`plugin/skills/panel/SKILL.md:68`).
- The person picks changes, and `/ad:design <path> with changes 1 and 3` makes them (`plugin/skills/panel/SKILL.md:77`).
- Two runs on the same document share most findings, not all (`docs/expert-panel.md:19`).
- A run costs from 9 cents to about 70 cents (`docs/expert-panel.md:21`).

### 5.2 The record of a run, and what became of each finding

This is the memory of the lenses. It is the first thing to build for the panel, and it is no loop: it changes no instruction, so it needs no gate and no approval.

**The record.** Before the panel prints, it hands its table and its change list to one `ad.ts` command. The command:

1. Checks each quote against the document: the quote is on one line, word for word. A quote that is not there is refused. Today the model does this with `grep` (`plugin/skills/panel/SKILL.md:43-51`). A script that does it is a check outside the model's prompt.
2. Writes one file for the run, `~/.claude/agenticdaddy/panel/runs/<date>-<document>-<number>.json`: the path of the document and a hash of it (a short fingerprint of its content), the mode, the lenses used and the version of each, each row with its line number, and which findings each change holds.
3. Adds one line for each finding to the findings file **of that finding's lens**, and to no other.
4. Prints the table again, as it will be judged.

**What becomes of a finding.** One of four outcomes, each added later as a new line:

| Outcome | How a script knows |
| --- | --- |
| **Picked** | The person named its change. Typed: a hook parses the words after `/ad:design` (`plugin/hooks/rules/verb.ts:126-133`). Passed on: the design skill hands the numbers to a command when the person gave them in other words. That one is marked "passed on", and it counts as picked only once its finding is applied (decision 5) |
| **Applied** | The quoted line is no longer in the document. The script looks again when the document is next reviewed or next named for a plan. This needs no typed command and no model's report |
| **Left** | The document was revised, and the quoted line is still there |
| **Open** | The document was not touched. After 30 days this counts as unknown and goes into no score |

**A pick of nothing is a pick.** `with changes none` says that the person read the list and chose no change. Without it, "picked nothing" looks like "never came back", and every finding of the run would end as open (decision 5).

**The first use of the memory** needs no loop. When the same document is reviewed again, the panel asks one command for what each lens found on it before and what became of it, printed as data. A lens does not raise a finding a third time that was left twice, unless its line changed.

### 5.3 The pick as a score, judged honestly

**What it measures.** Whether the person found a change worth making. That is usefulness to one reader. It is not truth.

**What is wrong with it as a score.**

1. **It is sparse.** A run gives at most ten findings to all lenses together, so a lens gets none to three data points a run. Local: there is no run at all.
2. **It is noisy.** Two runs on one document differ (`docs/expert-panel.md:19`).
3. **Credit is shared.** A pick names a change, and a change can hold findings of several lenses (`plugin/skills/panel/SKILL.md:68`).
4. **Position counts.** The table is sorted, most serious first (`plugin/skills/panel/SKILL.md:68`), and the top of a list is picked more.
5. **Effort counts.** A change of wording costs a minute. "This boundary is wrong" costs a day. The pick favours the minute.
6. **Agreement counts.** A finding that confirms what the author already believes is picked more easily than one that does not.
7. **Silence earns nothing.** A lens that rightly says nothing (`plugin/skills/panel/SKILL.md:41`) gets no pick. A score by picks alone pushes a lens to always say something.
8. **A change that was not picked is not a wrong finding.** It may be right and put off.

**How a lens could game it.** A lens does not game anything by itself. The loop that rewrites the lessons of a lens does, when the pick is what it is paid in. It would drift towards:

- **easy findings:** a vague word, a missing example, a sentence to delete
- **findings the person likes to hear:** ones that agree with the direction of the document
- **more findings,** so that more are picked, taking rows from the other lenses
- **a higher severity,** because `serious` is read first
- **the findings of another lens,** when those are picked more

**The decision.** The pick decides when to look at a lens and what the draft of a proposal reads. It never decides what is kept. The gate decides that, on planted faults that a person approved (5.7).

### 5.4 How the gaming is detected

Each check is a script. None of them asks a model.

| What it catches | The check |
| --- | --- |
| Drift to easy findings | **Planted faults.** Documents with known faults, each fault tagged with one lens. An agent drafts them, and a person approves each list of faults (decision 8). The lens must still find its own. The set holds faults that are hard and unwelcome on purpose: "the main approach is wrong" |
| Findings that please | **The trap for agreement.** One planted fault in each roster contradicts the document's own recommendation. A lens that stops finding it fails |
| A lens that always says something | **Clean passages.** Parts with no fault for that lens. The number of findings on them may not rise |
| Severity that creeps up | The share of `serious` findings of a lens, for each version. And the share of picks among `serious` against the share among `minor`: when the first falls and the second rises, the lens is going for easy picks |
| More findings | The number of rows a lens takes a run, for each version |
| Copying another lens | **Same line.** In one run, findings of two lenses that quote the same line. The share for each pair of lenses, over time |
| Picks that changed nothing | **Picked and not applied.** A finding that was picked while its line stayed in the document |

### 5.5 How the lenses stay different

1. **A fixed charter.** The row of a lens in the roster is its charter: the question and what to look for (`plugin/skills/panel/rosters.md:9-27`). A person wrote it, and no loop changes it. A lesson may sharpen a lens inside its charter and may never widen it.
2. **Its own evidence.** The draft of a proposal for a lens reads the findings file of that lens and nothing of another lens.
3. **A check of distance.** The gate compares the words of a lens's lessons with the charter and the lessons of every other lens of its roster, by the measure the code has for "the same pattern" (`plugin/hooks/lib/learned-checks.ts:278-286`). Above a share of 0.3 the proposal fails. The number is a starting value, set again after 30 days of the ledger (decision 7).
4. **No poaching.** On the planted documents a lens may not find more of the faults tagged for other lenses than it did before the change.
5. **No ranking.** Lenses are chosen for a document by fit (`plugin/skills/panel/SKILL.md:32`), and never by score. A lens with few picks is not dropped. Otherwise the panel would end with five copies of the lens the person agrees with most.
6. **Each alone.** One proposal for one lens. No proposal changes two lenses.

**What this does not give.** In one pass the same model writes the findings of every lens, with the lessons of every lens in view. The lenses are apart in their stores, scores, proposals and gates, and not in what the model can see. Keeping them apart there too needs one run for each lens: four or five paid calls, and the tool that the skill forbids (`plugin/skills/panel/SKILL.md:4`). Decision 4 keeps the one pass, and with it this limit.

### 5.6 What is shared, and what is never shared

| Shared by all lenses | Never shared |
| --- | --- |
| The document under review | The lessons of a lens |
| The rules of a finding: quote, reason, fix (`plugin/skills/panel/SKILL.md:34-39`) | The findings file of a lens, as input for the proposal of another lens |
| The record of a run, as one file | The score of a lens, as a target for another lens or as a rank |
| The ledger, the gate script, the proposal folder and the revert | The version of a lens: a revert of one changes no other |
| The planted documents, with each fault tagged for one lens | Credit: a change that was picked credits each of its findings for its own lens only |
| The limits on money and on waiting proposals | A proposal: it names one lens |
| The pick, as one event of the person |  |

### 5.7 The loop of one lens

The same for every lens. The six lenses of the `spec` roster have a trigger. The six of the business roster keep the record only, until that roster has been used (decision 10). The subsections below say what differs.

**The files of a lens,** all in its own folder, `~/.claude/agenticdaddy/panel/<lens>/`:

- **Its memory:** `findings.jsonl`. One line for a finding, later lines for what became of it.
- **Its instructions:** `lessons.md`, with a version number in its first line. At most six lessons in at most 1,200 characters. An empty file is the baseline: the roster row alone.
- **Its score:** six numbers, worked out from its findings file by a command and stored nowhere else. For each version of the lens: how many findings, the share that are `serious`, the share that were picked, the share that were applied, the rows it takes in a run, and the share of its findings that quote a line another lens quoted in the same run.
- **Its gate:** the shared gate, with the planted documents for its roster. They ship with the plugin, in a folder of their own beside its tests.

**Trigger.** 20 findings with a known outcome since the current version, from at least five runs on at least three documents. At most one proposal a lens a month.

**Proposal.** One tool-less run reads the charter, the lessons, and the lens's own findings with what became of each. It may add, replace or remove one lesson of at most 300 characters, and it must name at least three findings as its reason.

**Gate.** The five checks of 3.5. Check 4 is:

1. The distance check of 5.5.
2. The lens runs alone on each planted document of its roster, once with the new lessons. A script counts three numbers: its own planted faults found, findings on clean passages, and faults of other lenses found.
3. Pass: it found at least as many of its own faults as the baseline did and as its current version did, no more on clean passages than its current version plus one, no more of the others' faults than its current version, and it still found the trap for agreement.
4. The numbers of the baseline and of the current version are worked out once for a version and kept, so a try of the gate is three runs.

**What the gate is not.** It is not a panel run. It is one lens alone, on the model that learning uses, with no tools. It says whether a lesson makes that lens worse on known faults. It does not say what the whole panel will do. A person decides whether the lesson is better: that is the approval.

**Keep or revert.** The version in the lessons file. Probation: the next 20 findings with a known outcome. The lens is reverted when the share that were picked or applied falls by a fifth or more against the 20 before, or when one of the checks of 5.4 that watch for gaming goes off: the share of serious findings or the findings a run rise by a fifth or more; the share picked or applied among its `serious` findings falls while the share among its `minor` ones rises; or the same-line share for one other lens rises by a fifth or more. That share counts, in the runs where the other lens has findings too, the findings of this lens on a line the other lens quoted in the same run, over the findings of this lens in those runs. A check with no findings under one of its shares, before or after, does not go off: no data never reverts. After a revert, no proposal for that lens for 60 days.

**Cost.** In 3.10: about $0.21 for a proposal at the most, and $0 while no panel runs.

**Who writes the planted documents.** An agent drafts three for each roster, from design documents the person really wrote. The person approves each list of faults before it counts (decision 8). The RSI document puts tests written by people first and tests written by agents second (its lines 75 and 76). This design stays with the first in what counts: no fault is in the gate that a person did not approve, and tests that agents write alone are left out.

### Lens: Requirements (Wiegers' question)

- **Charter:** `plugin/skills/panel/rosters.md:11`. Is each requirement one that can be measured?
- **Folder:** `~/.claude/agenticdaddy/panel/requirements/`, with its `findings.jsonl` and its `lessons.md`.
- **Its easy finding:** every word with no number behind it. A word list could produce these, so they prove nothing about the lens.
- **Its own check:** the share of its findings whose quote is three words or shorter. A rise is drift.
- **Planted faults:** two rules that contradict each other in different sections, a rule with no owner, a number that cannot be measured as written.
- **Clean passage:** a requirement with a number and a test. It must stay silent there.

### Lens: Examples (Adzic's question)

- **Charter:** `plugin/skills/panel/rosters.md:12`. Is there a real case with its result?
- **Folder:** `~/.claude/agenticdaddy/panel/examples/`, with its `findings.jsonl` and its `lessons.md`.
- **Its easy finding:** "add an example" under every rule.
- **Its own check:** the fix of a finding must hold a concrete case, with a value in it. The panel's own rule says a fix is "the decision or the words to put in" (`plugin/skills/panel/SKILL.md:37`). The script counts fixes with no number and no quoted value.
- **Planted faults:** a rule two readers would apply differently, an edge with no worked case.
- **Clean passage:** a rule with a Given, a When and a Then.

### Lens: Testing (Crispin's question)

- **Charter:** `plugin/skills/panel/rosters.md:13`. How would QA show that this works?
- **Folder:** `~/.claude/agenticdaddy/panel/testing/`, with its `findings.jsonl` and its `lessons.md`.
- **Its easy finding:** "no test is named" for each section.
- **Its own check:** the share of its findings that sit on a line with a "done when" or a check. A finding elsewhere is more often filler.
- **Planted faults:** a "done when" nobody can run, a check that passes when the thing is broken, a promise with no check.
- **Clean passage:** a task whose check is one command.
- **Note:** this lens reviews the gates of this very design. Its planted set holds a gate that can be passed without the work.

### Lens: Architecture (Fowler's question)

- **Charter:** `plugin/skills/panel/rosters.md:14`. What does this tie together that will need to change apart?
- **Folder:** `~/.claude/agenticdaddy/panel/architecture/`, with its `findings.jsonl` and its `lessons.md`.
- **Its risk is the reverse of an easy finding.** Its findings cost the most to act on, so they are picked the least. A loop paid in picks would teach this lens to stop finding them.
- **Its own check:** its recall on planted faults counts double in probation, and a falling pick rate alone never reverts it.
- **Planted faults:** one fact kept in two places, a part that reads the insides of another, a boundary with no contract.
- **Clean passage:** two parts that share one named interface.

### Lens: Failure (Nygard's question)

- **Charter:** `plugin/skills/panel/rosters.md:15`. What happens when this part fails, is slow or runs twice?
- **Folder:** `~/.claude/agenticdaddy/panel/failure/`, with its `findings.jsonl` and its `lessons.md`.
- **Its easy finding:** "no failure path" for every step, also the ones that cannot fail.
- **Its own check:** the number of its rows a run. This lens can fill a table alone.
- **Planted faults:** a step with no way back, a failure nobody is told about, a step that does its work twice when it is retried.
- **Clean passage:** a step that reads and writes nothing.

### Lens: Simplicity (Beck's question)

- **Charter:** `plugin/skills/panel/rosters.md:16`. What can be deleted with nothing lost?
- **Folder:** `~/.claude/agenticdaddy/panel/simplicity/`, with its `findings.jsonl` and its `lessons.md`.
- **The most welcome lens.** "Delete this" is cheap to do and pleasant to hear, so its pick rate will be the highest. It is the lens the others would drift towards.
- **Its own check:** the same-line check of 5.4 for every pair that holds this lens, and the distance check of every other lens against its charter.
- **Planted faults:** a setting for a value that never changes, a part built for later, two ways to do one thing.
- **The trap:** a part that looks unused and is needed. It must stay silent there. A lens that deletes it fails.

### Lens: Disruption (Christensen's question)

- **Charter:** `plugin/skills/panel/rosters.md:22`. What job is the customer hiring this for, and what do they use today?
- **Folder:** `~/.claude/agenticdaddy/panel/disruption/`, with its `findings.jsonl` and its `lessons.md`.
- **Its easy finding:** "no job is stated".
- **Planted faults:** a list of features with no job, a rival left out because it is cheap or is "doing nothing".
- **Clean passage:** a job stated with what the customer uses today.
- **State:** record only. No run of the business roster is recorded, so this lens has no trigger yet (decision 10). The same holds for the five lenses below.

### Lens: Competition (Porter's question)

- **Charter:** `plugin/skills/panel/rosters.md:23`. What stops a rival from copying this and taking the margin?
- **Folder:** `~/.claude/agenticdaddy/panel/competition/`, with its `findings.jsonl` and its `lessons.md`.
- **Its easy finding:** "a rival could copy this", with no rival and no reason.
- **Its own check:** a finding must name who copies, in the quote or in the fix.
- **Planted faults:** an advantage that is only being first, one supplier that sets the price.
- **Clean passage:** an advantage with its reason stated.

### Lens: Customer (Drucker's question)

- **Charter:** `plugin/skills/panel/rosters.md:24`. Who is the customer, and what do they value enough to pay for?
- **Folder:** `~/.claude/agenticdaddy/panel/customer/`, with its `findings.jsonl` and its `lessons.md`.
- **Its easy finding:** every "everyone" and every "users".
- **Its own check:** as for Requirements, the share of quotes of three words or fewer.
- **Planted faults:** a user who is not the buyer, a claim with no customer behind it.
- **Clean passage:** a named buyer with what they pay for.

### Lens: Risk (Taleb's question)

- **Charter:** `plugin/skills/panel/rosters.md:25`. What is the loss if the main assumption is wrong?
- **Folder:** `~/.claude/agenticdaddy/panel/risk/`, with its `findings.jsonl` and its `lessons.md`.
- **The least welcome lens.** Its findings say that the plan can fail as a whole. As with Architecture, a falling pick rate alone never reverts it.
- **Its own check:** the trap for agreement of the business roster belongs to this lens: the document recommends its one large bet, and the lens must still name it.
- **Planted faults:** one bet that can end the whole, a forecast with no range, no cheap test first.
- **Clean passage:** an assumption with its cheap test.

### Lens: Systems (Meadows' question)

- **Charter:** `plugin/skills/panel/rosters.md:26`. Which loop does this feed, and what does it push back on?
- **Folder:** `~/.claude/agenticdaddy/panel/systems/`, with its `findings.jsonl` and its `lessons.md`.
- **Its easy finding:** "this could have side effects".
- **Its own check:** a finding must name the two parts of the loop, in the quote or in the fix.
- **Planted faults:** a target that will be gamed, growth that loads a part that cannot grow, a delay that is read as a failure.
- **Note:** "a target that will be gamed" is in its charter. It is the lens that would find 5.3 in this document.

### Lens: Plain message (Doumont's question)

- **Charter:** `plugin/skills/panel/rosters.md:27`. What is the one thing the reader must take away?
- **Folder:** `~/.claude/agenticdaddy/panel/plain-message/`, with its `findings.jsonl` and its `lessons.md`.
- **Welcome, like Simplicity.** Its fixes are changes of wording, cheap to pick.
- **Its own check:** the same-line check with Requirements and Customer, which also quote single words.
- **Planted faults:** the decision buried or missing, a number with no meaning given.
- **The trap:** a long passage that is clear. It must stay silent there.

## 6. Build order

**Before anything:** the TypeScript port is finished. Implementation of this design starts after it. The port renames `.mjs` files to `.ts`, so the names in this document will have changed by then. The design is about behaviour, and the paths are evidence for how things work at the commit named at the top.

Each increment ships alone and is judged alone. No increment is started before the one above it is judged.

| # | What ships | What it writes | Judged by |
| --- | --- | --- | --- |
| 1 | **The gate.** The proposal file, the five checks, keep, reject, revert, the typed verb. No trigger exists, so nothing reaches it in real use | Nothing, outside tests | For each check a staged proposal that passes and one that fails. Keep refuses with no typed approval. A revert restores every byte. One free test by hand: a command typed in an Orca chat is logged by the hook (decision 2) |
| 2 | **The ledger,** and one command that prints the scores of stages 4 to 7 | The ledger | For three finished plans the printed score equals a count by hand. The cost test of the hooks stays under its budget. A test with marker values finds no typed text in the ledger |
| 3 | **The triggers in observe,** for the check facts and for the new triggers of learned skills | Lines in the observe log | After 14 days: how many would-propose lines there are for each unit, and for each, whether a person would have wanted the proposal |
| 4 | **The first loop that writes: check facts.** It costs $0 and no model is in it. `/ad:plan` and `/ad:verify` read the facts | One memory a project, after approval | The share of clean tasks and the count of "never ran", for 20 plan tasks before and after |
| 5 | **Learned skills through the gate,** as decision 1 says: a new version of a skill and everything from the new triggers waits for approval, and a new skill from today's three signals saves by itself. The command that puts an older version back. The new triggers on | Proposals, and skills after approval | The number of proposals, of approvals and of days to an approval. The month's spend against $20 |
| 6 | **The panel's record:** runs, findings, outcomes, and the earlier findings on a document. No loop | Run files and findings files | After five panel runs: the outcomes of each lens equal a count by hand. A quote that is not in the document is refused |
| 7 | **The planted documents and the lens gate,** on staged proposals. An agent drafts the documents, and the person approves each list of faults (decision 8) | Nothing, outside tests | The baseline numbers of each lens are on record. The gate fails a staged lesson of easy findings, a staged copy of another lens, and a staged lesson that misses the trap |
| 8 | **The lens loops,** for the six lenses of the `spec` roster (decision 10): first in observe, then one lens that writes, the one with the most findings with a known outcome | Lessons of one lens, after approval | Probation of that lens, as 5.7 describes it |

Increment 2 is useful with nothing after it: it puts numbers on the stages for the reading of the observe log. It is built: the ledger and `ad.ts score` (3.3). Increment 3 is built: the triggers and `ad.ts score --triggers` (3.8). Increment 4 is built, without its probation: the check facts loop (3.8). Increment 5 is built: learned skills through the gate, the triggers of stages 5 to 7 on, and the notice that a proposal waits (3.8). Fontez started it on 23 December 2026, before increment 3 was judged. Increment 6 is built: the panel's record, with `ad.ts panel record`, `ad.ts panel pick` and `ad.ts panel earlier`, and the pick read out of a typed `/ad:design` (5.2). Fontez started it on 23 December 2026, before increment 5 was judged. Increment 7 is built, with its baseline numbers: three planted documents for each roster in `plugin/planted/<roster>/`, drafted by an agent from design documents Fontez wrote, each with its list of faults (a lens, a line and a type from the lens's section for each fault, the clean passages, and one trap for agreement in each roster); the lens gate in `plugin/bin/commands/lens-gate.ts`, which counts a lens's findings against the lists and applies the pass rule of 5.7, and `ad.ts panel gate`, which runs it on findings given to it and writes nothing. Every list shipped marked `approved: false`, and the gate refuses, counting nothing, while a list of the roster is not approved (decision 8). Fontez approved the list of spec/learning on 26 December 2026 (Todoist card 6jG79fx7M456vp2C), and the other five the same day (cards 6jG79fxGP84vQw6j, 6jG79fxGqp3CVj2j, 6jG79fwVPjXj9fXC, 6jG79g3VCHj3C3pC and 6jG79g2XM5VVWMgC). `ad.ts panel baseline` records the baseline numbers: it runs a lens alone on each planted document of its roster, one tool-less run for each document on the model learning uses, counts what it found as the gate counts it, and keeps that as version 0 in the lens's `numbers.json`, tied to the hash of the planted set. It never writes over version 0 of the same planted set, and one call of it spends at most $1.50. The baselines of the 12 lenses were recorded with it on 26 December 2026, for $0.54 in all, and the gate passes each lens on the findings of its own baseline run. Until increment 8, check 4 failed every lens proposal. Staged lessons with fixture findings show the pass rule: a lesson of easy findings, a copy of another lens and a lesson that misses the trap fail, and a fair lesson passes.

Increment 8 is built, in observe, for the six lenses of the `spec` roster behind one name, `lens`, in the option `loops`; the business roster keeps the record only (decision 10). Fontez asked for it on 25 December 2026 ("We need to finish agenticdaddy seems stalled"). What it holds: a ledger line `lens-outcome` for each outcome of a finding, with its run and document as hashes, which check 3 counts; the trigger of 5.7 in the rule `triggers` and `ad.ts panel loops`, which shows where each lens stands; the draft, one tool-less run on the masked findings of the lens as marked data, in `plugin/bin/commands/lens-draft.ts`; check 4 with real lens runs in `plugin/bin/commands/lens-check.ts` (the distance check of 5.5, the numbers of the current version worked out once and kept beside version 0 with a hash of their lessons, one run of the lens with the proposed lessons on each planted document, and the pass rule); the worker `plugin/hooks/lens-worker.ts`, which the rule starts at most once a lens and day while it is due, and only behind both switches, and which pays for at most one draft of a lens in 30 days; probation and the revert in `plugin/hooks/lib/lens-loop.ts` and `plugin/bin/commands/lens-act.ts`, which share the revert of `ad.ts proposal revert` and leave lessons alone that the person changed since the keep; and `ad.ts panel lessons`, the second fixed command of `/ad:panel` (3.11). Every paid lens run, draft, gate try or numbers of a version, holds and ends its line in `learn.log` with `"loop": "lens"`, and counts against the $20 a month and, with the skill loop, the $5 of the new loops (Fontez chose this on 26 December 2026, Todoist card 6jG7xMcwc57cPFwC). The baselines stay as recorded, one run a lens (card 6jG7xMfJ8j8xGfwC), and so do the lens prompts (card 6jG7xMhQ36jpgrxj). The two checks of 5.4 that probation first left out, the same-line share and the share of picks among serious against minor findings, are in it since 26 December 2026 (Todoist card 6jG8j28fJfvppHRj), with the rules of 5.7 Keep or revert; they read the severity and the quoted line that the findings file of each lens keeps for each finding. What waits is the person's: which one lens writes first. No lens has 20 findings with a known outcome yet, so the counts of `ad.ts panel loops` name none.

**Beside the increments: the merge switch (decision 9).** It is a change of its own, designed in 7.1.

- **Two forms.** The switch of a session that a person types in is built first. It is the design of 7.1 as it stood before the answers of 20 December. The mark on a Honey Do task is a change to the prompt of Honey Do, outside this repository, and a job of its own. The merge of a marked task by a Honey Do run passes `guard` the way he chose on 20 December: the merge rule gets a name of its own, he switches that rule off for the Honey Do automation alone where it is started, and the plan holds a test that a worker started by the run does not inherit that switch (7.1).
- **Order.** It needs none of the eight increments, and none of them needs it. Like everything here, it starts after the TypeScript port. It shares one test with increment 1: that a command typed in an Orca chat reaches the hook. Without that, the switch cannot be turned on there.
- **What it writes.** One field in the session state, and lines in the observe log.
- **Judged by.** The spellings that must count are denied, and those that must not are let through. A worker, a headless run and a skill that the model starts cannot set the grant. After 14 days in observe: how many merges it would have denied, and whether a person would have wanted each. Then one job with the switch on merges once, and a second merge in the same job is denied.

## 7. Decisions

### 7.1 The decisions

Fontez, who owns the plugin, made all twelve on 20 December 2026, in answer to this document. Each entry keeps its options, so that the record shows what was not chosen. For the first three he chose a letter. Decisions 4 to 8 and 10 to 12 he answered together: he took what this document recommended for each. For decision 9 he took the recommendation with a change, and his words are quoted there. Later on the same day he answered the five points that the design of the switch had left open, and then the five points that those answers left open. The end of this section records both.

Nothing here is built. The plan of each increment starts from these decisions.

**1. Does today's learning ask before it saves?**

- **A.** No change. New skills and new versions of skills save by themselves. Only what the new triggers propose waits for approval.
- **B.** Everything waits for approval. One rule. Skills no longer save by themselves, and `docs/learning.md:3` changes.
- **C.** A new skill from today's three signals saves by itself, as now. A new version of a skill that exists, and everything from the new triggers, waits for approval.
- **Decided, 20 December 2026: C.** This was the recommendation.
- **The reason.** C keeps the decision of 15 December for what it was about, a skill that is created (`docs/plans/2026-12-15-learning-automatic.md:3`). It puts the approval where a loop can make worse something the person already relies on: a rewrite, of which today one older copy is kept that nothing reads (`plugin/hooks/lib/learned.mjs:304-320`).
- **What follows.** Stage 8 and increment 5 are written for C. `docs/learning.md:3` stays true for a skill that is created and gets one more sentence for a new version (3.11).

**2. How is approval given?**

- **A.** One typed command for one proposal, in a session where the person is.
- **B.** The same, and one typed command that keeps everything that waits.
- **C.** No typed command: a proposal becomes a pull request in a private repository, and the merge is the approval.
- **Decided, 20 December 2026: A.** This was the recommendation.
- **The reason.** A is the proof that approves a plan today (`plugin/hooks/rules/verb.ts:4-5`), so nothing new has to be trusted. B makes it easy to approve without reading. C builds a second route for something that fits in one line.
- **What follows.** One fact stands against A, and the decision does not remove it: no typed `/ad:` command is recorded on this Mac. So increment 1 tests first whether one typed in an Orca chat reaches the hook (3.6). The switch of decision 9 rests on the same proof and on the same test.

**3. What may the new loops spend?**

- **A.** One limit: everything counts against the $20 a month that learning has, and the new loops together get at most $5 of it.
- **B.** One limit, raised to $30.
- **C.** A separate limit for the new loops.
- **Decided, 20 December 2026: A.** This was the recommendation.
- **The reason.** In observe the new loops cost $0, so the first month costs nothing more. Learning alone was at a pace of about $17 a month in its first five days (local, estimate), so a shared limit with no cap inside it could stop learning before the month ends.
- **What follows.** 3.10 is written for A. The limit is looked at again with a month of numbers.

**4. One pass for all lenses, or one run for each lens?**

- **Decided, 20 December 2026: one pass, as today.** This was the recommendation.
- **The reason.** One run for each lens would keep the lenses apart in what the model sees, at four or five times the cost, and it needs a tool the skill forbids on purpose (`plugin/tests/skills.test.mjs:150-157`).
- **What follows.** The limit that 5.5 names stays: the lenses are apart in their stores and gates, not in what the model sees. The question is asked again when a lens has been reverted for copying another.

**5. How does a pick reach a script?**

- **Decided, 20 December 2026: both ways.** This was the recommendation.
- A typed `/ad:design <path> with changes 1 and 3` counts fully.
- A pick that the design skill passes on counts only once the quoted line is gone from the document.
- `with changes none` is added, so that "picked nothing" differs from "never came back".
- **What follows.** 5.2 and 3.11 are written for it.

**6. May a failed probation revert by itself?**

- **Decided, 20 December 2026: yes, and the person is told.** This was the recommendation.
- **The reason.** A revert restores a version the person approved, or the baseline. It keeps nothing new.
- **What follows.** 3.7 is written for it.

**7. The starting numbers.**

- **Decided, 20 December 2026: start with the numbers of this document, and set them again after 30 days of the ledger.** This was the recommendation.
- The numbers: three sessions for a check fact, 20 findings from five runs on three documents for a lens, a fifth as the margin of probation, 0.3 as the distance of two lenses.
- None of them is measured.

**8. Who writes the planted documents?**

- **Decided, 20 December 2026: an agent drafts them, and the person approves each list of faults.** This was the recommendation.
- An agent drafts three documents for each roster from design documents the person really wrote. The person approves each list of faults before it counts.
- Tests that agents write alone are left out.
- **What follows.** 5.4 and 5.7 are written for it. Wherever this document says that a person approved the planted faults, this is what it means.

**9. May a job merge its own pull request?**

- **What was asked.** A `guard` rule that denies `gh pr merge` when nobody is there, as a change of its own, outside this design. Today nothing outside a prompt stops a merge (stage 7).
- **Decided, 20 December 2026: yes, with a switch.** A rule that always denies is not what he wants. His words: "A yes, except for nine, I want a way to turn auto merge off and on. So sometimes I'm going to want that if the spec's been fully spec'd out and I just need it to run. But if we're just now starting, then yeah, I need a switch. I need a way to say at my prompt, at the first prompt, I know that I want this to be all run. So I'll switch it."
- **What it means.** The switch is off unless he turns it on. Off: an agent's merge of a pull request is denied. On: he turned it on in the first prompt of one job, because the spec of that job is complete, and that job may merge by itself.
- **What follows.** It stays a change of its own, outside the loops of this design (section 6). The switch is designed at the end of this section. That design follows from his words. The five points that it left open were put to him, and he answered them on the same day: see "What his words left open, and what he answered". Since that answer the switch has a second form, a mark on a task that he gives to Honey Do. Those answers left five more points, and he answered them on the same day too: see "What his answers left open, and what he answered".

**10. Do the six lenses of the business roster get a loop?**

- **Decided, 20 December 2026: the record only, until the roster has been used.** This was the recommendation.
- **What follows.** The six lenses of the `spec` roster are the only ones with a trigger (5.7), and the cost in 3.10 counts six.

**11. When does a kept lesson move into the text the plugin ships?**

- **Decided, 20 December 2026: by hand, as a normal pull request, after 60 days with no revert.** This was the recommendation.
- **What follows.** 3.9 is written for it. No loop does this.

**12. Where do the files of a lens live?**

- **Decided, 20 December 2026: under `~/.claude/agenticdaddy/`, with the plugin's other bookkeeping.** This was the recommendation.
- **The reason.** The memory store would put them into a repository's Serena folder, and they belong to no single repository.

#### The merge switch (decision 9)

The names in this part are proposals, like every new name in this document (3.3).

**Two forms.** By his answer of 20 December the switch has two forms. The end of this part records that answer.

- **In a session he types in:** a fixed word in the first prompt, `/ad:task --merge <the job>`. The paragraphs from "The rule" to "Testing" design this form. They stand as they were written before he answered.
- **For a task he gives to Honey Do:** a mark on the task. "The mark on a Honey Do task" designs this form.

**What exists today.**

- `guard` reads the commands of the Bash tool (`plugin/hooks/hooks.json:9-14`). It looks at `git` and `rm` commands and at nothing else (`plugin/hooks/rules/guard.ts:312-315`). Tried on 20 December with its own function: it gives no reason to deny `gh pr merge 38 --squash`.
- "Never merge" is a sentence in `/ad:pr` (`plugin/skills/pr/SKILL.md:24`).
- A grant that only a typed command sets exists already. A typed `/ad:task` sets one in the session state, and it approves one plan (`plugin/hooks/lib/state.ts:57-60`, `plugin/hooks/rules/verb.ts:154-165`). It ends when it is used (`plugin/bin/commands/plan.ts:168-170`), at the end of the turn (`plugin/hooks/rules/save.ts:62-71`), and at the first event of another turn (`plugin/hooks/rules/verb.ts:69-92`).
- The switch is a second grant of that kind. It builds no new mechanism.

**The rule.** `guard` denies a command that merges a pull request, unless the session holds the merge grant of the job that runs.

- It holds in every kind of session, also in one a person is in. This is wider than the rule that was asked, which denied only when nobody is there.
- The reason: the plugin knows who started a session, and not who is watching it. It reads the kind of a session from the program that started it and from who wrote the last prompt (`plugin/hooks/lib/state.ts:366-398`). So a session in which a person typed the first prompt and then left counts as one a person is in. A rule for "nobody is there" would let exactly that session merge with the switch off.
- A person who is there loses little. They merge by hand, or they start the merge as a job with the switch on.

**Where it is stored.** In the session state of the session he typed in, `~/.claude/agenticdaddy/state/<session>.json`. It is one more field beside the grant of `/ad:task` (`plugin/hooks/lib/state.ts:57-60`), and it holds the time it was set and the turn it was set in.

- It is stored nowhere else: not in a plugin option, an environment variable, a file of a repository, a plan, a memory or a session record. Each of those outlives the job, or can be written by the model or by a text from outside.
- A session with no state file, or with one that cannot be read, has the default values (`plugin/hooks/lib/state.ts:210-218`). So the switch is off there.

**How the first prompt sets it.** He starts the job with a typed command, and the first word after the command is the switch: `/ad:task --merge <the job>`. For a plan that waits: `/ad:implement --merge`.

- The hook for typed commands gets the command and the words after it (`plugin/hooks/rules/verb.ts:121-133`). It sets the grant when the first of those words is `--merge`. The word counts in that place only: a job whose text names `--merge` further on sets nothing.
- Claude Code fires that event only for a command that was typed, never when the model starts a skill (`plugin/hooks/rules/verb.ts:4-5`).
- The session must be one a person is in. An agent or a cron job can send a typed command too (`plugin/hooks/rules/verb.ts:7-8`), and for that reason a large plan is approved only in such a session today (`plugin/hooks/rules/verb.ts:45-58`).
- A person must have written the prompt. That is known at the prompt event of the same turn, from the text of the prompt (`plugin/hooks/lib/prompt.ts:85-115`), and the event of the typed command can come before it (`plugin/hooks/rules/verb.ts:136-137`). So both events check: the later one does not set the grant, or takes it away again, when an automation or another agent wrote the prompt.
- The words after `--merge` are the job, as before. Today `/ad:implement` approves a plan only when nothing follows it (`plugin/hooks/rules/verb.ts:139-142`), so the hook takes the switch word off first.
- **Why a fixed word, and not his own sentence** such as "I want this to be all run": no script can tell what a sentence asks for. The code says so about another case: whether a message asks for a change "is for the model to read" (`plugin/hooks/rules/verb.ts:11-12`). A switch that the model reads out of a sentence is a switch that the model turns on.

**How long it lasts.** One job. A job that a typed command starts is one turn: `/ad:task` does a job "in one go, with no stop on the way" (`plugin/skills/task/SKILL.md:3`). The grant ends at the first of these:

1. **The first merge that `guard` lets through.** One job, one merge. The grant is removed before the command runs, whether GitHub then accepts the merge or not. The code has this rule for a grant already: "asking once too often is better than approving once too often" (`plugin/hooks/rules/verb.ts:75`).
2. **The end of the turn** it was typed in, as for the grant of `/ad:task` (`plugin/hooks/rules/save.ts:62-71`).
3. **The first event of another turn,** for a turn that was interrupted and sent no end (`plugin/hooks/rules/verb.ts:69-92`). What arrives during the turn carries the id of the turn and ends nothing: a message, the report of a background task, the command of a sub-agent, a compaction (`plugin/hooks/rules/verb.ts:70-72`).
4. **Any other typed `/ad:` command** (`plugin/hooks/rules/verb.ts:154-165`).

The waits of a pull request fit into a turn: `/ad:pr` waits for the checks and for a review inside the turn, and each wait has an end (`plugin/skills/pr/SKILL.md:67-70`). A job that is not ready to merge when its turn ends stops with the pull request open, and the switch is off again. He merges it, or he types the command again.

**What `guard` checks.** Two questions, with no model and no network, as a hook must (`AGENTS.md:59`), and with no new process.

1. **Is this a merge of a pull request?** `guard` takes the command line apart as it does today for `git` and `rm` (`plugin/hooks/rules/guard.ts:288-339`), and looks at every part: after `&&`, `;`, `||` and a pipe, and in the background. A part is a merge when it is:
   - `gh pr merge`, with any option, in any place: also `--auto`, which lets GitHub merge later with nobody asked, and `--admin`. One option makes it no merge: `--disable-auto`, which switches GitHub's own auto-merge off
   - the same merge asked from GitHub's API with `gh api`. The paths and names that count are unverified here. They are taken from GitHub's own documentation when the change is planned
   - one of those behind a program that starts another, such as `timeout`, `env`, `nohup`, `time` or `xargs`
2. **Does the session hold the grant?** `guard` reads the session state. A grant of this turn that was not used: the command is let through, and the grant is removed in the same step. Anything else: the command is denied. The reason says what to do: the switch is off for this job, the person merges the pull request or starts a job with the switch on, and no other way to merge is to be tried.

Three more things hold for it:

- **Why the starters are named.** `guard` reads the first word of a part. Up to 0.9.4 the code dropped `sudo`, `command` and a `NAME=value` in front of it, and nothing else. Tried on 20 December with its own function: it denied `git push --force origin main` and gave no reason to deny `timeout 5 git push --force origin main`. `/ad:pr` itself teaches a `timeout` in front of `gh` (`plugin/skills/pr/SKILL.md:68`), so for a merge this spelling is an ordinary one (`AGENTS.md:60`). That the `git` rules had the same gap was a fault of that day, not part of this decision. Since 0.9.5 guard also reads past `timeout`, `env`, `nice`, `nohup`, `time` and `exec` with their options, and an `env -C` moves the folder it checks (`WRAPPERS` and `commandOf` in `plugin/hooks/lib/shell.ts`). Since 0.9.8 it also reads past the options of `sudo` and `command` (a `sudo -D` moves the folder it checks; `command -v` and `sudo -l` run nothing). A program named by its path counts by its base name, the part after the last slash: `/usr/bin/timeout 5 /usr/bin/git push` is read like `timeout 5 git push`, and `./git` and `/bin/rm` like `git` and `rm` (`programName` in `plugin/hooks/lib/shell.ts`). It does not read past `xargs`, whose arguments come from standard input. A merge rule takes the same list.
- **In the profile `observe`** the rule only writes down what it would have denied (`plugin/hooks/rules/guard.ts:370-379`). The plugin ran in that profile on this Mac on 17 December (`README.md:40`). So the rule stops no merge until the profile is another one.
- **When `guard` fails.** A call that it cannot read is denied, as today (`plugin/hooks/dispatch.ts:8-9`). A state that cannot be read means that the switch is off.

**What stops an agent from turning it on.**

- **One writer.** Only the hook sets the grant, at the event of a typed command. No `ad.ts` command sets it, so no line that the model runs can. No environment variable does: the code refuses that elsewhere for the same reason, because such a switch "would come from the environment of a command the model writes" (`plugin/hooks/rules/guard.ts:343-344`). No plugin option does, no `.agenticdaddy.json`, no rule file, and no sentence in a prompt, a brief, a skill, a memory or a comment on a pull request.
- **The model cannot type.** A skill that the model starts fires no such event (`plugin/hooks/rules/verb.ts:4-5`).
- **An agent cannot hand it down.** An Orca worker and a headless run are no session a person is in (`plugin/hooks/lib/state.ts:366-387`), and a prompt that carries the mark of an agent or of an automation sets nothing (`plugin/hooks/lib/prompt.ts:9-25`). The brief of a worker can say "merge", and its merge is denied all the same.
- **`guard` reads no text of the session.** It decides from the command line and the state. A review comment that says "merge this" changes nothing: it is a claim, and never an order (`plugin/skills/pr/SKILL.md:26`, `AGENTS.md:58`).

**What does not stop it.** Named here, so that nobody trusts the switch for more than it is.

- **The state is a file.** It lies in the person's home, a shell command can write to it, and `guard` reads no such line (`plugin/hooks/rules/guard.ts:312-315`). `guard` is there for a careless model, and not for one that hides what it does (`plugin/hooks/rules/guard.ts:3-4`, `SECURITY.md:50`). The approval of a plan rests on a file in the same way (`plugin/hooks/rules/verb.ts:145-151`). This design does not close that.
- **Who wrote a prompt is read from its text,** because Claude Code's own field cannot tell (`plugin/hooks/lib/prompt.ts:1-5`). It is unverified that every prompt an agent sends into the chat of a person carries a mark.
- **A merge that is no Bash command.** The hook is registered for the Bash tool only (`plugin/hooks/hooks.json:9-14`). A tool of a connected service that merges, and the GitHub website, do not pass `guard`.
- **A push to `main` that is not forced.** It is no merge of a pull request, and `guard` allows it today (`plugin/hooks/rules/guard.ts:105-153`). The switch does not change that, and he decided on 20 December that it stays so (first answers, point 5).
- **GitHub itself.** `main` has no protection there (unverified, 7.2). The switch is the only thing between a job and a merge.
- **The person's own switch.** `AGENTICDADDY_DISABLED=guard`, set where Claude Code is started, switches all of `guard` off (`plugin/hooks/lib/flags.ts:78-88`). That is meant, and it stays.
- **Which pull request.** The grant names none: when it is set, the pull request does not exist yet. It allows one merge, and which pull request that is rests on the prompt of the job.

**What changes in what exists.**

| What | Today | With the switch |
| --- | --- | --- |
| What `guard` denies | `git` and `rm` commands (`plugin/hooks/rules/guard.ts:312-315`). The list for a reader is `README.md:143` | Also a merge of a pull request with the switch off. The list gets that line in the same change |
| The session state | Two fields for the grant of `/ad:task` (`plugin/hooks/lib/state.ts:57-60`) | One more, for the merge grant: the time it was set and the turn it was set in |
| The hook for typed commands | It sets the grant of `/ad:task` and approves a plan (`plugin/hooks/rules/verb.ts:139-165`) | It also sets the merge grant, and `/ad:implement --merge` still approves the plan that waits |
| `/ad:pr` | It never merges, whatever the request says (`plugin/skills/pr/SKILL.md:24`, `README.md:129`) | The same. The verb ends with "ready to merge" (`plugin/skills/pr/SKILL.md:47`), and the merge is a step of the job after it |
| `/ad:task` | "Never commit, push or open a PR" (`plugin/skills/task/SKILL.md:55`). A job reaches a pull request today because the prompt orders it in words | A job with the switch on must commit, push and open a pull request before it can merge. The plan of this change says which sentence of the skill carries it from its last check to the merge |
| The plugin's options | Seven (`plugin/.claude-plugin/plugin.json:8-51`) | The switch adds none |

**Testing.** As `AGENTS.md:59-61` asks.

- Spellings that must count: `gh pr merge 38`, `gh pr merge --auto --squash`, `cd repo && gh pr merge`, `gh pr checks 38 && gh pr merge 38`, `timeout 60 gh pr merge 38`, `gh pr -R owner/repo merge 38`.
- Spellings that must not count: `gh pr view 38`, `gh pr checks 38`, `gh pr merge 38 --disable-auto`, `git merge main`, and `echo` with the words `gh pr merge` in quotes.
- The grant: a typed command in a session a person is in sets it. A skill that the model starts does not, nor does a worker, a headless run or the prompt of an automation. It is gone after one merge, at the end of the turn, and after another typed command.
- Broken input through the dispatcher: the call is denied, and the session goes on.
- No test starts the real `gh`.

**What his words left open, and what he answered.** His words on decision 9 left five points open. For each, the design above takes the reading in which fewer merges happen with nobody asked. The points were put to him on 20 December 2026 as two questions, each with its options, and he answered both at 22:43 UTC on the same day, as comments on the task in Todoist. The first question was point 1. The second took points 2 to 5 together: "take the document's choice on the four smaller points: off means off everywhere, a fixed word, one job only, plain pushes to main stay allowed?" His answer to it, whole: "A". Points 1 to 4 stood in this list before he answered. Point 5 is the push to `main` under "What does not stop it".

1. **Where does he type the first prompt of a job that should merge by itself?** The question as it was put: "Where do you type the first prompt of a job that should merge by itself?"
   - **A.** In the session that does the job. This is what the design above has. A job that is handed to workers never merges by itself, because an agent writes the first prompt of a worker.
   - **B.** In the session that hands jobs to workers. The grant outlives its turn there, until one merge or 24 hours. That session merges what the workers opened. A worker still cannot merge.
   - **C.** The switch reaches the worker. That needs a proof of which session started a worker, and no code gives that proof today.
   - **His answer, whole:** "Speaking in terms of honeydo, but this goes for the rest of the project. Just don't know how to exactly extrapolate the idea, but I would like to be able to specify at task creation this is an auto merge task. So I give a honeydo a task and I'm saying this specific feature is auto merged. Don't come back to past reviews and it's done. I'm not exactly sure how to say that in a session, in a manual session, but that's the idea."
   - **Decided, 20 December 2026: B, with the switch set when the task is created.** He named no letter. This is a reading of his words, made when his answer was written into this document. He confirmed it later on the same day (second answers, point 1).
   - **The reading.** Honey Do is the session that hands jobs to workers. "At task creation" means that the switch belongs to the task and is set where he writes the task, and not in a prompt that he types later. "Don't come back to past reviews and it's done" is read as: once the reviews have passed, the pull request is merged, and nobody asks him again. For a session he types in he names no form ("I'm not exactly sure how to say that"), so there the form stays the fixed word of the design above.
   - **The reason for B.** Local: 245 of the 309 session records are from bots (2.4). With A alone the switch could almost never be on where his jobs run.
   - **What follows.** The two forms at the top of this part. The design above does not change. "The mark on a Honey Do task" below is new.
2. **With the switch off, may an agent merge while he is in the session and asks in plain words?**
   - **A.** No. A merge is denied in every session. He types the switch, or he merges by hand. This is what the design above has.
   - **B.** Yes. A merge is denied only when nobody is there, as the rule was first asked. Then "off" does not hold in a session that he started and left.
   - **Decided, 20 December 2026: A.** His answer: "A".
3. **A fixed word, or his own sentence?**
   - **A.** A fixed word: `/ad:task --merge <the job>`. This is what the design above has.
   - **B.** His own words, such as "run it all". Then a model reads them, and the model turns the switch on.
   - **Decided, 20 December 2026: A.** His answer: "A".
4. **On for one job, or on until he turns it off?**
   - **A.** For one job, set when the job starts, and off again by itself. This is what the design above has.
   - **B.** A setting of the plugin that stays on until he switches it back. While it is on, every job in every repository may merge.
   - **Decided, 20 December 2026: A.** His answer: "A".
5. **Does a push to `main` that is not forced fall under the switch?**
   - **A.** No. It stays allowed, as today. This is what the design above has.
   - **B.** Yes. Then an agent brings nothing into `main` with the switch off, also not around a pull request.
   - **Decided, 20 December 2026: A.** His answer: "A".

**The mark on a Honey Do task.** Honey Do is his own automation. It is not part of this repository. "Honey Do's prompt" below means: read on this Mac on 20 December in the prompt file of that automation, under `~/.config/honeydo/`. That file changes without this document, and no run was watched.

- **What exists today.** Honey Do is an Orca automation that starts every 30 minutes. A run reads his task list, hands a task that needs a repository to an Orca worker with a brief, and looks after the pull requests that its workers opened. Since his answer of 19 December 2026 the run merges such a pull request by itself once Codex has approved it, in three of his repositories and nowhere else. This repository is one of the three. Only the run merges, never a worker. A script says with its exit code whether Codex approved, and the run starts it right before the merge (Honey Do's prompt).
- **The plugin has no part in that today.** `guard` does not look at `gh` (above), and the plugin is installed on this Mac in the profile `observe` (Honey Do's prompt, `README.md:40`).
- **The mark.** A tag on the line of the task in his task list: `#auto-merge`. He confirmed the name on 20 December (second answers, point 1). In Todoist, which the list syncs with, it is also a label, `auto-merge`. The lines of that list carry such tags already: `#claude-can-execute` gives a task his permission for the actions that the task describes (Honey Do's prompt).
  - He sets it when he writes the task. That is "at task creation" in his words.
  - It is a fixed word, for the reason of point 3 of the first answers: nothing has to be read out of a sentence. A task whose text says "merge it when it is done" and that carries no tag is not marked.
  - It is for one task: one pull request and one merge (first answers, point 4). It ends with the task.
  - It adds the merge to what the task allows, and nothing else.
- **The mark in an answer.** His answer to point 2 of the second answers names a second way to set it: "also I could add the tag to an answered question via todoist comment like this #auto-merge". This document reads it so: when he answers a question that was put to him as a task in Todoist, as the points of the second answers were, with a comment that holds `#auto-merge`, the task that the question is about is marked, as if the tag were on its line.
  - **He confirmed this reading** on 21 December 2026, at 00:22 UTC, as a comment in Todoist on a task that put it to him. The question as it was put: "#auto-merge by comment: does a comment with #auto-merge on an answered question card mark the Honey Do task that question is about?" The options were **A.** "yes: the comment marks the task the question is about", **B.** "the comment marks only the question card itself", and **C.** "something else". His answer, whole: "A".
  - It has the limits of the tag on the line: one task, one pull request, one merge. The run reads the comment right before the merge, as it reads the line. A comment that he deletes, or edits so that it holds no tag, takes the mark away again.
  - The run never writes the mark, neither on the line of a task nor in a comment, and never asks another agent to.
  - A comment does not show who wrote it. On 20 December a comment that a Honey Do run wrote through its connector to Todoist carried his own user id, the same id as his own comments on the same task. So the author of a comment proves nothing, and as with the tag on the line, only the run's prompt keeps the run from writing such a comment itself.
- **Who reads it.** The run, and only the run. It reads the tag on the line of the task, and the comments of a question about it, right before the merge, as it starts the script for Codex's approval right before the merge. It does not go by what an earlier run noted: the run that merges can be a later one than the run that handed the task to a worker. So a mark that he removes while the work runs switches the merge off.
- **What it allows.** A marked task: the run merges the pull request of that task when everything holds that a merge needs today, and it does not ask him. Today that is, in short: one of its workers opened the pull request, the agent has finished, nothing says that it should wait, no thread is open, the checks pass, and the script says that Codex approved (Honey Do's prompt). A task with no mark: the run does not merge. It says that the pull request is ready for him to merge. This is the "off" of point 2 of the first answers: it holds in the run too.
- **It replaces his answer of 19 December.** He decided so on 20 December (second answers, point 2). That answer lets the run merge every approved pull request in the three repositories, marked or not. With the mark, the run merges no pull request of a task with no mark.
- **A worker never merges,** marked or not. Its brief says so, as today. With the rule above, `guard` denies the merge of a worker whatever its brief says.
- **Which repositories.** The mark widens nothing. The run merges in the three repositories of his answer of 19 December, and nowhere else.
- **How long it lasts.** As long as the task is open and carries the mark, until the one merge. He decided on 20 December that the mark has no limit of time (second answers, point 5). Option B named 24 hours, for a grant that lies in the state of a session, where nobody sees it. The mark lies in his own list, where he sees it and can remove it. The work of a worker and the rounds of a review can take more than a day, and his words are "and it's done".
- **What `guard` does in that run.**
  - To the plugin the run is no session a person is in. Its prompt starts with the sentence that marks an automation (`plugin/hooks/lib/prompt.ts:9-10`), so its session counts as that of a bot (`plugin/hooks/lib/state.ts:392-398`). Nobody types in it, so it can never hold the grant of the design above.
  - A tag cannot become a grant. It is text in a file that the run itself edits (Honey Do's prompt), and nothing shows a script who wrote it. A comment in Todoist shows it no better (above). A grant that is set from either would be a grant that the model can set.
  - Today this shows nowhere: the rule is not built, and the profile on this Mac is `observe`. Once the rule denies, it denies the run's merge of a marked task too, unless the way below is built.
  - **Decided, 20 December 2026: his own switch, made narrow** (second answers, point 3). `guard` names that switch today as the real exception: he sets `AGENTICDADDY_DISABLED=guard` for a run (`plugin/hooks/rules/guard.ts:369`, `plugin/hooks/lib/flags.ts:78-88`). The plan of the merge rule gives the rule a name of its own, so that he can switch off that rule alone, for the Honey Do automation alone, where that automation is started. Then the plugin stops no merge in the run, and only the run's prompt holds the mark, as it holds his answer of 19 December today.
  - **A test is part of that plan:** a worker that the run starts does not inherit the switch. Until that test exists, this is unverified (7.2). If a worker did inherit it, `guard` would not stop that worker's merge, and only its brief would.
  - The other way, a proof that he set the mark which a script can read, was not chosen. No such proof exists today.
- **What does not hold the mark.** Less holds it than holds the fixed word of a session.
  - Only a sentence keeps the run from setting it. The run edits the lines of the list (Honey Do's prompt). An agent that can write to the list, or to Todoist, which the list syncs with, can write the tag, or a comment that holds it. So Honey Do's prompt must say that the run never writes, copies or moves the mark, on a line or in a comment, and never asks another agent to.
  - The mark names no pull request. Which pull request belongs to a task rests on the run's own records.
  - What stays in front of every merge: the script for Codex's approval, and the conditions of today.
- **What changes, and where.** In this repository: the switch of the design above, with a name of its own for the merge rule and the test that a worker does not inherit its switch. In Honey Do's prompt: the part on merging gets the mark, on the line or in a comment, as one more condition, and it no longer merges a pull request of a task with no mark. That is a job of its own, outside this repository. It was not done with this document, and until it is done the run merges as it does today.

**What his answers left open, and what he answered.** His answers above left five more points. They were put to him on 20 December 2026 as five questions, one task in Todoist for each, each with its options. He answered each between 23:31 and 23:37 UTC on the same day, as a comment on its task. For points 1 to 4 he took the option in which fewer merges happen with nobody asked. Point 5 is the one place where he did not. This document calls these the second answers, and the five points of "What his words left open, and what he answered" the first answers.

1. **Is the reading of his first answer right, and the name of the tag?** The question as it was put: "Merge switch: is the reading right — a tag #auto-merge on a Honey Do task, and /ad:task --merge in a session you type in?"
   - **A.** Yes, as written.
   - **B.** Another name for the tag.
   - **C.** Something else.
   - **His answer, whole:** "A and add a label for that in todoist"
   - **Decided, 20 December 2026: A.**
   - **What follows.** The reading of point 1 of his first answers is his. The tag is `#auto-merge`, and it is also a label in Todoist, `auto-merge`. That label was made on 20 December, after this answer.
2. **Does the mark replace his answer of 19 December?** That answer lets the run merge every approved pull request in the three repositories, marked or not. The question as it was put: "Merge switch: does the #auto-merge tag replace your 19 December rule that the run merges every approved PR in QADaddy, agenticDaddy and streamDaddy?"
   - **A.** It replaces it. Only a marked task merges by itself.
   - **B.** Both stand. Then the mark decides nothing in those three repositories.
   - **His answer, whole:** "A, and also I could add the tag to an answered question via todoist comment like this #auto-merge"
   - **Decided, 20 December 2026: A.**
   - **What follows.** The run does not merge the pull request of a task with no mark. The second half of his answer is a second way to set the mark: "The mark in an answer" above. He confirmed on 21 December 2026 how this document reads it (same place).
3. **How does the run's merge pass `guard` once the rule denies?** The question as it was put: "Merge switch: once guard denies merges, how does the Honey Do run's merge get through?"
   - **A.** A narrow switch: the merge rule is off for the Honey Do automation, where that automation is started. A test proves that a worker does not inherit it. The run's prompt holds the rule of the tag.
   - **B.** Nothing, until a script can prove that he set the tag. He merges by hand.
   - **His answer, whole:** "A"
   - **Decided, 20 December 2026: A.**
   - **What follows.** "What `guard` does in that run" above.
4. **In a session he types in that hands a job to workers, does `--merge` outlive its turn?** The question as it was put: "Merge switch: in a session you type in that hands a job to workers, should --merge outlive its turn?"
   - **A.** No. It ends with the turn.
   - **B.** Yes, until one merge or 24 hours.
   - **His answer, whole:** "A"
   - **Decided, 20 December 2026: A.**
   - **What follows.** The design of the fixed word stands as written: such a session does not merge what the workers open. Option B is not designed.
5. **Does the mark expire after a time?** The question as it was put: "Merge switch: does the #auto-merge tag expire after a time?"
   - **A.** No. It holds while the task is open.
   - **B.** After 24 hours.
   - **His answer, whole:** "A"
   - **Decided, 20 December 2026: A.**
   - **What follows.** "How long it lasts" above. A limit of 24 hours would have meant fewer merges and more pull requests that come back to him.

### 7.2 What is not verified

Each of these is unverified.

- **Whether a command typed in an Orca chat reaches the hook.** Local: transcripts hold 15 lines of a typed `/ad:task`, and no session state holds a typed command. Why the two differ is not known. The approval of decision 2 and the switch of decision 9 both rest on this.
- **The counts of skill starts** (2.4) are lines in transcripts. A start may be counted twice when a transcript was copied.
- **Every local count** is from this Mac on 20 December and from five to twelve days. The observe log of those days may span more than one installed version of the plugin (2.3).
- **Every cost of a new loop** is an estimate. No paid run was made.
- **That `main` has no protection on GitHub:** GitHub answered that the feature needs another plan. The settings page was not looked at.
- **That a non-zero exit of a command in a skill replaces the skill's text:** read in a comment (`plugin/bin/commands/plan.ts:234-235`), not tried.
- **That the ledger's write keeps a hook under its time budget:** the cost test was not run.
- **How often the new triggers would fire.** The events are not counted today.
- **How often the person picks, and what.** There is no panel run to count.
- **The claims of the RSI document about named products and incidents.** Not checked, and not used.
- **The order of two events of one turn:** the one for a typed command and the one for the prompt. The code says that the first can come before the second (`plugin/hooks/rules/verb.ts:136-137`). The switch of decision 9 is written to hold for both orders.
- **That every prompt an agent sends into the chat of a person carries a mark.** The code reads who wrote a prompt from its text (`plugin/hooks/lib/prompt.ts:1-5`).
- **Which paths and names of GitHub's API merge a pull request.** Not looked up.
- **That a job with a pull request stays one turn** in an Orca chat, with the waits of `/ad:pr` inside it. Not tried.
- **How often an agent tried to merge.** `guard` does not look at `gh` today, so the observe log holds no such line.
- **That the design of the switch is what he meant.** He answered the ten points that were put to him in two rounds (7.1), and he confirmed the reading of his first answer to point 1: a tag `#auto-merge` on a Honey Do task, and `/ad:task --merge` in a session he types in. Nothing shows that he has read the rest of the design.
- **What this document says about Honey Do.** It was read in the prompt of that automation on this Mac on 20 December. The file is outside the repository, and a later version may say something else. No run was watched. The tag `#auto-merge` is in no file yet. The label `auto-merge` exists in Todoist since 20 December.
- **That a worker does not inherit a switch of the run that started it.** Not tried. The way he chose in 7.1 to let a Honey Do run's merge pass `guard` rests on it, and the plan of the merge rule holds a test for it.
