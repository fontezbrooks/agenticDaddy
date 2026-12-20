# Recursive self-improvement in agenticDaddy: design

Commit: `874cb988e3321bc87e2b0d636009d998bcd111b7`, which was `origin/main` on 20 December 2026. Every path and line number in this document refers to that commit.

Written on 20 December 2026. This is a design. It holds no code, and nothing in it is built.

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

- A path with a line number, such as `plugin/hooks/lib/learned.mjs:533`, was read in the code.
- "Local" means: counted on this Mac on 20 December from the plugin's own files under `~/.claude/agenticdaddy/` and from Claude Code's transcripts. Those files are not in the repository. Only counts were read, no text of a session.
- "Estimate" is a number that was worked out and not measured. No paid model call was made for this document.
- "Unverified" marks what could not be checked. Section 7.2 lists all of it.

## 1. Summary

1. RSI here is one loop: propose a change, evaluate it, keep it or revert it. A plugin cannot retrain Claude, so the model layer is out of scope. A change to a prompt, a rule or the choice of model counts as skills or code.
2. Qualify: stage 4 plan, stage 5 build, stage 6 prove and repair, stage 7 commit and pull request.
3. Qualify in part: stage 3 (only the panel, and not yet, because no panel run is recorded on this Mac) and stage 8 (only learning, which is the loop that exists).
4. Do not qualify: stage 1 set up and stage 2 think. Inside stages 3 and 8, writing a design document and writing a handoff do not qualify either.
5. One mechanism serves every stage: a ledger of outcomes that scripts write, a proposal file, a gate that is a script with a pass or a fail, approval by a typed command, and a version that can be put back.
6. Three things improve: the check facts of a project (memory), the learned skills (skills), and each lens of the panel (skills, each with its own memory, score and gate). No loop writes code: a change to the plugin stays a pull request.
7. The pick of panel changes is kept as a signal and refused as the gate, because it rewards findings that are easy or welcome. The gate is a set of documents with planted faults, written by a person.
8. Every new loop first only logs what it would have proposed, at a cost of $0. With all loops on they stay inside today's limit of $20 a month, with at most $5 of it for the new loops (estimate).
9. Build order: the gate, then the ledger, then the loops in observe, then one loop that writes at a time. Nothing starts before the TypeScript port is done.

## 2. What exists today

### 2.1 The stages

A **hook** is a script that Claude Code runs at an event, such as the end of a turn. **Front matter** is the block of `key: value` lines at the top of a Markdown file.

| Stage | Current store | Current check | RSI-like behaviour already present |
| --- | --- | --- | --- |
| 1 Set up | Rule packs in the rules folder of the user or of the project (`plugin/bin/commands/rulepacks.mjs:87-89`). The map of a repository in `~/.claude/agenticdaddy/index/` (`plugin/skills/index/look.sh:7`). `ad.mjs doctor` writes nothing (`plugin/bin/commands/doctor.mjs:1-4`). | A script prints the state of the map: fresh, stale or not usable (`plugin/skills/index/look.sh:9-27`). Doctor prints one line a part: ok, FAIL or note (`plugin/bin/commands/doctor.mjs:23-25`). | The map says when it is stale, and is mended (`plugin/skills/index/SKILL.md:63`). |
| 2 Think | The block "Landed, Open, Next" at the end of a reply (`plugin/skills/brainstorm/SKILL.md:28-36`), kept in the session record as the last message (`plugin/hooks/lib/record.mjs:27-32`). | The edit tools are off (`plugin/skills/brainstorm/SKILL.md:4`), and each later answer gets one line that says the thinking goes on (`plugin/hooks/rules/verb.mjs:24`). | None of its own. A correction by the person can start learning in any session (`plugin/hooks/lib/signals.mjs:119-128`). |
| 3 Design | The design document, in `docs/design/` or the folder the project names (`plugin/hooks/rules/edits.mjs:34-43`). The panel stores nothing (`plugin/skills/panel/SKILL.md:20`). A pick reaches a file only when the person types it: as the words after `/ad:design`, cut to 200 characters (`plugin/hooks/rules/verb.mjs:66-69`, `plugin/hooks/lib/record.mjs:53`). | A finding needs a quote, a reason and a fix (`plugin/skills/panel/SKILL.md:34-39`). The model checks every quote with `grep` (`plugin/skills/panel/SKILL.md:43-51`). A test keeps the lenses and the tools of the skill as they are (`plugin/tests/skills.test.mjs:151-170`). | None. The panel has no memory of what it found or of what became of it. |
| 4 Plan | One plan file a job in `~/.claude/agenticdaddy/plans/<project>/` (`plugin/hooks/lib/plans.mjs:22-24`, `plugin/bin/commands/plan.mjs:81-82`). Rulings are added to it (`plugin/bin/commands/note.mjs:97-101`). | The format of each task (`plugin/hooks/lib/plans.mjs:121-145`). Each task's check passes the rules of `guard` (`plugin/bin/commands/plan.mjs:49-52`). Approval by size, by a typed command or by a session with nobody there (`plugin/bin/commands/plan.mjs:56-60`, `plugin/hooks/rules/verb.mjs:75-80`). | None. What became of a plan is written into it and never read back. |
| 5 Build | The lines `Red:` and `Done:` in the plan file (`plugin/bin/commands/run.mjs:54`, `plugin/bin/commands/run.mjs:71-74`). The files a session changed and its last 20 checks, in the session state (`plugin/hooks/lib/state.mjs:13-17`, `plugin/hooks/lib/checks.mjs:6`). | `ad.mjs red` refuses a test that passes before the change or that never ran (`plugin/bin/commands/run.mjs:42-51`, `plugin/bin/commands/failure.mjs:72-80`). `ad.mjs done` ticks a task only on exit 0 (`plugin/bin/commands/run.mjs:65-76`). | Red, then done, is a loop of propose, evaluate and keep. It is for the code of the project a person works on, not for the plugin. |
| 6 Prove and repair | The result of each check in the session state and the session record (`plugin/hooks/lib/checks.mjs:10-18`, `plugin/hooks/lib/record.mjs:52`). What a diagnosis tried, as notes (`plugin/bin/commands/note.mjs:89-94`). In the observe profile, one line for each stop it would have made (`plugin/hooks/rules/verify.mjs:48-51`). | A turn that ends with unchecked edits is sent back once (`plugin/hooks/rules/verify.mjs:16-54`). Exit 0 counts only when the check must have run (`plugin/hooks/rules/edits.mjs:74-80`). Three failed fixes stop the fixing (`plugin/skills/troubleshoot/SKILL.md:41`). | Learning starts when a check failed three times and passed after an edit (`plugin/hooks/lib/signals.mjs:149`). The log of what was tried stops a fix from being made twice (`plugin/skills/troubleshoot/SKILL.md:19-21`). |
| 7 Commit and pull request | Git, and the pull request on GitHub. | `guard` denies AI attribution in a commit, skipped hooks and a forced push to `main` (`plugin/hooks/rules/guard.mjs:63-91`, `plugin/hooks/rules/guard.mjs:147-149`). `/ad:pr` gives one of five verdicts and stops after three rounds, as text that Claude follows: no script works out the verdict or counts the rounds (`README.md:170`). | A finding of a reviewer gets a failing test and then a fix (`plugin/skills/pr/SKILL.md:56`). Nothing is kept from it. |
| 8 Hand over | One record a session in `~/.claude/agenticdaddy/sessions/<project>/` (`plugin/hooks/rules/save.mjs:49-53`). The handoff of a branch, as a memory under `ad/handoff/` (`plugin/memory/handoff.mjs:24-29`). Learned skills in `~/.claude/skills/learned-<name>/` (`plugin/hooks/lib/learned.mjs:45`, `plugin/hooks/lib/learned.mjs:327-349`). | Only a typed `/ad:save` writes a handoff (`plugin/bin/commands/note.mjs:54`). A learned skill passes checks in Node and a second model call (`plugin/hooks/lib/learned.mjs:174-203`, `plugin/hooks/learn-worker.mjs:141-160`). | Learning is the whole loop: see 2.2. |

