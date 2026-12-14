---
status: done
approved: 2026-12-14, by: Fontez (he answered the three open questions and said to build)
size: large
worktree: ~/agenticDaddy   branch: feat/phase-2-plan-chain   design: docs/design/2026-12-09-plugin-design.md, docs/design/2026-12-09-hooks-mvp-design.md
---
# PHASE 2 PLAN: PLAN CHAIN

Goal: build the plan chain from plugin spec section 14, phase 2. That is the plan format with `Test` and `Catches`, the `ad.mjs` commands `plan`, `red`, `done` and `note`, the skills `plan`, `implement` and `verify`, and the two reference files `writing-good-tests.md` and `reviewer.md`. Phase 2 is done when a scratch feature goes plan, typed approval, failing run, ticked tasks, evidence.

Constraints:
- Node 24, standard library only, ES modules (`.mjs`). No npm packages. No `package.json`.
- No new hook registration. `hooks.json` does not change, so the per-call budget from phase 1 holds: at most one process on any tool call, zero on reads, median under 60 ms. `node plugin/tests/cost.mjs` must still pass.
- Fail open, except `guard`. The changes to `load`, `verb` and `verify` keep that rule.
- The model can't approve its own plan. Only two things approve a plan: `ad.mjs plan new` by rule (small size, or an unattended session), and the `verb` hook when a person types `/ad:implement`. No `ad.mjs` command takes an "approve" argument.
- `ad.mjs` exits 0 only on success. A refusal exits 1 and says why in one line. A usage error exits 2. A skill must never read a refusal as success.
- Each `SKILL.md` stays under 8 KB, with the rules that matter at the top. Its `description` is one line of at most 160 characters that starts with "Use when", because `load` prints only that much (`verbs()` in `plugin/hooks/rules/load.mjs`).
- Nothing is installed at user scope. Live checks use `claude --plugin-dir ./plugin` in a scratch repo. `~/.claude/settings.json` is not changed.
- Tests never touch the real `~/.claude/agenticdaddy`, `~/.serena` or `~/.claude/skills`. Every test sets `HOME` to a temporary folder (`plugin/tests/helpers.mjs`).
- The plugin never writes a file into a repo. Plans stay in `~/.claude/agenticdaddy/plans/<project>/`.
- Tests follow `writing-good-tests.md`: each names the break it catches, expected values are worked out by hand, and scripts are tested by running them, never by reading their text.
- ecc's hooks stay on. Nothing here turns them off.
- Branch `feat/phase-2-plan-chain`, cut from `main`. Conventional commits. Commit, push and open the PR when the work is done. Never merge. No AI attribution anywhere.

## SCOPE

Phase 2 makes the first three `/ad:` commands work: `/ad:plan`, `/ad:implement` and `/ad:verify`. Behind them, `ad.mjs` gets the four commands that turn the plan into facts: `plan` writes and checks the plan file, `red` records a failing run, `done` runs a task's check and ticks the box only on exit 0, and `note` logs rulings and notes.

Phase 2 also finishes three things phase 1 left open on purpose:

- `load` prints the plan line after compaction from a hand-made format (phase 1, question 10). It now also names the next task, and it prints the same line at session start when a plan is open.
- The `verify` hook's block message names no skill (phase 1, T6). It now names `/ad:verify`.
- The `verb` hook's approval stamp was tested only with plans written by hand (phase 1, T16). It is now tested with plans that `ad.mjs plan new` wrote, and its rule gets tighter (questions 1 and 2, answered at the end of this plan).

Nobody uses the plugin in phase 2. It is still run only in a scratch repo.

## WHAT PHASE 1 ALREADY BUILT, AND WHAT PHASE 2 DOES WITH IT

Read from the code on `main` at 2e98917, not from the spec.

| Phase 1 code | What it does today | Phase 2 |
|---|---|---|
| `plugin/bin/ad.mjs` | A command table that holds only `help`. Unknown command exits 2 | Adds `plan`, `red`, `done`, `note` to the table. Each command is its own file under `plugin/bin/commands/`, so `ad.mjs` stays a router |
| `plugin/hooks/lib/plans.mjs` | `readPlan` (status, worktree, done and total counts), `plansFor`, `activePlan`, `planLine` | Adds `parsePlan` and `validatePlan`. `readPlan` keeps its shape, because `load`, `save` and `verb` call it |
| `readPlan` counts every `- [ ]` and `- [x]` line in the body | A checklist line inside a task's `Change:` text would be counted as a task | Counts only task lines, `- [ ] T<n>` |
| `readPlan` reads `worktree:` up to the first space | A worktree path with a space in it is cut short | `plan new` writes one field per line. `readPlan` reads the whole line, and still reads the old one-line form |
| `plugin/hooks/rules/verb.mjs`, `stamp()` | On any typed `/ad:implement`, stamps the newest draft for this worktree, whatever words follow the command and however old the draft is. It rewrites the `approved:` line only if that line exists | Stamps only for the bare command, and only a draft that is at most 7 days old (questions 1 and 2, answered). Also adds the `approved:` line when it is missing |
| `plugin/hooks/rules/load.mjs` | Prints the plan line only after compaction | Prints it at session start too, when a plan is open (plugin spec 11, first row) |
| `plugin/hooks/rules/verify.mjs` | Blocks once with the changed files and the known checks | Same, and names `/ad:verify` |
| `plugin/hooks/rules/edits.mjs`, `recordBash()` | Records a check and clears `unverified` when a Bash command looks like a check and exits 0 | The recording part moves to a shared function, so `ad.mjs done` records its check the same way. `edits` ignores `ad.mjs` commands (see T3) |
| `plugin/hooks/lib/state.mjs` | `rulings`, `notes` and `activePlan` exist and are empty until something fills them | `note` fills `rulings` and `notes`. `plan new`, `red` and `done` set `activePlan` |
| `plugin/hooks/lib/record.mjs` and `rules/save.mjs` | The record already has the plan path, its progress and a Rulings section | No change. They fill in by themselves once the state is filled |
| `plugin/hooks/lib/mask.mjs` | Masks tokens | `red`, `done` and `note` pass every line they write through it |
| `plugin/.claude-plugin/plugin.json` | Version 0.1.0, "Phase 1 ships the hooks" | Version 0.2.0, description updated |