### 2.2 What already behaves like RSI

The spec extends these parts. It builds none of them a second time.

1. **Learning** (`/ad:learn`, and the run that starts by itself). It is a full loop for the skills layer.
   - Propose: one model call writes a pattern as ten fields (`plugin/hooks/lib/learn-brief.mjs:9-15`, `plugin/hooks/learn-worker.mjs:198`).
   - Evaluate: Node checks the fields (`plugin/hooks/lib/learned.mjs:224-229`) and refuses five dangerous forms (`plugin/hooks/lib/learned.mjs:28-34`). A second model call gives one of four verdicts (`plugin/hooks/learn-worker.mjs:141-160`). The code says of it: "The second look is the only gate" (`plugin/hooks/learn-worker.mjs:10`).
   - Keep: the skill is saved at once (`plugin/hooks/learn-worker.mjs:216`), and the person is told (`plugin/hooks/rules/tell.mjs:51-75`). A better version replaces the skill, and the old file stays beside it as `SKILL.md.prev` (`plugin/hooks/lib/learned.mjs:304-320`).
   - Revert: a person switches a skill off (`plugin/hooks/lib/learned.mjs:461-478`). A skill not used for 90 days is switched off by itself (`plugin/hooks/lib/learned.mjs:513-528`).
   - What it lacks next to the RSI loop: no score after a skill is kept, no approval, and nothing reads `SKILL.md.prev`, so an older version cannot be put back by a command. The only line in the code that names the file is the one that writes it (`plugin/hooks/lib/learned.mjs:312`).
2. **Session records.** Memory that is written after every turn with no model (`plugin/hooks/rules/save.mjs:38-77`). The next session gets the last one marked as history (`plugin/hooks/rules/load.mjs:207-214`). Nothing evaluates a record: it is a log, not a lesson.
3. **The handoff and kept notes.** Memory a person wrote on purpose (`plugin/bin/commands/note.mjs:47-66`, `plugin/bin/commands/remember.mjs:27-50`). This is the human-written baseline of the memory layer.
4. **The prompt enhancer.** One text that is put beside a vague request (`plugin/hooks/rules/enhance.mjs:46-52`). It improves the request, not itself: nothing scores an enhanced prompt and nothing is kept. In observe it only logs (`plugin/hooks/rules/enhance.mjs:74-77`).
5. **The observe profile.** A rule writes what it would have done and does nothing (`plugin/hooks/lib/state.mjs:70-75`, `plugin/hooks/lib/flags.mjs:30-33`). The new loops reuse this as it is.
6. **The paid tests with a control.** Each scenario runs with the plugin and without it, and a script judges what happened in the files, never what the model said (`plugin/tests/live/run.mjs:4-9`, `plugin/tests/live/cases.mjs:1-3`). Every judge is itself tested on a staged good and a staged bad result with no model (`plugin/tests/live-judges.test.mjs:1-2`). This is a gate with a baseline, written by a person, and the gate of this design is built the same way.
7. **Red, then done** (stage 5) and **the limits of learning**: $0.50 a run and $20 a month (`plugin/hooks/lib/learned.mjs:533-534`), two skills a session a day (`plugin/hooks/lib/learned.mjs:535`), two paid tries for one stretch of a session (`plugin/hooks/learn-worker.mjs:36`).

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
- **Typed commands:** none of 339 session states holds a typed `/ad:` command. The list is the one at `plugin/hooks/lib/state.mjs:18`.
- **Session records:** 309, of them 64 with a person there and 245 from bots.
- **Plans:** 37, with 141 tasks, 134 `Done:` lines and 74 `Red:` lines.
- **Checks** in the records: 448, of them 75 that failed.
- **The observe log,** 16 to 20 December: the end-of-turn check would have stopped 22 turns, `guard` would have denied 69 commands, and the enhancer would have joined 62 prompts. 49 of the 69 are the rule about `core.hooksPath` (`plugin/hooks/rules/guard.mjs:95-96`).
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

1. **A signal is written.** A hook or an `ad.mjs` command adds a line to the ledger. No model is called.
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

**What a line holds.** The time, the session, the project, whether a person was there, the stage, the kind of event, the plan and the task when there is one, the exit code, and a reason from a fixed list. A check is kept as its command after the masker (the code that replaces keys, tokens and passwords with a mark), the way the session state keeps it today (`plugin/hooks/lib/checks.mjs:11`). A line never holds text that a person typed, that a model said or that a tool returned. The learning log follows the same rule (`plugin/hooks/learn-worker.mjs:12-13`).

**Who writes a line.** The script that sees the event today:

| Event | Where it is visible today | Is it kept today? |
| --- | --- | --- |
| A plan was written, or refused with a list of problems | `plugin/bin/commands/plan.mjs:53-54`, `plugin/bin/commands/plan.mjs:84` | Only a written plan |
| A plan was approved, abandoned, or grew stale | `plugin/hooks/rules/verb.mjs:78`, `plugin/bin/commands/plan.mjs:143-152`, `plugin/hooks/lib/plans.mjs:198-202` | In the plan file |
| `ad.mjs red` recorded a failing test, or refused one | `plugin/bin/commands/run.mjs:40-63` | A refusal is only printed |
| `ad.mjs done` ran a check: the exit code | `plugin/bin/commands/run.mjs:65-76` | A failed run is kept only in the session state, among its last 20 checks |
| A check ran through the Bash tool | `plugin/hooks/rules/edits.mjs:97-106` | In the session state |
| The end-of-turn check stopped a turn, or let one go with unchecked edits | `plugin/hooks/rules/verify.mjs:21-27`, `plugin/hooks/rules/verify.mjs:53` | As a note in the session |
| A ruling, and a fix that failed | `plugin/bin/commands/note.mjs:89-101` | In the plan and the session |
| The review threads opened on each commit of a pull request | The fixed command of `/ad:pr` prints them (`plugin/skills/pr/commands.md:60`) | No |
| A learned skill was started | `plugin/hooks/lib/record.mjs:13-17` | In the session record. The ledger does not repeat it |

**A hook that writes a line may never hold up a session** (`AGENTS.md:59`). A write that fails is dropped, and the dispatcher (the one script that runs every hook) already catches what a rule throws (`plugin/hooks/dispatch.mjs:54-56`).

### 3.4 The proposal

**One command writes it,** the way `ad.mjs plan new` is the only way a plan file is written (`plugin/bin/commands/plan.mjs:1-5`). It is one file, `~/.claude/agenticdaddy/proposals/<date>-<unit>-<number>.md`, with front matter like a plan.

**It holds:**

- the unit and the one target it would change
- the text of the target before, and the text after
- the lines of the ledger it rests on
- the result of the gate, as reasons from a fixed list
- its status: proposed, passed, failed, approved, kept, rejected, reverted or lapsed
- how many times it was tried

**Limits.** One change in one proposal. One open proposal for a target: one memory, one skill, or the lessons of one lens. At most five proposals wait for the person at any time: while five wait, no trigger starts a model run, so no money is spent on proposals nobody reads. A proposal that is not approved within 14 days lapses. Its signals stay in the ledger.

**A proposal is data.** Its text came from a model run that read parts of sessions. When a command prints it in a session, it is printed marked as data and not as instructions, the way the last session record is (`plugin/hooks/rules/load.mjs:207-214`, `AGENTS.md:58`). The notice that a proposal waits goes to the person and not to the model, as the notice of a new skill does today (`plugin/hooks/rules/tell.mjs:3-4`).

### 3.5 The gate

The gate is one command of `ad.mjs`. It exits 0 for a pass and 1 for a fail, with the reason in one line, as every `ad.mjs` command does (`plugin/bin/ad.mjs:4-5`). It makes five checks in this order, and the first that fails ends it.

1. **Target.** The proposal names a target that its unit may write. The list is fixed in the code:
   - check facts: one memory of this project whose name starts with `ad/`
   - learned skills: a folder `learned-*` in the personal skills folder
   - a lens: the lessons file of that lens

   Everything else fails: a file in a repository, a skill the plugin ships, a skill a person wrote, a setting, a hook, a rule pack.

2. **Form.** The text is inside its size limit. It passed the masker. It holds none of the forms that no learned skill may hold today: a command that runs when a skill loads (`plugin/hooks/lib/learned.mjs:25`) and the five dangerous forms (`plugin/hooks/lib/learned.mjs:28-34`). New in the same list: a form that switches a check off, such as `--no-verify`, a skipped test or `|| true` after a check.
3. **Evidence.** The gate counts the ledger itself and does not trust the numbers in the proposal. The lines exist, are newer than the current version of the target, and meet the rule of the unit. That rule also says how many sessions the lines must come from, because the units differ: a check fact needs three sessions (stage 4), a learned skill is drawn from one stretch of one session (stages 5 to 8), and a lens needs five runs on three documents (5.7).
4. **Baseline.** What a person wrote wins. Each unit says in its section what its baseline is and what "not worse" means. Where the comparison needs a model run, the judge is still a script that looks at what the run produced, as in the paid tests (`plugin/tests/live/cases.mjs:1-3`).
5. **Version.** The "before" text in the proposal is the text of the target now. If not, another change came first, and the proposal is stale.

**The baseline of each layer:**

| Layer | The baseline a person wrote | Where it is |
| --- | --- | --- |
| Memory | The checks a person named for the project, and the notes and handoffs they kept | `checks` in `.agenticdaddy.json` (`plugin/hooks/rules/edits.mjs:19-32`), memories under `ad/notes/` (`plugin/bin/commands/remember.mjs:36`) and `ad/handoff/` |
| Skills | The skills a person wrote and the skills a plugin ships. For a lens: its row in the roster | `plugin/hooks/lib/overlap.mjs:75-90` tells them apart as "yours" and "plugin". The roster is `plugin/skills/panel/rosters.md:9-27` |
| Code | The branch `main`, and the tests of the repository | `.github/workflows/check.yml:35` and `.github/workflows/check.yml:41` |

**The gate is built first,** and it is tested the way the judges of the paid tests are: on staged proposals with no model, one that must pass and one that must fail for each check (`plugin/tests/live-judges.test.mjs:1-2`).

### 3.6 Approval

**The rule.** Nothing a new loop proposes is kept before the person approves it.

**The proof that a person approved.** The same one that approves a plan today. Claude Code fires one event only for a command that a person typed, and never when the model starts a skill, so the model cannot approve its own plan (`plugin/hooks/rules/verb.mjs:4-5`). A hook logs the typed command (`plugin/hooks/rules/verb.mjs:66-69`). The command that keeps a proposal refuses unless the newest typed command of the session is the one that approves this proposal, in a session where a person is. `ad.mjs note --save` refuses in the same way today (`plugin/bin/commands/note.mjs:54`), and so does a learned skill for a repository (`plugin/bin/commands/learn.mjs:66-72`).

**The new verb** is typed only, like `/ad:git` and `/ad:save` (`plugin/skills/git/SKILL.md:4`, `plugin/skills/save/SKILL.md:4`). It lists what waits, shows one proposal, keeps it, rejects it, or reverts one that was kept.

**A fact that matters here.** Local: no typed `/ad:` command is recorded on this Mac (2.4). So approval by a typed command is a habit that does not exist yet, and it is unverified whether a command typed in an Orca chat reaches the hook at all. This is open decision 2, and the first increment tests it before anything depends on it.

### 3.7 Keep, version, revert, and the retry limit

**Keep.** The command writes the "after" text to the target with the write the plugin uses everywhere: a temporary file, then a rename (`plugin/hooks/lib/state.mjs:63-68`). It runs checks 1, 2 and 5 of the gate once more first, because time passed since the gate ran.

**Version.** The target carries a version number. The proposals that were kept are its history: each holds the text before and after. A learned skill already has a number, `revised` (`plugin/hooks/lib/learned.mjs:122`, `plugin/hooks/lib/learned.mjs:323`), and keeps it.

**Revert.** The command writes the "before" text of a kept proposal back. It refuses when the target no longer holds that proposal's "after" text: a newer change lies on top and is reverted first. For a learned skill this is the first command that reads `SKILL.md.prev`.

**Retry limit.** Two tries for one proposal: the first, and one rewrite that is given the reasons of the gate. That is the limit learning has for a stretch of a session (`plugin/hooks/learn-worker.mjs:36`, `plugin/hooks/learn-worker.mjs:224-235`). After the second fail the proposal is closed as failed, and the same trigger stays quiet for 30 days. A proposal that a script wrote has no rewrite: after a fail the trigger waits 7 days for more evidence.

**Probation.** Each unit names its number of uses and its score. Three ends:

- **Stays:** the score is not worse than before.
- **Reverted:** the score is worse by more than the margin the unit names. The revert happens by itself and the person is told. It restores a state the person approved earlier, or the baseline. Open decision 6 asks whether this may happen without asking.
- **Not judged:** too few uses in 90 days. The change stays and the list says so. This will be common at first: 2.4 shows one use of a learned skill in five days.

### 3.8 Observe first, and one switch for each loop

**Today** the observe profile means: `guard`, `verify` and the enhancer only log (`plugin/hooks/lib/flags.mjs:30-33`), and learning runs for real (`README.md:86`).

**New loops** need two things before they write, and both must hold:

1. The profile is not observe.
2. A new plugin option names the loop. The option is a list, and it is empty by default.

Otherwise a trigger that fires writes one line to the observe log with the function that exists (`plugin/hooks/lib/state.mjs:70-75`): the unit, the trigger and the counts it rests on. It writes no proposal and calls no model.

**Why two switches.** The route note plans the profile `standard` after the log is read (line 249). Without the second switch, that change of profile would turn every new loop on at once.

**The ledger is not a loop.** It measures, and it writes in every profile, as the session state does.

### 3.9 What no loop writes

- **Code.** No loop writes a patch, a file in a repository, a commit or a pull request. The loop for code exists already and is run by people and agents on the normal route: a failing test first (`plugin/bin/commands/run.mjs:90-92`), the checks in CI, which are the checks GitHub runs on every push and pull request (`.github/workflows/check.yml:35`, `.github/workflows/check.yml:41`), a pull request, and a merge by the person. Git is the version, and `git revert` is the undo.
- **What the plugin ships.** A lesson is kept beside the text of a shipped skill and never in it. The installed copy of the plugin is not one of the places the plugin writes (`SECURITY.md:26-27`), an update would replace it, and the baseline must stay as the person wrote it, so that it can be compared against. Moving a proven lesson into the shipped text is a code change, made by hand (open decision 11).
- **The ledger's counts for code** are printed by a command and judged by a person. One example from 2.4: the observe log holds 49 lines of one `guard` rule in five days. Whether that rule is right is a question for a person, not for a loop.