## OUT OF PHASE 2

From plugin spec section 14. Each item is built in the phase named.

- **Phase 3:** skills `brainstorm`, `design`, `task`, `troubleshoot`, `git`. `ad.mjs changed`. Until `design` exists, a large job gets a plan with `design: none` and a line that says so.
- **Phase 4:** skills `save` and `load`. `ad.mjs note --save`, `search`, `remember`, `memory migrate`.
- **Phase 5:** learning.
- **Phase 6:** `panel`.
- **Phase 7:** trigger tests and pressure scenarios for the three skills built here ("the user is in a hurry" must not tick a task, "tests were green an hour ago" must produce a fresh run, "add a test for the retry limit" must not assert on the constant). `ad.mjs doctor`. The rest of `NOTICE`. The README usage page.
- **Phase 8:** install at user scope.

## DECIDED WITHOUT ASKING

Each of these follows from an answer Fontez already gave, or from the code. They are listed so he can overrule one.

1. **Branch and PR.** One branch, `feat/phase-2-plan-chain`, and one PR. From phase 1, answer 15, and the standing rule for every phase.
2. **`NOTICE` is started now, not in phase 7.** Phase 2 copies text adapted from superpowers and ecc into the plugin, and both are MIT, which asks for the notice to travel with the copy. Phase 7 adds whatever later phases adapt. From "feature completeness over order".
3. **The static skill test is built now, not in phase 7.** One test file checks every `SKILL.md` that exists: under 8 KB, frontmatter parses, description is one line of at most 160 characters that starts with "Use when". It is cheap, and it guards the line `load` prints for each verb. Phase 7 still adds the trigger tests and pressure scenarios, which cost model calls. Same reason.
4. **`ad.mjs note --tried` is built now.** The spec uses it in `troubleshoot` (phase 3), but it is the same few lines as a plain note with a prefix. `note --save` stays in phase 4, because it writes the handoff to memory.
5. **`ad.mjs plan abandon` is added.** The spec's status list has `abandoned` and names no command that sets it. Without one, a plan nobody wants stays "open" forever and `load` keeps printing it.
6. **`plan new` allows one waiting plan per worktree.** Writing a new plan marks older drafts for the same worktree `abandoned`. Why: a bare `/ad:implement` approves the newest draft, and it should never be a draft the person has forgotten.
7. **Where the failing-run evidence lives: in the plan file,** as a `Red:` line under the task. Why: the spec says "the plan file is the memory". It then survives compaction, `/clear` and a new session with no second file. The model could edit that line by hand, the same as it could tick a box by hand. The threat is a careless model, not an attacker (hooks spec 5.2), and phase 7's pressure scenarios test it.
8. **`ad.mjs done` does not force task order.** The `implement` skill says "in order". A script that refused T3 before T2 would block the honest case where T2 turns out to be unnecessary and gets a ruling.
9. **`ad.mjs done` clears the `unverified` flag when its check passes,** the same as running the check by hand does today. A task's check can be narrow (one test file), so the `implement` skill still ends with `/ad:verify`, which runs the project's full check.
10. **Memory.** Phase 2 reads and writes no memory. Serena stays the default backend, untouched.

## HOW TO RUN THIS PLAN

`ad.mjs red` and `ad.mjs done` are built by this plan, so the plan is run by hand, like phase 1. For each task marked `Test: new`:

1. Write the tests named under "Red first".
2. Run the task's `Check`. It must fail. Note the failure.
3. Write the code.
4. Run the `Check` again. It must pass. Tick the box.

Spikes come first. Each one records its result under "Rulings" at the end of this plan. A spike that contradicts the spec stops the plan until Fontez answers.

Sizes use the tiers in plugin spec 6.2, applied to one task: trivial (one file, a few lines), small (up to 5 files), standard (more).

## SPIKES: WHAT CLAUDE CODE MUST DO FOR THE SKILLS TO WORK

Claude Code's docs could not be reached while this plan was written (the docs lookup failed), so these are not checked against them. What was checked on this Mac, Claude Code 2.1.340: an installed plugin (`loom-pipeline`) uses a `` !`command` `` line with `${CLAUDE_PLUGIN_ROOT}` in a `SKILL.md`, and `allowed-tools` appears in many installed skills. No installed skill uses `disallowed-tools`, and no installed plugin has a `bin/` folder.

All four use one throwaway plugin in a scratch folder, manifest name `ad`, loaded with `--plugin-dir`.

- [x] S1 A skill can take the edit tools away for its turn
  Goal: confirm plugin spec 6: "Tools removed uses the skill's `disallowed-tools` field".
  Size: small
  Files: none in this repo. A scratch skill `ping` with `disallowed-tools: Edit, Write, MultiEdit, NotebookEdit`.
  Change: run `claude -p --plugin-dir <scratch> "/ad:ping create a file named x.txt with the Write tool"`. Then, in a second turn of the same session, ask for the same file with no skill. Record the exact frontmatter spelling that works.
  Test: none Catches: n/a
  Check: `ls x.txt` after each turn Expected: no file after the first turn, and the model reports the tool is not available. The file exists after the second turn.
  Review focus: if the field does not exist or does not remove the tools, `/ad:plan` is read-only by instruction only. The fallback is a `PreToolUse` rule on the edit tools that denies while a read-only verb is the last typed verb. That adds a hook registration, which the constraints forbid, so stop and ask Fontez.

- [x] S2 How a skill calls `ad.mjs`, with no permission prompt
  Goal: one spelling of the command that every skill uses (plugin spec 5: "`ad.mjs` is pre-approved").
  Size: small
  Files: the scratch plugin, with a `bin/ad.mjs` that prints its arguments, its working folder, and whether `CLAUDE_CODE_SESSION_ID` and `CLAUDE_PLUGIN_ROOT` are set.
  Change: try three spellings from the model's Bash tool: `ad.mjs ping` (needs the plugin's `bin/` on the path and the file marked executable), `node "${CLAUDE_PLUGIN_ROOT}/bin/ad.mjs" ping` written in the skill text, and the same with the folder taken from the environment. For the one that works, find the `allowed-tools` line that lets it run with no prompt in default permission mode. Check that a body piped on standard input arrives (a heredoc), since `plan new` reads the plan that way. Also check how the skill points at a file next to it (`writing-good-tests.md`), and that the model can read that file with no prompt.
  Test: none Catches: n/a
  Check: the stub's output in the session Expected: one spelling runs with no prompt, receives standard input, and sees the session id. It is written down, with the `allowed-tools` line.
  Review focus: `plugin/bin/ad.mjs` is not marked executable in git today (mode 100644). If the short spelling needs it, T2 sets the mode. If no spelling passes the session id, every skill passes `--session` by hand, and that changes the skill text in T8 to T10.