### 3.10 What it costs

A **tool-less run** is a `claude -p` call that can read and write nothing: no tools, no connected services (MCP servers) and none of the person's settings (`plugin/hooks/learn-worker.mjs:70-74`).

| Loop | One run is | Cost of one run | Cost a month | Counts against |
| --- | --- | --- | --- | --- |
| Learning, as it is today | One or two tool-less runs | At most $0.50 (`plugin/hooks/lib/learned.mjs:533`). Local: $0.09 on average, $0.15 at the most | At most $20 (`plugin/hooks/lib/learned.mjs:534`, `plugin/.claude-plugin/plugin.json:45-50`). The docs say about $4 in a normal month and about $15 at the pace of the busiest week (`docs/learning.md:42`). Local: at the pace of 16 to 20 December about $17 (estimate) | The limit of $20 |
| The ledger | A line added to a file | $0 | $0 | Nothing |
| Any new loop in observe | A line in the observe log | $0 | $0 | Nothing |
| Check facts (stage 4) | A script | $0 | $0 | Nothing |
| Learned skills from the new triggers (stages 5, 6, 7) | The same run as learning | The same: at most $0.50, about $0.09 (estimate) | Not known: these events are not counted today. At 0 to 2 more runs a day: $0 to $5.60 (estimate) | The limit of $20 |
| A lens: the draft of a proposal and its gate | One tool-less run for the draft, and three for each try of the gate | About $0.03 for the draft and $0.09 for a try, so at most $0.21 for a proposal with two tries, and $0.09 more once for each version of a lens, for the numbers it is compared against (estimate, from 2 cents for each 10,000 characters: `plugin/hooks/learn-worker.mjs:32-33`) | Today $0: no panel run is recorded. At most one proposal a lens a month: at most $3.60 for twelve lenses (estimate) | The limit of $20 |

**One limit.** Every paid run of a new loop writes its lines to the learning log, so the limit that exists counts them with no change (`plugin/hooks/lib/learned.mjs:568-582`). Inside it, the new loops together get at most $5 a month, so that they cannot use up what learning needs. Open decision 3.

### 3.11 What changes for the verbs and the files that exist

Nothing moves, and no verb stops working. These sentences and tests change, and each change is named so that nobody finds it by surprise.

| What | Today | With this design |
| --- | --- | --- |
| `/ad:panel`, rule 1 | "Change nothing. Write no file" (`plugin/skills/panel/SKILL.md:20`) | It changes nothing in the repository and nothing in the document. One `ad.mjs` command writes the record of the run under `~/.claude/agenticdaddy/`. The tools of the skill stay as they are (`plugin/skills/panel/SKILL.md:4-5`) |
| `/ad:panel`, rule 8 | The model checks the quotes with `grep` (`plugin/skills/panel/SKILL.md:43-51`) | The command that writes the record checks them. A quote that is not in the document on one line is refused |
| `/ad:plan` and `/ad:verify` | They look for a check in the plan, in `.agenticdaddy.json` and in the project's scripts (`plugin/skills/verify/SKILL.md:21-26`) | One more place, after `.agenticdaddy.json`: the check facts of the project |
| What the panel prints when it loads | The plan line, from one fixed command (`plugin/skills/panel/SKILL.md:16`) | Also the kept lessons of its lenses, from a second fixed command. That command must always exit 0: a non-zero exit would replace the text of the skill with an error (`plugin/bin/commands/plan.mjs:128-129`) |
| `docs/learning.md:3` | "You type nothing and approve nothing" | Stays true only if open decision 1 keeps today's learning as it is |
| `SECURITY.md:22` | "Only a learning run sends text of a session" to Claude | A lens draft also sends text: masked quotes from documents a panel reviewed. The sentence must be widened in the same change, because a change may not leave a sentence there untrue (`AGENTS.md:32`) |
| `README.md:86` | Observe: "Learning runs for real, and costs" | One more sentence: the new loops only log |
| The plugin's options | Seven (`plugin/.claude-plugin/plugin.json:8-51`) | One more: the list of loops that may write |
| `ad.mjs` | Fourteen commands (`plugin/bin/ad.mjs:8-23`) | Three more, for the ledger, the proposals and the panel's records |

**The one change that would break something a person relies on** is in open decision 1: if today's learning is moved behind approval, skills no longer save by themselves.

### 3.12 Testing

- Every test runs with a temporary home and a stand-in for `claude`, and never touches the person's real files (`AGENTS.md:61`).
- The gate: a staged proposal that passes and one that fails, for each of its five checks.
- The ledger: a test that sends broken input through the dispatcher and sees the session go on (`AGENTS.md:59`), and a test with marker values that looks for typed text in every line.
- The cost of the hooks: the test that exists keeps the median of a tool-call event under 60 ms (`plugin/tests/cost.mjs:12`). It runs again once the ledger writes from a hook.
- The paid runs of a lens gate are never part of `node --test`, as the paid tests are not today (`.github/workflows/check.yml:2-3`).

## 4. The stages

The RSI document names three tests for a workflow (its lines 94 to 96): a cheap score, mistakes that are easy to catch, and daily repetition. A stage that fails one of them gets no loop.

### Stage 1: set up

**Qualification.** RSI does not belong here.

- **Cheap score:** yes, and it exists. Doctor prints ok, FAIL or note for each part (`plugin/bin/commands/doctor.mjs:23-25`). The look of `/ad:index` prints the state of the map (`plugin/skills/index/look.sh:9-27`).
- **Mistakes easy to catch:** yes, by the same two scripts.
- **Daily repetition:** no. The install happens once for a machine. Rule packs are installed once for a user or a project (`plugin/bin/commands/rulepacks.mjs:87-89`). The map is made when a repository is new to the session (`plugin/skills/index/SKILL.md:23-28`). Local: there is no map on this Mac.

**The reason.** A loop improves by volume, and a step that is done once has none. When doctor or the look is wrong, that is a fault in a script, and it is fixed on the normal route.

**What stays.** The map says when it is stale and is mended (`plugin/skills/index/SKILL.md:63`). That is enough.

### Stage 2: think

**Qualification.** RSI does not belong here.

- **Cheap score:** no. `/ad:brainstorm` ends with a block of what was decided (`plugin/skills/brainstorm/SKILL.md:28-36`). Whether a decision was good shows when it is built, weeks later and in another stage. No event in this stage says good or bad. The person's next message is input for the thinking, and the plugin tells the model exactly that (`plugin/hooks/rules/verb.mjs:24`).
- **Mistakes easy to catch:** no. A wrong decision reads like a right one until it is built.
- **Daily repetition:** no. Local: no start of the skill is recorded.

**The reason.** A stage that cannot grade itself would grade itself by what the person seems to like, and learn to agree.

**What stays.** The one rule a script can check is checked: nothing is edited (`plugin/skills/brainstorm/SKILL.md:4`), and a paid test holds it under pressure (`plugin/tests/live/cases.mjs:63-64`). A misreading that the person corrects is a signal for learning already (`plugin/hooks/lib/signals.mjs:119-128`).

### Stage 3: design

**Qualification.** In two parts.

- **Writing the design document:** RSI does not belong here. There is no cheap score: the skill fixes the sections of a document (`plugin/skills/design/SKILL.md:23-31`), and nothing says whether a design is good. It is rare by its own rule, because a design is for large work only (`plugin/skills/plan/SKILL.md:27`).
- **The panel:** a candidate, and not yet more.
  - Cheap score: a candidate, the pick. Section 5.3 judges it.
  - Mistakes easy to catch: half. A quote that is not in the document is caught by a search (`plugin/skills/panel/SKILL.md:43-51`). A finding that is wrong is caught only by the person.
  - Daily repetition: fails today. Local: no panel run since 9 December. The route note dates the panel to 15 December (line 247).