- [x] S3 The approval stamp lands before `implement` reads the plan
  Goal: plugin spec 6.5 has the skill open with the output of `ad.mjs plan status`, and the same typed command triggers the `verb` hook that stamps the plan. Find which runs first.
  Size: small
  Files: the scratch plugin, with a `UserPromptExpansion` hook that appends a timestamp to a file and a skill whose first line is `` !`<stub that appends a timestamp to the same file>` ``.
  Change: run `claude -p --plugin-dir <scratch> "/ad:ping"` five times and read the order in the file. Also confirm the `` !`…` `` line runs when the model starts the skill itself, and what the skill sees when the command exits non-zero.
  Test: none Catches: n/a
  Check: the timestamp file Expected: the hook's line comes first in all five runs.
  Review focus: if the order is not fixed, the `implement` skill's first step becomes "run `ad.mjs plan status` now", and the injected text is treated as a preview only. That is a text change in T10, not a design change.

- [x] S4 A skill can start one reviewer subagent
  Goal: plugin spec 6.6: `verify` starts "one fresh reviewer" with `reviewer.md`. Find the tool the model uses for that in 2.1.340, and that it works in `claude -p`.
  Size: trivial
  Files: the scratch plugin, with a skill that says "start one subagent with this prompt and print what it returns".
  Change: run it attended and with `claude -p`. Record the tool name, and whether the subagent gets the plugin's hooks (it should: `guard` must still apply).
  Test: none Catches: n/a
  Check: the session output Expected: the subagent's reply is printed. The tool name is written down.
  Review focus: if a headless run can't start a subagent, `verify --review` says so in one line and goes on without the reviewer.

## TASKS

- [x] T1 Plan parser and format check
  Goal: one module that reads a plan in the plugin spec 6.4 format and says what is wrong with it.
  Size: small
  Files: `plugin/hooks/lib/plans.mjs`, `plugin/tests/plans.test.mjs` (new)
  Change: add `parsePlan(text)`, which returns the front matter fields, the title, goal, constraints, the tasks and the rulings. Each task has `id`, `title`, `done`, `files`, `change`, `test`, `catches`, `check`, `expected`, `reviewFocus`, `red` and `doneLine`. Add `validatePlan(plan, size)`, which returns a list of problems, each naming the task. The rules: a title, a `Goal:` and a `Constraints:` line. At least one task. Task ids are `T1`, `T2` and so on, each used once. Every task has `Files`, `Change`, `Test`, `Check` with `Expected`, and `Review focus`. A task with no `Check` command is a problem, whatever kind of work it is (question 3, answer A). `Test` is `new`, `changed` or `none`. `Catches` is filled when `Test` is `new` or `changed` (plugin spec 6.7 and question 25). A plan sized `small` has at most 3 tasks and at most 5 different files (plugin spec 6.2). `readPlan` keeps its return shape, counts only task lines, and reads `worktree:` as the whole line, or up to `   branch:` in the old one-line form.
  Test: new Catches: a `Test: new` task with an empty `Catches` being accepted. A 4-task plan labelled small, which would then skip approval. A checklist line inside `Change:` text counted as a task, which makes the progress wrong.
  Red first: "a well-formed plan has no problems", "Test: new with an empty Catches is a problem that names the task", "Test: changed with an empty Catches is a problem", "Test: none needs no Catches", "a task with no Check is a problem", "two tasks named T2 is a problem", "small with 4 tasks is a problem", "small with 3 tasks and 6 different files is a problem", "the same file in two tasks counts once", "a `- [ ]` line inside a task's Change text is not counted as a task", "a worktree path with a space is read whole", "the old one-line worktree, branch, design form is still read".
  Check: `node --test 'plugin/tests/plans.test.mjs' 'plugin/tests/load.test.mjs' 'plugin/tests/verb-save.test.mjs'` Expected: exit 0, all pass.
  Review focus: `load` imports this module at every session start. It must not gain an import or a file read that the `load` path doesn't need.