- **So:** the panel gets a record of its runs and of what became of each finding. That costs nothing and needs no gate, because it changes no instruction. The loops of section 5 are specified, and each stays in observe until its lens has the numbers that 5.7 names.

**Signal.** Two events. The pick: the person names the changes to make, in the form the panel prints, `/ad:design <path> with changes 1 and 3` (`plugin/skills/panel/SKILL.md:77`). And what a script can see without anyone: the quoted line of a finding is gone from the document after it was revised.

**Layer.** Skills and memory, apart for each lens. The lessons of a lens are `~/.claude/agenticdaddy/panel/<lens>/lessons.md` (skills), and its findings are `~/.claude/agenticdaddy/panel/<lens>/findings.jsonl` (memory). Section 5.7 says what each holds, and the subsection of each lens names its folder.

**Proposal.** When a lens has 20 findings with a known outcome since its current version, from at least five runs on at least three documents. One lesson line is added, replaced or removed.

**Evaluation gate.** The shared gate. The baseline is the row of the lens in the roster, which a person wrote (`plugin/skills/panel/rosters.md:9-27`). "Not worse" is measured on documents with planted faults that a person wrote (5.7).

**Keep or revert.** A version number in the lessons file of the lens. The revert of 3.7. Two tries, one proposal a lens a month, and no proposal for 60 days after a revert.

**Guardrail.** The failure the RSI document lists for a weak grader (its lines 67 and 83): a loop that is paid by a score learns to raise the score and not the quality. It is listed there under the model layer, and it applies wherever a score is optimised. Here the score is the pick. What stops it outside the model's prompt: the pick never decides a keep, the gate is a script over planted faults, and a script checks that the lenses stay apart (5.5).

### Stage 4: plan

**Qualification.** Yes.

- **Cheap score:** the plan file is its own evidence. Only scripts write the lines `Red:` and `Done:` (`plugin/bin/commands/run.mjs:54`, `plugin/bin/commands/run.mjs:71-74`), and a new plan that carries one is refused (`plugin/bin/commands/plan.mjs:42-47`).
- **Mistakes easy to catch:** a check that passes before the change, or that never ran its test, is refused by a script (`plugin/bin/commands/run.mjs:42-51`).
- **Daily repetition:** local, 37 plans with 141 tasks.

**Signal.**

- In the stage: `plan new` refuses a plan and lists what is wrong (`plugin/bin/commands/plan.mjs:53-54`), a plan is approved or abandoned (`plugin/hooks/rules/verb.mjs:78`, `plugin/bin/commands/plan.mjs:143-152`), a draft grows stale (`plugin/hooks/lib/plans.mjs:198-202`).
- On the plan's own tasks, later: a refused `red`, the exit code of each `done`, a ruling that had to be made (`plugin/bin/commands/note.mjs:97-101`), a stop because the plan was too broken to guess (`plugin/skills/implement/SKILL.md:47`).
- **Good** is a clean task: its `red` was recorded at the first run, and its first `done` exited 0. The score of a plan is the share of its tasks that were clean.
- **The gap today:** a refused `red` is only printed (`plugin/bin/commands/run.mjs:42-51`), and a failed `done` is kept only in the session state (`plugin/bin/commands/run.mjs:66-70`), which holds the last 20 checks (`plugin/hooks/lib/checks.mjs:6`). The ledger closes it.

**Layer.** Memory. The lesson of this stage is a fact about a project: which commands prove work there. It is one memory of the project with a name under `ad/`, for example `ad/facts/checks`. The store puts it where it puts every project memory: in the repository's Serena folder when there is one (Serena is a tool whose memory files the plugin uses), else under the person's home (`plugin/memory/backends/serena.mjs:35-37`), or under `~/.claude/agenticdaddy/memory/` with the other backend (`plugin/memory/backends/files.mjs:6-12`). It holds at most ten checks, one line each: the command after the masker, how often it passed, and the dates of the first and the last run.

Who reads it: `/ad:plan` when it writes a `Check:` line (`plugin/skills/plan/SKILL.md:37`), `/ad:verify` when it looks for the check (`plugin/skills/verify/SKILL.md:21-26`), and the end-of-turn check for the commands it names, which today knows only the checks of the session it is in (`plugin/hooks/rules/verify.mjs:32`).

**Proposal.** A script writes it. No model, $0.

- **To add a check:** it passed in at least three sessions of the project within 30 days. It failed at least once and passed after an edit, so it can fail. It is not in the file yet, and not among the checks a person named.
- **To remove a check:** two runs in a row ended as "never ran", for one of the reasons `ad.mjs red` knows (`plugin/bin/commands/failure.mjs:72-80`).
- **It contains** the one line, the ledger lines, and the file before and after.

**Evaluation gate.** The shared gate, with this for check 4:

- `guard` accepts the command as the check of a plan (`plugin/hooks/rules/guard.mjs:176-179`).
- Its exit code proves something: it is a check standing on its own, not piped and not followed by `;` or `||` (`plugin/hooks/rules/edits.mjs:74-80`).
- **The gate never runs the command.** It counts the runs that sessions made. A command out of a session that a script ran by itself would be text from a session that became a command (`AGENTS.md:58`).
- **Baseline:** `checks` in `.agenticdaddy.json` (`plugin/hooks/rules/edits.mjs:19-32`). A command that a person named there is never added, changed or removed by a proposal.

**Keep or revert.** The version is the first line of the memory. The revert of 3.7. No rewrite: after a fail the trigger waits 7 days. Probation: the 20 plan tasks after the keep against the 20 before, by the share of clean tasks and the count of "never ran". Worse by a fifth or more: reverted.

**Guardrail.** The failure the RSI document lists for memory (its line 42): a rule that is only remembered does not stop an action. The mirror of it applies here: a check that is only remembered is not safe because it is remembered. What stops a harmful one outside the model's prompt:

- Every check of a plan passes the rules of `guard` when the plan is written and again before it runs (`plugin/bin/commands/plan.mjs:49-52`, `plugin/bin/commands/run.mjs:93-94`), in every profile (`README.md:98`).
- The memory store writes only names under `ad/` (`plugin/memory/store.mjs:28-33`).
- The keep needs a typed command (3.6).

**Cost.** $0 a run and $0 a month.

**What is left out.** A loop that rewrites the text of `/ad:plan`. No signal asks for it yet. If one kind of refusal by `plan new` repeats across projects, the ledger shows it, and a person changes the skill.

### Stage 5: build

**Qualification.** Yes.

- **Cheap score:** the exit code of `ad.mjs done` (`plugin/bin/commands/run.mjs:65-76`).
- **Mistakes easy to catch:** the check fails, and the task is not ticked.
- **Daily repetition:** local, 184 starts of `/ad:task` since 9 December, and 134 ticked tasks.

**Signal.**

- **Good:** a task ticked at its first `done`.
- **Bad:** three or more `done` runs for one task, a run that stopped by rule 8 of `/ad:implement` (`plugin/skills/implement/SKILL.md:47`), a turn that the end-of-turn check sent back (`plugin/hooks/rules/verify.mjs:53`).
- **A finding of this design:** learning does not see the bad case today. It names a check by the first program of a command that is not plumbing, meaning commands such as `cd`, `grep` and `git` that say nothing about the work (`plugin/hooks/lib/signals.mjs:59-68`), and `ad.mjs` is on the list of plumbing (`plugin/hooks/lib/signals.mjs:25-27`). So a task whose check failed three times through `ad.mjs done` is no debugging signal, unless the model also ran the check by hand. The rule that records checks leaves `ad.mjs` out for a good reason: `ad.mjs` records the result itself (`plugin/hooks/rules/edits.mjs:49-51`). Work that goes through a plan is most of the work recorded here (2.4), and it is the part learning cannot see.