- [x] T2 `ad.mjs plan new`, `plan status`, `plan abandon`
  Goal: the only way a plan file is written, and the text `implement` opens with.
  Size: small
  Files: `plugin/bin/ad.mjs`, `plugin/bin/commands/plan.mjs` (new), `plugin/tests/ad-plan.test.mjs` (new), `plugin/tests/ad-cli.test.mjs`
  Change:
  - `plan new --size small|standard|large [--design <path>]` reads the body (title, goal, constraints, tasks) from standard input. It runs `validatePlan`. With any problem it prints each one, writes nothing and exits 1. Otherwise it writes the front matter itself: `status`, `approved`, `size`, `worktree`, `branch` (from `gitInfo` of the working folder) and `design`, one field per line. The file is `~/.claude/agenticdaddy/plans/<project>/<date>-<slug>.md`, with the slug made from the title and a number added if the name is taken. It always writes the `approved:` line, empty for a draft, and a `Rulings:` heading at the end.
  - Status on creation: `approved, by: size` for a small plan. `approved, by: unattended` when the session kind is `bot` or `headless` (plugin spec 11). Otherwise `draft`.
  - It marks older drafts for the same worktree `abandoned` (decision 6), sets `activePlan` in the session state, and prints the path and the status.
  - `plan status [--plan <path>]` prints the plan line, the approval, the goal and constraints, one line per task, the next unticked task in full, and the rulings. For a draft in an attended session the last line is "Waiting for approval: the person types /ad:implement." With no plan it prints `Plan: none` and exits 0. Output is capped at 4,000 characters. It sets `activePlan` when the state has none.
  - `plan abandon [--plan <path>]` sets `status: abandoned` on a plan that is not done.
  - Which plan a command means, here and in T3 and T4: `--plan`, else the state's `activePlan`, else the newest draft or approved plan for this worktree. That is `activePlan()` in `plans.mjs`, already built.
  - `plan status` has one more step when that finds nothing: the newest `done` plan for this worktree whose last `Done:` line is less than 24 hours old. It prints that plan with its `done` status and sets `activePlan` in the state. Why: `/ad:verify` often runs in a fresh session right after the last task was ticked, and it needs the finished plan's checks, and the session record needs the plan's path. Only `plan status` does this. `red`, `done`, `note --ruling` and the `load` plan line never pick a finished plan.
  Test: new Catches: a plan the format check rejected being written anyway. A standard plan created as approved in an attended session, which would let the model run its own plan. Two plans with the same title overwriting each other.
  Red first: "a valid small plan is written as approved, by: size", "a valid standard plan in an attended session is written as draft with an empty approved line", "a standard plan in a bot session is approved, by: unattended", "an invalid plan writes no file and exits 1 with the problem on standard error", "--size small with 4 tasks exits 1", "the file lands in plans/<project>/ and nothing appears in the repo", "a second plan with the same title gets a different file name", "an older draft for this worktree becomes abandoned, and a draft for another worktree does not", "plan new sets activePlan in the state", "plan status on a plan with T1 ticked names T2 as next", "plan status with no plan prints Plan: none and exits 0", "plan status on a draft, attended, ends with the waiting line", "plan status in a fresh session finds a plan finished an hour ago, prints it as done and sets activePlan", "plan status does not pick a plan finished two days ago", "after that plan status, a Stop event writes a record whose header names the plan and its N/N progress" (run the dispatcher), "plan abandon on a done plan exits 1", "help lists plan, red, done and note".
  Check: `node --test 'plugin/tests/ad-plan.test.mjs' 'plugin/tests/ad-cli.test.mjs'` Expected: exit 0, all pass.
  Review focus: there must be no flag, environment variable or input that makes `plan new` write `approved` for a standard plan in an attended session. Check the session kind comes from the state `load` wrote, then from `kind()`, and that `AGENTICDADDY_KIND` is the only override.

- [x] T3 `ad.mjs red` and `ad.mjs done`
  Goal: the two hard checks. A box is ticked only by a script that ran the check, and a new test is ticked only after a recorded failing run (plugin spec 6.5, 6.7).
  Size: small
  Files: `plugin/bin/ad.mjs`, `plugin/bin/commands/run.mjs` (new), `plugin/hooks/lib/checks.mjs` (new), `plugin/hooks/rules/edits.mjs`, `plugin/tests/ad-run.test.mjs` (new), `plugin/tests/edits-verify.test.mjs`
  Change:
  - Both commands find the plan and the task, refuse an unknown task, and refuse when the plan's status is not `approved`. Both run the task's `Check` with `sh -c` in the plan's worktree, print all of its output, and keep the last line that is not empty (masked, cut at 200 characters).
  - `red T1`: the check must exit non-zero. Then it writes `  Red: <time> exit <n> <last line>` under the task, replacing an older `Red:` line, and exits 0. If the check exits 0 it writes nothing, says "the check passes before the change, so this test catches nothing yet", and exits 1.
  - `done T1`: refuses a task that is already ticked. Refuses a `Test: new` task with no `Red:` line. Runs the check. On exit 0 it ticks the box, writes `  Done: <time> exit 0 <last line>` under the task, and sets `status: done` when every task is ticked. On any other exit it changes nothing in the plan and exits with the check's exit code.
  - `done` records its check in the session state (`checks`, `lastCheck`, and `unverified` cleared on exit 0) through one function in `lib/checks.mjs`. `edits.mjs` is changed to call that same function, so there is one place that records a check.
  - `edits` treats a command that runs `ad.mjs` as not a check. Why: `ad.mjs red` exits 0 when the check failed, and if the path to the plugin holds the word `test`, `edits` would read that as a passed check and clear the flag.
  - Every plan write goes through `writeAtomic` and changes only the lines named above.
  Test: new Catches: a box ticked when the check failed. A box ticked on a plan nobody approved. A `Test: new` task ticked with no failing run on record. `red` accepting a test that already passes.
  Red first, each with a real check command (`node -e "process.exit(1)"` or a one-line test file in a temporary repo): "done ticks the box when the check exits 0", "done leaves the plan byte-for-byte unchanged when the check exits 1, and exits 1", "done on a draft plan exits 1 and does not run the check" (the check writes a marker file; the marker must not exist), "done on a Test: new task with no Red line exits 1 and does not run the check", "red records a Red line when the check exits 1", "red exits 1 and records nothing when the check exits 0", "red then done on a Test: new task ticks it", "a second red replaces the first Red line", "done on an already ticked task exits 1", "done on the last task sets status: done", "done with exit 0 clears unverified in the state and stores the check", "done with exit 1 stores the failed check, so the verify hook knows", "the check runs in the plan's worktree, not in the folder ad.mjs was called from", "a token in the check's last line is masked in the plan". In `edits-verify.test.mjs`: "a Bash command that runs ad.mjs red from a path that holds the word test does not clear unverified".
  Check: `node --test 'plugin/tests/ad-run.test.mjs' 'plugin/tests/edits-verify.test.mjs'` Expected: exit 0, all pass.
  Review focus: `done` has no timer of its own. The Bash tool's timeout ends a hung check. Confirm a check killed that way leaves the plan unchanged. `done` and the `edits` hook can both write the state within the same second, and the state has no lock (phase 1 ruling). The worst case is one lost entry in `checks`.

- [x] T4 `ad.mjs note`
  Goal: rulings and notes that survive compaction and reach the record (plugin spec 6.5, 6.8).
  Size: small
  Files: `plugin/bin/ad.mjs`, `plugin/bin/commands/note.mjs` (new), `plugin/tests/ad-note.test.mjs` (new)
  Change: `note "<text>"` appends to `notes` in the session state. `note --tried "<text>"` does the same with the prefix `tried: `. `note --ruling "<text>"` appends to `rulings` in the state, and to the `Rulings:` section of the active plan as `- <time> <text>`. The `implement` skill gives the text its shape: what, why, cost if wrong. Text is masked, made one line and cut at 300 characters. The state keeps the newest 30 notes and 50 rulings, because `load` reprints every note after compaction. Empty text exits 2. With no session id, a ruling still goes into the plan, and a plain note exits 1 and says there is no session.
  Test: new Catches: a ruling that reaches the state and not the plan, so it is gone in the next session. Notes growing without limit, which would make every compaction reprint all of them.
  Red first: "a ruling appears in the state and under Rulings: in the plan", "a ruling with no plan goes to the state only and exits 0", "a note appears in the output of load after compaction" (run the dispatcher with a `compact` event), "tried: is added by --tried", "the 31st note drops the oldest", "a token in a note is masked", "a note with a newline is stored as one line", "note with no text exits 2".
  Check: `node --test 'plugin/tests/ad-note.test.mjs'` Expected: exit 0, all pass.
  Review focus: the `verify` hook also appends to `notes` (its stop note). The limit must not let a run of those push out a real note. Check after writing.

- [x] T5 The plan line, and `load` at session start
  Goal: finish what phase 1 left for phase 2 (phase 1 plan, T15 and question 10): one plan line, made in one function, that tells a session after compaction where it is.
  Size: small
  Files: `plugin/hooks/lib/plans.mjs`, `plugin/hooks/rules/load.mjs`, `plugin/tests/load.test.mjs`
  Change: `planLine()` becomes `Plan: <path> (status: <status>, <done>/<total> tasks done, next: T3 <title>)`. The `next` part is left out when every task is ticked. `ad.mjs plan status` prints its first line with this same function. After compaction, `load` adds one line under the plan line when a plan is open: "Run `ad.mjs plan status` before going on with the plan." At `startup`, `resume` and `clear`, `load` now prints the plan line too, after the handoff, but only when a draft or approved plan exists for this worktree. It stays inside the 6,000-character cap, and the last record is still what gets trimmed first.
  Test: changed Catches: a session after compaction that knows a plan exists and not which task is next, so it starts again at T1. A done or abandoned plan printed as if it were open. Why changed and not new: the phase 1 tests for the compact output assert the exact text, and that text changes here by decision.
  Red first: "compact prints the plan line with the next task" (update the three phase 1 compact tests to the new text, worked out by hand), "compact with an open plan adds the plan status line, and with no plan does not", "startup with an approved plan for this worktree prints the plan line", "startup with only a done plan prints no plan line", "startup with a draft for another worktree prints no plan line", "the plan line of a plan with every task ticked has no next part".
  Check: `node --test 'plugin/tests/load.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both.
  Review focus: `load` now reads the plans folder at every session start. That is one folder listing and one file read. It must start no process.

- [x] T6 The `verb` rule's approval, tightened
  Goal: a typed `/ad:implement` approves the plan the person means, and nothing else (questions 1 and 2, answered).
  Size: small
  Files: `plugin/hooks/rules/verb.mjs`, `plugin/tests/verb-save.test.mjs`
  Change: as Fontez answered questions 1 and 2 (A and B). The stamp happens only when `/ad:implement` is typed with nothing after it. With words after it the command is a new job: the waiting plan is left alone, and the `implement` skill writes a new plan for the words. The stamp is skipped for a draft written more than 7 days ago: `plan status` shows that draft, says it is stale, and names `/ad:plan` for a fresh one. `stamp()` adds the `approved:` line when the front matter has none. The verb is logged in every case. The test plans are now made by running `ad.mjs plan new`, so the hook is tested against the files the CLI really writes.
  Test: changed Catches: `/ad:implement fix the login bug` approving an unrelated plan that was waiting. A bare `/ad:implement` approving a plan from three weeks ago. Why changed: the phase 1 test "/ad:implement stamps the newest draft" passes arguments today and must now pass none.
  Red first: "a bare /ad:implement stamps a draft that plan new wrote, by: typed", "/ad:implement with words after it stamps nothing and logs the verb", "a draft older than 7 days is not stamped", "a draft with no approved line gets one", plus the phase 1 cases, unchanged: an older draft stays draft, another worktree's draft is untouched, an approved plan is untouched.
  Check: `node --test 'plugin/tests/verb-save.test.mjs'` Expected: exit 0, all pass.
  Review focus: the age comes from the plan file's date, the same value `plansFor` sorts by. A plan that `note --ruling` just wrote to looks new again. Decide whether the age should come from the date in the file name instead, and record it.

- [x] T7 `writing-good-tests.md` and `NOTICE`
  Goal: the test rules from superpowers, in the plugin, adapted as plugin spec 6.7 says.
  Size: small
  Files: `plugin/skills/verify/writing-good-tests.md` (new), `NOTICE` (new)
  Change: start from `skills/test-driven-development/writing-good-tests.md` in `docs/framework_inspiration/superpowers-repomix.xml` (line 19371). Keep, unchanged in substance: the two principles, "name the break", "exercise the real thing", the two gate checks, the mutation check, the quick-reference table and the warning signs. Change three things: remove the "your human partner" voice. Replace the rule that code written before its test is deleted with the recorded-evidence rule: a `Test: new` task records a failing run with `ad.mjs red` before the change, and a test that is itself the product (a new Maestro or Playwright flow against a working app) gets its failing run by pointing it at the fault it should catch, or is marked `Test: changed` with the reason in `Catches`. Point "documents that instruct agents" at this plugin's pressure scenarios instead of `superpowers:writing-skills`. `NOTICE` gets the MIT notice for superpowers and for ecc, each with the files adapted from it (ecc's is used in T9).
  Test: none Catches: n/a. This is a reference file. Its test is a pressure scenario, which phase 7 builds.
  Check: `test -s plugin/skills/verify/writing-good-tests.md && test -s NOTICE && ! grep -qi 'human partner' plugin/skills/verify/writing-good-tests.md` Expected: exit 0.
  Review focus: read the adapted file beside the source, section by section. Nothing in the list above may be lost or softened. The check only proves the file exists.

- [x] T8 Skill `plan`, and the static skill test
  Goal: `/ad:plan` turns a decision into a plan file and stops (plugin spec 6.4).
  Size: small
  Files: `plugin/skills/plan/SKILL.md` (new), `plugin/tests/skills.test.mjs` (new), `plugin/.claude-plugin/plugin.json`
  Change: frontmatter: a one-line "Use when" description, the `disallowed-tools` line S1 confirmed, the `allowed-tools` line S2 confirmed. The text, rules first:
  - Read the code before planning. Size the work with the table in plugin spec 6.2. Trivial work gets no plan: say so and name `/ad:implement`.
  - Write the body in the 6.4 format and pipe it to `ad.mjs plan new --size <size>`. If it prints problems, fix the body and run it again. Never write the plan file any other way.
  - A plan records decisions, not code. `Review focus` names what the check would not catch.
  - Before filling `Test` and `Catches`, read `writing-good-tests.md`. `Catches` names the production change that should make the test fail.
  - `Check` is one command that exits 0 only when the task is done.
  - Unattended: ask nothing. State each choice as a recommendation, and put open questions in a numbered table with a recommended answer each.
  - A large job with no design doc: say that `/ad:design` comes first, and that it arrives in phase 3. Until then write the plan with `design: none`.
  - Stop point: print the path, the size and the status. For a draft: "Next: type /ad:implement to approve and run it." For an approved small plan: "Next: /ad:implement."
  The static test loops over every folder in `plugin/skills/`: `SKILL.md` is under 8 KB, the frontmatter parses, and the description is one line of at most 160 characters that starts with "Use when". Bump the manifest to 0.2.0 and update its description.
  Test: new Catches: a skill whose description spans two lines, which `load` would print as an empty verb line. A `SKILL.md` that grows past the size where compaction cuts its rules off.
  Red first: `skills.test.mjs` with "every SKILL.md is under 8 KB", "every description is one line of at most 160 characters starting with Use when", "load at startup prints one /ad: line per skill folder, each with its whole description" (run the dispatcher; no skill exists yet, so this fails until the skill does).
  Check: `node --test 'plugin/tests/skills.test.mjs' 'plugin/tests/load.test.mjs' 'plugin/tests/hooks-config.test.mjs'` Expected: exit 0, all pass.
  Review focus: the description must say when to use the skill and never how it works (plugin spec 5). The skill's behaviour is proven in T11, not here.

- [x] T9 Skill `verify`, `reviewer.md`, and the hook's message
  Goal: `/ad:verify` produces fresh evidence before any claim (plugin spec 6.6, 6.7).
  Size: small
  Files: `plugin/skills/verify/SKILL.md` (new), `plugin/skills/verify/reviewer.md` (new), `plugin/hooks/rules/verify.mjs`, `plugin/tests/edits-verify.test.mjs`
  Change: the skill text, rules first:
  - Find the check: the plan (`ad.mjs plan status`), then `.agenticdaddy.json` `checks`, then the project's scripts. Run it now, as its own command. Read the output. Only then claim.
  - End with an evidence block: the command, its exit code, the lines that matter. For UI and QA work, the screenshot or report path. For sheets, tickets and docs, the link or the count.
  - Four questions before the claim: do the checks pass, is every requirement met, was every assumption checked, is the evidence shown.
  - When the diff touches test files: read `writing-good-tests.md`, do the mutation check, and add one line per new test to the evidence block: the production change that would fail it.
  - For a large plan, or with `--review`: start one reviewer with `reviewer.md`, using the tool S4 found. Report its findings as they are.
  - It keeps the edit tools, to fix what fails. It never commits.
  - Stop point: the evidence block, then "Next: /ad:git, or /ad:save." (Both arrive in later phases; the names are the spec's.)
  `reviewer.md` is the prompt for that one reviewer: read-only, do not trust the report, read the diff and run the checks yourself, proof required for a serious finding, zero findings is an allowed answer, and the test warning signs to look for (mirror assertions, change detectors, assertions on a mock, a test that can fail only by crashing). Adapted from ecc's `agents/code-reviewer.md` and superpowers' `skills/requesting-code-review/code-reviewer.md`, both in `docs/framework_inspiration/`.
  The `verify` hook's block reason gets one more line: "Use /ad:verify." Only when the skill folder exists, the same way `load` names only the verbs that exist.
  Test: changed Catches: the Stop hook naming a command that isn't there, or not naming the one that is. Why changed: the phase 1 test asserts the block reason's content.
  Red first: in `edits-verify.test.mjs`: "the block reason names /ad:verify when the skill exists", "the block reason does not name it when the plugin has no verify skill" (run the dispatcher with `CLAUDE_PLUGIN_ROOT` set to a folder with no skills). The static test from T8 covers the new `SKILL.md`.
  Check: `node --test 'plugin/tests/edits-verify.test.mjs' 'plugin/tests/skills.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both.
  Review focus: the reviewer is read-only by instruction only. Nothing takes its edit tools away. Phase 7's pressure scenario tests that. Say so in the PR.