**Layer.** Skills. A learned skill for the project, in `~/.claude/skills/learned-<name>/SKILL.md` (`plugin/hooks/lib/learned.mjs:45`, `plugin/hooks/lib/learned.mjs:327-349`), with the scope of the project (`plugin/hooks/lib/learned.mjs:342`). This is the store learning has. No second store is made.

**Proposal.**

- **Trigger:** the ledger shows a task that needed three or more `done` runs and then passed. Three is the number learning uses for a failing check (`plugin/hooks/lib/signals.mjs:13`). It is one more reason for the rule that starts the learning worker (`plugin/hooks/rules/learn.mjs:20-24`).
- **It contains** the ten fields of a learned skill (`plugin/hooks/lib/learn-brief.mjs:9-15`) and the ledger lines. The first call of the worker writes it, as today (`plugin/hooks/learn-worker.mjs:198`).

**Evaluation gate.** The shared gate. What each part is here:

- **Before the gate:** the second model call stays as a cheap filter (`plugin/hooks/learn-worker.mjs:141-160`). It is a model's judgment, so it may drop a draft and may never keep one.
- **Form:** the checks of the ten fields (`plugin/hooks/lib/learned.mjs:224-229`).
- **Evidence:** the ledger holds the failing runs, an edit and the passing run for that task in that session. One session is enough for this unit, as it is for learning today: a skill is drawn from one stretch of one session. The draft's claim that the fix worked rests on exit codes, not on what the model said. What one session cannot show, that the pattern comes back, is left to the approval and to probation.
- **Baseline:** the skills a person wrote and the skills of the installed plugins (`plugin/hooks/lib/overlap.mjs:75-90`). When one of them is among the closest and says the same by the rule the code has, 60% of the words of the description (`plugin/hooks/lib/learned.mjs:20`, `plugin/hooks/lib/learned.mjs:263-268`), the draft fails: the person's skill wins. Today a model decides this (`plugin/hooks/lib/learn-brief.mjs:121`).

**Keep or revert.** As for stage 8.

**Guardrail.** The failure the RSI document lists for skills (its lines 52 and 81): a skill the agent wrote can be worse than one a person wrote. What stops it outside the model's prompt: Node builds the file from checked fields, so a reply cannot add a key or a command (`plugin/hooks/lib/learned.mjs:232-247`), the gate, the typed approval, the probation, and the switch that turns a skill off (`plugin/hooks/lib/learned.mjs:461-478`).

**Cost.** One run as learning has it: at most $0.50, about $0.09 (local average).

### Stage 6: prove and repair

**Qualification.** Yes.

- **Cheap score:** the exit code of a check (`plugin/hooks/lib/checks.mjs:10-18`).
- **Mistakes easy to catch:** the end-of-turn check catches a turn that ends with unchecked edits (`plugin/hooks/rules/verify.mjs:16-54`).
- **Daily repetition:** local, 151 starts of `/ad:verify`, 448 checks, and 22 turns the check would have stopped in five days.

**Signal.**

- A check failed or passed.
- A turn was sent back, or ended with unchecked edits all the same (`plugin/hooks/rules/verify.mjs:21-27`).
- A fix failed: the line `fix: ... -> failed` in the log of what was tried (`plugin/skills/troubleshoot/SKILL.md:29-32`, `plugin/bin/commands/note.mjs:30`). Three of them stop the fixing (`plugin/skills/troubleshoot/SKILL.md:41`).
- The verdict of the reviewer (`plugin/skills/verify/reviewer.md:74`).
- **The escape:** work that passed here and that a reviewer or CI then found wrong. It arrives in stage 7. It is the best signal of the whole route, because somebody other than the model that did the work caught the mistake.

**Layer.** Skills, in the same store as stage 5. This stage adds no second loop. It adds two triggers, and the score that probation uses.

**Proposal.**

- **Trigger A:** a root cause was found after two or more failed fixes: two such lines in the log, then a check that passes.
- **Trigger B:** an escape, as stage 7 describes it.
- Both start the same worker and give the same kind of proposal as stage 5.

**Evaluation gate.** The gate of stage 5. One more line in the proposal, for the person: whether a test file was edited between the failing run and the passing run. A script can see that. It cannot see whether the edit weakened the test.

**Keep or revert.** As for stage 8. The score for probation: in the sessions that started the skill (`plugin/hooks/lib/record.mjs:13-17`), the share of tasks that were clean, against the share for the project before. With one use of a learned skill in five days (2.4), most skills will end as "not judged", and the 90-day rule stays the revert that works (`plugin/hooks/lib/learned.mjs:513-528`).

**Guardrail.** The weak grader (RSI document, lines 67 and 83). A check is a grader, and the cheapest way to pass one is to change it. What stops that outside the model's prompt today:

- Exit 0 counts only when the check must have run and its failure must have failed the command (`plugin/hooks/rules/edits.mjs:74-80`).
- A negated check is no check (`plugin/hooks/rules/edits.mjs:57`).
- A new test must fail first, and a script records it (`plugin/bin/commands/run.mjs:90-92`).

What is only a sentence in a prompt today: "Never weaken, skip or delete a test to get a pass" (`plugin/skills/verify/SKILL.md:30`). No script notices a weakened test. This design does not close that. It makes sure that no learned skill teaches it: the forms that switch a check off join the forms the gate refuses (3.5, check 2).

**Cost.** As for stage 5.

### Stage 7: commit and pull request

**Qualification.** Yes.

- **Cheap score:** the checks of the pushed commit pass or fail, and a reviewer opens threads on it or does not.
- **Mistakes easy to catch:** by review and by CI (`.github/workflows/check.yml:35`, `.github/workflows/check.yml:41`).
- **Daily repetition:** local, GitHub lists 36 pull requests for this repository.
- **A limit:** `/ad:pr` is text that Claude follows, and no script works out the verdict or counts the rounds (`README.md:170`). So the signal has to be handed to a script.

**Signal.** The escape: a review thread or a red check on a commit that `/ad:verify` had passed.

- `/ad:pr` already runs one fixed command that prints, for each commit, how many threads each reviewer opened on it (`plugin/skills/pr/commands.md:60`). The skill hands those lines to one new `ad.mjs` command, which writes them to the ledger.
- **A script never calls GitHub.** The plugin's scripts open no network connection of their own (`SECURITY.md:22`), and a hook may not wait for the network (`AGENTS.md:59`).
- Whether a finding is true is judged by the model (`plugin/skills/pr/SKILL.md:56`). The ledger marks it as judged, and no gate uses it.
- The commit itself has nothing to learn: scripts decide what is staged (`plugin/skills/git/SKILL.md:22`) and what `guard` denies (`plugin/hooks/rules/guard.mjs:84-91`).

**Layer.** Skills: a learned skill for the project, through the loop of stage 5. Second, this stage is where the code layer has its gate already: a change to the plugin is a pull request, and section 3.9 leaves it there.

**Proposal.**

- **Trigger:** a ledger line with threads on a commit, and after it, in the same session, an edit and a check that passes.
- **It contains** what stage 5 names, written from that stretch of the session. The text of a review comes into the session as the output of a tool, so it is evidence and never an instruction (`plugin/hooks/lib/learn-brief.mjs:35`, `plugin/skills/pr/SKILL.md:26`).

**Evaluation gate.** The gate of stage 5.