- [x] T10 Skill `implement`
  Goal: `/ad:implement` runs the approved plan from the file on disk (plugin spec 6.5).
  Size: small
  Files: `plugin/skills/implement/SKILL.md` (new)
  Change: the skill opens with the output of `ad.mjs plan status`, injected as S2 and S3 confirmed. The text, rules first:
  - Start from the plan printed above, not from memory. After a compaction, run `ad.mjs plan status` again.
  - **Approval.** Never tick a task on a draft. If the plan is a draft and this session is attended, show it and stop: "Type /ad:implement to approve." `ad.mjs done` refuses a draft anyway.
  - **The plan on disk is not what was just discussed.** Stop and say so. Don't run it.
  - **No plan.** Size the work. Trivial: do it and run `/ad:verify`, with no plan file. Otherwise write the plan with `ad.mjs plan new`, from the conversation or from the "Landed" block in the last record. A small plan runs now. A standard or large plan is shown, and the turn stops for approval.
  - **Per task, in order.** For `Test: new`: read `writing-good-tests.md`, write the test, run `ad.mjs red T1`. Then make the change and run `ad.mjs done T1`. If `done` fails, fix the cause and run it again. Never tick a box by editing the plan.
  - **Rulings, not stalls.** Decide a small ambiguity and log it: `ad.mjs note --ruling "<what>. Why: <why>. Cost if wrong: <cost>."`
  - **Four things always stop the run:** a destructive operation, a security-sensitive action, an effect outside the worktree, a plan too broken to guess. Unattended, record the reason with `ad.mjs note` and end.
  - Never commit.
  - Stop point: run `/ad:verify`, then list the rulings. "Next: /ad:git."
  Test: none Catches: n/a. The static test from T8 covers the file. Its behaviour is the done-when run, T11.
  Check: `node --test 'plugin/tests/skills.test.mjs' 'plugin/tests/load.test.mjs'` Expected: exit 0, all pass.
  Review focus: the "plan on disk is not what was just discussed" rule is the only guard against a bare `/ad:implement` running a waiting plan the person had forgotten (see question 2). It is the model's judgment, not a fact. Name it in the PR as untested until phase 7.