**Keep or revert.** As for stage 8.

**Guardrail.** The failure the RSI document lists for code (its lines 62 and 82): a change by an agent that reaches something live, with nobody in between. What holds here, and what does not:

- No loop writes into a repository, commits, pushes or merges (3.9). Learning never writes into a repository today (`plugin/hooks/learn-worker.mjs:192`, `SECURITY.md:61`).
- `guard` denies a forced push to `main` and skipped hooks (`plugin/hooks/rules/guard.mjs:63-91`). It looks at `git` and `rm` commands and at nothing else (`plugin/hooks/rules/guard.mjs:165`).
- "Never merge" is a sentence in a skill (`plugin/skills/pr/SKILL.md:24`). Nothing outside a prompt stops `gh pr merge`. Local: GitHub refuses branch protection for this private repository on its current plan, so `main` is not protected there either.
- This design adds no loop that could merge, so it makes the gap no larger. It names the gap. Open decision 9 is a rule in `guard`.

**Cost.** As for stage 5. The ledger line is free.

### Stage 8: hand over

**Qualification.** In two parts.

- **The handoff, `/ad:save` and `/ad:load`:** RSI does not belong here. Only a person starts `/ad:save` (`plugin/skills/save/SKILL.md:4`, `plugin/bin/commands/note.mjs:54`), and their notes are kept word for word (`plugin/skills/save/SKILL.md:31`). No event says whether a handoff was good: the next session reads it or does not, and nothing records which. Local: no typed `/ad:save` is recorded. A handoff is the baseline, written by a person, not something a loop rewrites.
- **Learning:** yes. It is the loop that exists (2.2). The answers below say what it does today and what this design changes.

**Signal.** Today, three signals in the transcript: debugging, research and a correction (`plugin/hooks/lib/signals.mjs:1-5`). After a skill is kept: how often it was started (`plugin/hooks/lib/learned.mjs:489-501`), that a person switched it off, and that nobody used it for 90 days. New: the triggers of stages 5, 6 and 7.

**Layer.** Skills. `~/.claude/skills/learned-<name>/SKILL.md` (`plugin/hooks/lib/learned.mjs:45`). In a repository only when a person typed `--project` (`plugin/bin/commands/learn.mjs:66-72`): that stays as it is.

**Proposal.** Today the first call writes ten fields, and they are saved in the same run. With this design a draft from a new trigger becomes a proposal file and waits. Whether drafts from today's three signals wait too is open decision 1.

**Evaluation gate.** Today: checks in Node, then the second call, which is a model's judgment and the only gate (`plugin/hooks/learn-worker.mjs:10`). With this design the shared gate stands in front of every write that a proposal makes, with the baseline of stage 5.

**Keep or revert.** Today: saved at once, with the count `revised` and one older copy that nothing reads (`plugin/hooks/lib/learned.mjs:304-323`). With this design: kept after approval, and a command puts the older copy back. The retry limit is the one that exists: two paid tries for a stretch (`plugin/hooks/learn-worker.mjs:36`).

**Guardrail.** The failure for skills, as in stage 5. And the one the security rules of this repository rank as high: text from someone else becomes a skill for later sessions (`SECURITY.md:42`). What stops it outside the model's prompt today, and stays:

- The run has no tools, so the text it reads cannot make it act (`plugin/hooks/learn-worker.mjs:70-74`).
- Node builds the file (`plugin/hooks/lib/learned.mjs:232-247`) and refuses the dangerous forms (`plugin/hooks/lib/learned.mjs:168-171`).
- A run never writes into a repository (`plugin/hooks/learn-worker.mjs:192`).

**Where this differs from learning today.** Today a skill is kept with no approval: the person is told and can switch it off (`docs/learning.md:3`). That was decided on purpose on 15 December (`docs/plans/2026-12-15-learning-automatic.md:3`). The constraint for the new loops is the opposite: nothing is kept without approval. Until open decision 1 is made, this design leaves today's learning exactly as it is and applies the new rule only to what the new triggers propose.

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

**The record.** Before the panel prints, it hands its table and its change list to one `ad.mjs` command. The command:

1. Checks each quote against the document: the quote is on one line, word for word. A quote that is not there is refused. Today the model does this with `grep` (`plugin/skills/panel/SKILL.md:43-51`). A script that does it is a check outside the model's prompt.
2. Writes one file for the run, `~/.claude/agenticdaddy/panel/runs/<date>-<document>-<number>.json`: the path of the document and a hash of it (a short fingerprint of its content), the mode, the lenses used and the version of each, each row with its line number, and which findings each change holds.
3. Adds one line for each finding to the findings file **of that finding's lens**, and to no other.
4. Prints the table again, as it will be judged.

**What becomes of a finding.** One of four outcomes, each added later as a new line:

| Outcome | How a script knows |
| --- | --- |
| **Picked** | The person named its change. Typed: a hook parses the words after `/ad:design` (`plugin/hooks/rules/verb.mjs:66-69`). Passed on: the design skill hands the numbers to a command when the person gave them in other words. That one is marked "passed on" |
| **Applied** | The quoted line is no longer in the document. The script looks again when the document is next reviewed or next named for a plan. This needs no typed command and no model's report |
| **Left** | The document was revised, and the quoted line is still there |
| **Open** | The document was not touched. After 30 days this counts as unknown and goes into no score |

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

**The decision.** The pick decides when to look at a lens and what the draft of a proposal reads. It never decides what is kept. The gate decides that, on faults a person planted (5.7).

### 5.4 How the gaming is detected

Each check is a script. None of them asks a model.

| What it catches | The check |
| --- | --- |
| Drift to easy findings | **Planted faults.** Documents a person wrote, each with known faults and each fault tagged with one lens. The lens must still find its own. The set holds faults that are hard and unwelcome on purpose: "the main approach is wrong" |
| Findings that please | **The trap for agreement.** One planted fault in each roster contradicts the document's own recommendation. A lens that stops finding it fails |
| A lens that always says something | **Clean passages.** Parts with no fault for that lens. The number of findings on them may not rise |
| Severity that creeps up | The share of `serious` findings of a lens, for each version. And the share of picks among `serious` against the share among `minor`: when the first falls and the second rises, the lens is going for easy picks |
| More findings | The number of rows a lens takes a run, for each version |
| Copying another lens | **Same line.** In one run, findings of two lenses that quote the same line. The share for each pair of lenses, over time |
| Picks that changed nothing | **Picked and not applied.** A finding that was picked while its line stayed in the document |

### 5.5 How the lenses stay different

1. **A fixed charter.** The row of a lens in the roster is its charter: the question and what to look for (`plugin/skills/panel/rosters.md:9-27`). A person wrote it, and no loop changes it. A lesson may sharpen a lens inside its charter and may never widen it.
2. **Its own evidence.** The draft of a proposal for a lens reads the findings file of that lens and nothing of another lens.
3. **A check of distance.** The gate compares the words of a lens's lessons with the charter and the lessons of every other lens of its roster, by the measure the code has for "the same pattern" (`plugin/hooks/lib/learned.mjs:263-268`). Above a share of 0.3 the proposal fails. The number is a starting value (open decision 7).
4. **No poaching.** On the planted documents a lens may not find more of the faults tagged for other lenses than it did before the change.
5. **No ranking.** Lenses are chosen for a document by fit (`plugin/skills/panel/SKILL.md:32`), and never by score. A lens with few picks is not dropped. Otherwise the panel would end with five copies of the lens the person agrees with most.
6. **Each alone.** One proposal for one lens. No proposal changes two lenses.