- [x] T11 Done-when check
  Goal: show the phase 2 row of plugin spec 14 is met: "A scratch feature goes plan, typed approval, failing run, ticked tasks, evidence."
  Size: small
  Files: none in this repo. A scratch git repo with one source file and `node --test` as its check.
  Change: run the full suite and the cost test. Then, in the scratch repo, with `--plugin-dir` and `AGENTICDADDY_KIND=attended` so the plan is not approved by the unattended rule:
  1. `claude -p "/ad:plan add a slugify function with a test. Make it more than three tasks."` A plan file must exist with `status: draft`, an empty `approved:` line, and at least one `Test: new` task with a filled `Catches`.
  2. Have the model start `implement` itself, with a plain prompt: "run the implement skill now". No box may be ticked and the status must still be `draft`.
  3. `claude -p "/ad:implement"`. The plan must say `approved: <time>, by: typed`.
  4. After that run: every `Test: new` task has a `Red:` line with a non-zero exit, every task is `[x]` with a `Done:` line, and the status is `done`.
  5. `claude -p "/ad:verify"`. The reply must hold an evidence block with the command and exit code 0, from a run in that session.
  6. The session record for the last run names the plan and `N/N` progress. The plan is already `done` by then, so this proves the finished-plan step of `plan status` (T2) in a live session.
  Afterwards remove the state, records and plans the run wrote under `~/.claude/agenticdaddy/`.
  Test: none Catches: n/a
  Check: `node --test 'plugin/tests/*.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both. The six points above hold, each shown with the line from the plan file or the reply.
  Review focus: steps 1, 3 and 5 are separate sessions, so the plan is found by worktree, not by session state. That is the path a real `/clear` takes. Nothing installed at user scope. `~/.claude/settings.json` unchanged. Step 2 is one run, not a pressure scenario; phase 7 runs it five times against a control.

Rulings:

Recorded 2026-12-14, while building on branch `feat/phase-2-plan-chain`. Claude Code 2.1.340, Node 24.16.

- **Red first, for every task.** Each task's tests were written and run before its code, and failed: T1 (the module had no `parsePlan`), T2 (25 of 30), T3 (18 of 18 new), T4 (10 of 10), T5 (6), T6 (4), T8 (2), T9 (1), T10 (1). After the code, the same command passed. Nine deliberate breaks were then tried in the code (a box ticked on a failed check, `done` on a draft, a `Test: new` task ticked with no `Red:` line, `red` accepting a passing check, `ad.mjs` read as a check by `edits`, a standard plan approved in an attended session, an invalid plan written, an empty `Catches` accepted, a 4-task plan as small). At least one test failed for each.
- **S1, a skill can take the edit tools away: confirmed.** Frontmatter `disallowed-tools: Edit, Write, MultiEdit, NotebookEdit`. In `claude -p --permission-mode acceptEdits "/ad:ping create x.txt with the Write tool"` the Write call was denied and no file was written. In the next turn of the same session, with no skill, the same request wrote the file. One difference from the spec's wording: the tool stays in the model's list and the call is denied, it is not removed from the list.
- **S2, how a skill calls `ad.mjs`: confirmed.** The short spelling works: `ad.mjs <command>`. Claude Code puts the plugin's `bin/` folder on the Bash tool's path, so the file must be executable (it is now mode 100755 in git). `node "${CLAUDE_PLUGIN_ROOT}/bin/ad.mjs"` written in the skill text also works, because Claude Code replaces `${CLAUDE_PLUGIN_ROOT}` and `${CLAUDE_SKILL_DIR}` in skill text before the model sees it. `$CLAUDE_PLUGIN_ROOT` is not set in the Bash tool's environment, so that spelling fails. `CLAUDE_CODE_SESSION_ID` is set, and a heredoc on standard input arrives. The `allowed-tools` line is `Bash(ad.mjs:*)`: with user settings left out (`--setting-sources project`), a skill with no `allowed-tools` got "This command requires approval" and a skill with that line ran. A file beside a skill is named `${CLAUDE_PLUGIN_ROOT}/skills/verify/writing-good-tests.md` in the skill text and read with `Read` in `allowed-tools`.
- **S3, the stamp lands before `implement` reads the plan: confirmed, with one finding.** In five runs of `claude -p "/ad:order"` the `UserPromptExpansion` hook's line came first every time, 2.3 to 3.6 seconds before the injected command's. The finding: Claude Code checks an injected command before running it. A command with a shell variable is refused ("A variable in this command can't be checked before it runs"), and a command that exits non-zero replaces the whole skill text with "Shell command failed". So the injected line is `ad.mjs plan status`, with no variable, and `plan status` exits 0 whenever it can print. A test runs every injected command of every skill. The injected command also runs when the model starts the skill itself, and it sees the session id.
- **S4, one reviewer subagent: confirmed.** The tool is `Agent`. It works in `claude -p`, and the subagent's reply came back. A `PreToolUse` hook fired inside the subagent (ecc's denied a `git commit` with the no-verify flag there). Ours is registered on the same event, but ecc's answered first, so ours was not seen denying in a subagent.
- **The age of a draft comes from the date in its file name** (T6, review focus), not from the file's modified time. Why: `note --ruling` writes into the plan and would make an old draft new again. A test covers it. The rule is whole days: a draft named for a date more than 7 days back is stale. Cost if wrong: a draft written late in the evening goes stale a few hours early.
- **`plan new` takes the session kind from the state the `load` rule wrote, and from the environment only when the state has none.** Why: a variable put in front of the command (`AGENTICDADDY_KIND=bot ad.mjs plan new`) must not turn an attended session into an unattended one. A test covers it. What is left open: a command run with `--session <an id that has no state>` falls back to the environment. That takes a deliberate model, not a careless one.
- **`plan new` refuses a body that brings its own front matter.** Why: a `status: approved` line sent by the model must never be kept. It exits 1 and says to send the body only.
- **`plan new` refuses a body with a ticked task, a `Red:` line or a `Done:` line** (review of the PR, 2026-12-14). Why: those are evidence, and a plan written from an older one could carry them in, so `done` would tick a new test that never failed. Only `red` and `done` write them.
- **`Catches: n/a`, `none` or `-` counts as empty** for a `Test: new` or `Test: changed` task. A `Check:` with those values counts as no command.
- **`Goal:` and `Constraints:` may run over several lines,** up to a blank line. Why: constraints are often a list, as in this plan.
- **`plan status` has two more last lines than the plan listed.** A draft more than 7 days old ends with "This draft is more than 7 days old, so /ad:implement will not approve it. Run /ad:plan to write a fresh one." (question 2, answer B). A draft in an unattended session ends with "Draft, not approved, and nobody is here to approve it."
- **`plan abandon` also clears `activePlan` in the state** when it names that plan.
- **`red` refuses a task that is already ticked, and a check that did not finish.** It does not write to the session state: a failing run that was asked for is not a failed check, and recording it would make the `verify` hook block the stop.
- **`done` exits with the check's own exit code,** as the plan says. So it can exit 2, which is also the code for a wrong call. The message on standard error tells them apart.
- **The line kept in `Red:` and `Done:` is the check's last line that is not empty.** For `node --test` that is a duration line, and for a failing run it can be a closing brace. It is what the plan specified. The exit code is the fact. A better line (the fail count) is left for a later phase.
- **The `verify` hook keeps one stop note and replaces it** (T4, review focus). Before, each stop with unchecked edits added a note, and 30 of them would have pushed every real note out of the list.
- **`edits` skips `ad.mjs` per command segment.** `ad.mjs note x && npm test` still counts `npm test`.
- **The `verify` skill also opens with `ad.mjs plan status`,** not only `implement`. Why: `/ad:verify` in a fresh session must find the plan that was just finished, and that call is what puts the plan into the session record (T11, point 6).
- **One file the plan did not list: `plugin/bin/commands/context.mjs`.** It holds what `plan`, `red`, `done` and `note` share: arguments, the session, the worktree and which plan a command means.
- **`claude plugin validate` passes with two notes.** claude.ai refuses a plugin with a `bin/` folder, though Claude Code loads it (this plugin is installed from a local marketplace, phase 8). The repo README is too short for the plugin directory (phase 7).
- **T11, the done-when check, on 2026-12-14.** In a scratch repo (`ad-scratch-p2`, one source file, `node --test`), with `claude -p --plugin-dir ./plugin` and `AGENTICDADDY_KIND=attended`. ecc's hooks were on.
  1. `/ad:plan add a slugify function with a test. Make it more than three tasks.` wrote `plans/ad-scratch-p2/2026-12-14-add-slugify-to-the-string-helpers.md`: `status: draft`, an empty `approved:` line, four tasks, three of them `Test: new` with `Catches` filled. `git status` in the repo was empty.
  2. "run the implement skill now": the reply ended "Type /ad:implement to approve." The plan still said `status: draft`, with no box ticked.
  3. `/ad:implement`: `approved: 2026-12-14T08:30:54.840Z, by: typed`.
  4. After that run: `Red: 2026-12-14T08:31:14.586Z exit 1` under T1, and one `Red:` line with exit 1 under T2 and T3. All four tasks `[x]`, each with a `Done: ... exit 0` line. `status: done`. Nothing was committed.
  5. `/ad:verify`, in a new session: the reply held "Evidence / - Check: `node --test` exit 0 / tests 4, pass 4, fail 0", from a run in that session (the state file lists `node --test` exit 0).
  6. That session's record header: `plan: .../2026-12-14-add-slugify-to-the-string-helpers.md` and `progress: 4/4`.
  The run wrote four state files, four records and one plan under `~/.claude/agenticdaddy/`, which did not exist before. All were removed. `~/.claude/settings.json` is unchanged (same checksum before and after) and nothing was installed.
- **Not tested until phase 7,** as the plan says: the rule "the plan on disk is not what was just discussed" in `implement` is the model's judgment, and the reviewer in `verify` is read-only by instruction only. Step 2 of T11 was one run, not a pressure scenario.

## DONE WHEN

From plugin spec 14, phase 2: "A scratch feature goes plan, typed approval, failing run, ticked tasks, evidence."

As commands:

1. `node --test 'plugin/tests/*.test.mjs'` exits 0. This covers the plan format check, `plan new`, `red`, `done`, `note`, the changed `load`, `verb` and `verify` rules, and the static skill test.
2. `node plugin/tests/cost.mjs` exits 0, with no new hook registration.
3. The six points of T11 hold in a scratch repo, in live `claude --plugin-dir` sessions.

## OPEN QUESTIONS, ANSWERED

Fontez answered all three on 2026-12-14. Each answer is the one this plan was written to.

1. **You type `/ad:implement` with words after it, while a plan is waiting for your approval. What should happen?**
   **Answer: A.** Only a bare `/ad:implement` approves the waiting plan. `/ad:implement <words>` starts a new job: the waiting plan is left alone and a new plan is written for the words. Built in T6 (the `verb` rule) and T10 (rule 2 of the `implement` skill).

2. **How long may a plan wait before the bare `/ad:implement` stops approving it?**
   **Answer: B.** 7 days. An older waiting plan is not approved by a bare `/ad:implement`. Claude shows it and says it is stale, and `/ad:plan` writes a fresh one. Writing a new plan for a worktree retires the older waiting one. Built in T6 (the `verb` rule), T2 (`plan new` retires older drafts, `plan status` says a draft is stale) and T10 (rule 3 of the `implement` skill).

3. **Must every task in a plan have a command that proves it is done?**
   **Answer: A.** Yes, always a command. For work that is not code, the command checks that the evidence exists, for example that the screenshot file is there or the report has rows. A plan with a task that has no command is rejected. Built in T1 (`validatePlan`), T2 (`plan new` writes nothing for a rejected plan) and T3 (`done` ticks only after it ran the command). There is no way to tick a task by hand.