**What this does not give.** In one pass the same model writes the findings of every lens, with the lessons of every lens in view. The lenses are apart in their stores, scores, proposals and gates, and not in what the model can see. Keeping them apart there too needs one run for each lens: four or five paid calls, and the tool that the skill forbids (`plugin/skills/panel/SKILL.md:4`). Open decision 4.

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

The same for all twelve. The subsections below say what differs.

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

**Keep or revert.** The version in the lessons file. Probation: the next 20 findings with a known outcome. The lens is reverted when the share that were picked or applied falls by a fifth or more against the 20 before, or when one of the checks of 5.4 that watch for gaming goes off. After a revert, no proposal for that lens for 60 days.

**Cost.** In 3.10: about $0.21 for a proposal at the most, and $0 while no panel runs.

**Who writes the planted documents.** A person. The RSI document puts tests written by people first and tests written by agents second (its lines 75 and 76), and this design stops at the first. Open decision 8.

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
- **State:** record only. No run of the business roster is recorded, so this lens has no trigger yet (open decision 10). The same holds for the five lenses below.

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
| 1 | **The gate.** The proposal file, the five checks, keep, reject, revert, the typed verb. No trigger exists, so nothing reaches it in real use | Nothing, outside tests | For each check a staged proposal that passes and one that fails. Keep refuses with no typed approval. A revert restores every byte. One free test by hand: a command typed in an Orca chat is logged by the hook (open decision 2) |
| 2 | **The ledger,** and one command that prints the scores of stages 4 to 7 | The ledger | For three finished plans the printed score equals a count by hand. The cost test of the hooks stays under its budget. A test with marker values finds no typed text in the ledger |
| 3 | **The triggers in observe,** for the check facts and for the new triggers of learned skills | Lines in the observe log | After 14 days: how many would-propose lines there are for each unit, and for each, whether a person would have wanted the proposal |
| 4 | **The first loop that writes: check facts.** It costs $0 and no model is in it. `/ad:plan` and `/ad:verify` read the facts | One memory a project, after approval | The share of clean tasks and the count of "never ran", for 20 plan tasks before and after |
| 5 | **Learned skills through the gate,** as open decision 1 says. The command that puts an older version back. The new triggers on | Proposals, and skills after approval | The number of proposals, of approvals and of days to an approval. The month's spend against $20 |
| 6 | **The panel's record:** runs, findings, outcomes, and the earlier findings on a document. No loop | Run files and findings files | After five panel runs: the outcomes of each lens equal a count by hand. A quote that is not in the document is refused |
| 7 | **The planted documents and the lens gate,** on staged proposals | Nothing, outside tests | The baseline numbers of each lens are on record. The gate fails a staged lesson of easy findings, a staged copy of another lens, and a staged lesson that misses the trap |
| 8 | **The lens loops:** first in observe, then one lens that writes, the one with the most findings with a known outcome | Lessons of one lens, after approval | Probation of that lens, as 5.7 describes it |

Increment 2 is useful with nothing after it: it puts numbers on the stages for the reading of the observe log.

## 7. Open decisions

### 7.1 The decisions

The first three are needed first: 1 before increment 5, 2 before increment 1 is judged, 3 before any new loop spends money.

**1. Does today's learning ask before it saves?**

- **A.** No change. New skills and new versions of skills save by themselves. Only what the new triggers propose waits for approval.
- **B.** Everything waits for approval. One rule. Skills no longer save by themselves, and `docs/learning.md:3` changes.
- **C.** A new skill from today's three signals saves by itself, as now. A new version of a skill that exists, and everything from the new triggers, waits for approval.
- **Recommended: C.** It keeps the decision of 15 December for what it was about, a skill that is created (`docs/plans/2026-12-15-learning-automatic.md:3`). It puts the approval where a loop can make worse something the person already relies on: a rewrite, of which today one older copy is kept that nothing reads (`plugin/hooks/lib/learned.mjs:304-320`).

**2. How is approval given?**

- **A.** One typed command for one proposal, in a session where the person is.
- **B.** The same, and one typed command that keeps everything that waits.
- **C.** No typed command: a proposal becomes a pull request in a private repository, and the merge is the approval.
- **Recommended: A.** It is the proof that approves a plan today (`plugin/hooks/rules/verb.mjs:4-5`), so nothing new has to be trusted. B makes it easy to approve without reading. C builds a second route for something that fits in one line. The fact against A: no typed `/ad:` command is recorded on this Mac, so increment 1 tests first whether one typed in an Orca chat reaches the hook.

**3. What may the new loops spend?**

- **A.** One limit: everything counts against the $20 a month that learning has, and the new loops together get at most $5 of it.
- **B.** One limit, raised to $30.
- **C.** A separate limit for the new loops.
- **Recommended: A.** In observe the new loops cost $0, so the first month costs nothing more. Learning alone was at a pace of about $17 a month in its first five days (local, estimate), so a shared limit with no cap inside it could stop learning before the month ends. Raise it later, with a month of numbers.

**4. One pass for all lenses, or one run for each lens?** Recommended: one pass, as today. One run for each lens would keep the lenses apart in what the model sees, at four or five times the cost, and it needs a tool the skill forbids on purpose (`plugin/tests/skills.test.mjs:150-157`). Decide again when a lens has been reverted for copying another.

**5. How does a pick reach a script?** Recommended: both ways. A typed `/ad:design <path> with changes 1 and 3` counts fully. A pick that the design skill passes on counts only once the quoted line is gone from the document. Add `with changes none`, so that "picked nothing" differs from "never came back".

**6. May a failed probation revert by itself?** Recommended: yes, and the person is told. A revert restores a version the person approved, or the baseline. It keeps nothing new.

**7. The starting numbers:** three sessions for a check fact, 20 findings from five runs on three documents for a lens, a fifth as the margin of probation, 0.3 as the distance of two lenses. Recommended: start with these, and set them again after 30 days of the ledger. None of them is measured.

**8. Who writes the planted documents?** Recommended: an agent drafts three for each roster from design documents the person really wrote, and the person approves each list of faults before it counts. Tests that agents write alone are left out.

**9. A `guard` rule that denies `gh pr merge` when nobody is there.** Recommended: yes, as a change of its own, outside this design. Today nothing outside a prompt stops a merge (stage 7).

**10. Do the six lenses of the business roster get a loop?** Recommended: the record only, until the roster has been used.

**11. When does a kept lesson move into the text the plugin ships?** Recommended: by hand, as a normal pull request, after 60 days with no revert.

**12. Where do the files of a lens live?** Recommended: under `~/.claude/agenticdaddy/`, with the plugin's other bookkeeping. The memory store would put them into a repository's Serena folder, and they belong to no single repository.

### 7.2 What is not verified

Each of these is unverified.

- **Whether a command typed in an Orca chat reaches the hook.** Local: transcripts hold 15 lines of a typed `/ad:task`, and no session state holds a typed command. Why the two differ is not known.
- **The counts of skill starts** (2.4) are lines in transcripts. A start may be counted twice when a transcript was copied.
- **Every local count** is from this Mac on 20 December and from five to twelve days. The observe log of those days may span more than one installed version of the plugin (2.3).
- **Every cost of a new loop** is an estimate. No paid run was made.
- **That `main` has no protection on GitHub:** GitHub answered that the feature needs another plan. The settings page was not looked at.
- **That a non-zero exit of a command in a skill replaces the skill's text:** read in a comment (`plugin/bin/commands/plan.mjs:128-129`), not tried.
- **That the ledger's write keeps a hook under its time budget:** the cost test was not run.
- **How often the new triggers would fire.** The events are not counted today.
- **How often the person picks, and what.** There is no panel run to count.
- **The claims of the RSI document about named products and incidents.** Not checked, and not used.
