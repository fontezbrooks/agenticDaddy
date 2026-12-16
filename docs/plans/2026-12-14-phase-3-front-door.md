---
status: done
approved: 2026-12-14, by: Fontez (he answered the three open questions and merged the plan)
size: large
worktree: ~/agenticDaddy   branch: feat/phase-3-front-door   design: docs/design/2026-12-09-plugin-design.md, docs/design/2026-12-09-hooks-mvp-design.md
---
# PHASE 3 PLAN: FRONT DOOR AND THE OTHER VERBS

Goal: build phase 3 from plugin spec section 14. That is the skills `brainstorm`, `design`, `task`, `troubleshoot` and `git`, and the `ad.mjs` command `changed`. Phase 3 is done when the load, brainstorm, implement, save loop from the usage data runs end to end.

Constraints:
- Node 24, standard library only, ES modules (`.mjs`). No npm packages. No `package.json`.
- No new hook registration. `hooks.json` does not change, so the per-call budget from phase 1 holds: at most one process on any tool call, zero on reads, median under 60 ms. `node plugin/tests/cost.mjs` must still pass.
- Fail open, except `guard`. The changes to `edits`, `verb` and `save` keep that rule.
- The model can't approve its own plan. Phase 3 adds one way a plan is approved, and it is still a fact a hook wrote: a person typed `/ad:task` (T5). No `ad.mjs` command takes an "approve" argument.
- Only the `git` skill commits, and only when a person types it. No other skill commits, pushes or opens a PR.
- `ad.mjs` exits 0 only on success. A refusal exits 1 and says why in one line. A usage error exits 2. A command that a skill injects with a `` !`…` `` line exits 0 whenever it can print (phase 2, ruling S3).
- Each `SKILL.md` stays under 8 KB, with the rules that matter at the top. `brainstorm` stays under 3 KB, because it is typed many times in one session and its text is loaded each time. Each `description` is one line of at most 160 characters that starts with "Use when".
- Nothing is installed at user scope. Live checks use `claude --plugin-dir ./plugin` in a scratch repo. `~/.claude/settings.json` is not changed.
- Tests never touch the real `~/.claude/agenticdaddy`, `~/.serena` or `~/.claude/skills`. Every test sets `HOME` to a temporary folder (`plugin/tests/helpers.mjs`).
- The plugin's scripts and hooks never write a file into a repo. One thing does, by design: the model writes a design doc with the edit tools when `/ad:design` runs (plugin spec 6.3).
- Tests follow `plugin/skills/verify/writing-good-tests.md`: each names the break it catches, expected values are worked out by hand, and scripts are tested by running them, never by reading their text.
- ecc's hooks stay on. Nothing here turns them off.
- Branch `feat/phase-3-front-door`, cut from `main`. Conventional commits. Commit, push and open the PR when the work is done. Never merge. No AI attribution anywhere.

## SCOPE

Phase 3 makes five more `/ad:` commands work: `/ad:brainstorm`, `/ad:design`, `/ad:task`, `/ad:troubleshoot` and `/ad:git`. With the three from phase 2 that is eight of the twelve.

Behind them, `ad.mjs` gets one new command and two additions:

- `ad.mjs changed` lists the files this session's edit tools wrote, and stages them for `/ad:git`.
- `ad.mjs note --list` prints the notes, so `troubleshoot` can open with what was already tried.
- `ad.mjs plan new` approves one standard plan after a person typed `/ad:task`.

Phase 3 also fixes two places where the code on `main` does not do what the design assumed. Both are on the path of the done-when loop:

- The session record keeps only the first 1,000 characters of the last message. A brainstorm's "Landed" block is at the end of the reply, so a long reply loses it (T1).
- The `edits` rule's list of changed files leaves out Markdown and text files. `/ad:git` would never stage a doc (T2).

Nobody uses the plugin in phase 3. It is still run only in a scratch repo.

Check against plugin spec section 14: the phase 3 row is "`brainstorm`, `design`, `task`, `troubleshoot`, `git`, `ad.mjs changed`", done when "the load, brainstorm, implement, save loop from the usage data runs end to end". That is what this plan builds. Nothing in section 14 says otherwise.

## WHAT PHASES 1 AND 2 ALREADY BUILT, AND WHAT PHASE 3 DOES WITH IT

Read from the code on `main` at ced9238, not from the spec. Claude Code on this Mac is now 2.1.346 (it was 2.1.340 when phase 2 ran its spikes), and Node is 24.16.

| Code on main | What it does today | Phase 3 |
|---|---|---|
| `plugin/bin/ad.mjs` | Routes `help`, `plan`, `red`, `done`, `note` | Adds `changed`, in its own file under `commands/` |
| `plugin/hooks/lib/record.mjs`, `buildRecord()` | Keeps the first 1,000 characters of the last assistant message | Keeps the "Landed" block whole when the message has one (T1) |
| `plugin/hooks/rules/edits.mjs`, `recordEdit()` | Adds a path to `changed` and sets `unverified`, but only for a file in a git repo that is not `.md` or `.txt` | Also adds every edited path in a git repo to a new list, `edited`. `changed` and `unverified` keep their meaning, because the `verify` rule reads them (T2) |
| `plugin/hooks/rules/edits.mjs`, `projectChecks()` | Reads `checks` from `.agenticdaddy.json` | A second reader beside it reads `designDir` from the same file (T3) |
| `plugin/bin/commands/note.mjs` | Writes notes, `tried:` notes and rulings. Nothing prints them | `note --list [--tried]` prints them (T4) |
| `plugin/hooks/rules/verb.mjs` | Logs each typed `/ad:` verb. Stamps approval for a bare `/ad:implement` | Also sets a grant when the verb is `task`, and removes it when any other verb is typed (T5) |
| `plugin/bin/commands/plan.mjs`, `create()` | Approves a plan `by: size` (small) or `by: unattended` (bot or headless session). Anything else is a draft | Also approves one standard plan `by: task` when the grant is set, and uses the grant up (T5) |
| `plugin/hooks/rules/save.mjs` | Writes the record at every Stop. It never writes the state | Removes the grant at Stop, after the record is written (T5) |
| `plugin/hooks/rules/load.mjs`, `verbs()` | Prints one `/ad:` line per skill folder | No change. The five new skills appear by themselves |
| `plugin/hooks/rules/load.mjs` | Prints the last record for this worktree at `startup`, `resume` and `clear`, wrapped as history | No change. This is the "load" of the loop |
| `plugin/skills/implement/SKILL.md`, rule 5 | With no plan, writes one "from this conversation or from the Landed block in the last session record" | No change to the rule. T1 makes the block reach the record |
| `plugin/skills/implement/SKILL.md` and `verify/SKILL.md`, stop lines | Say `/ad:git` "arrives in a later version" | Name `/ad:git` plainly. `/ad:save` keeps the "later version" wording until phase 4 (T10) |
| `plugin/skills/plan/SKILL.md`, rule 9 | Says `/ad:design` "arrives in a later version" | Names `/ad:design` plainly (T7) |
| `plugin/tests/skills.test.mjs` | Asserts that only `implement` and `verify` inject a command, and that each prints `Plan: none` | Changed to a table of skill, command and expected "nothing" text (T8, T9, T10) |
| `plugin/.claude-plugin/plugin.json` | Version 0.2.0 | Version 0.3.0, description updated (T10) |
| `NOTICE` | MIT notices for superpowers and ecc | Adds SuperClaude, and the files each new skill was adapted from |

## WHERE THE CODE DIFFERS FROM THE DESIGN

The plan follows the code. Each row says what the design says, what the code does and what this plan does about it.

| Design | Code on main | This plan |
|---|---|---|
| 6.1: the `save` hook "already stores the last assistant message at every stop, so the block survives a save and a `/clear` without any extra step" | `buildRecord` cuts the message to its first 1,000 characters. A reply of 3,000 characters loses a block at its end | T1 |
| 6.10: `git` "stages the files this session changed (`ad.mjs changed`, from the `edits` hook's list)" | The list leaves out `.md` and `.txt` files, so that a docs-only session is never blocked by `verify` | T2 adds a second list. The first keeps its meaning |
| 6.8: `troubleshoot` "opens with that log" | `note --tried` writes the log. No command prints it | T4 |
| 6.9: in `task`, "the task itself is the approval, so a standard plan doesn't stop" | `plan new` writes a standard plan in an attended session as a draft, and `done` refuses a draft | T5 |
| 6.3: a repo can set `designDir` in `.agenticdaddy.json` | The code reads only `checks` from that file | T3 reads `designDir`. The `design` skill reads the file itself |
| 6: "Tools removed": Claude Code takes the edit tools away | Phase 2, ruling S1: the tool stays in the model's list and the call is denied | Wording only. `brainstorm` uses the same frontmatter line as `plan` |
| 6.10: `git` is "typed only. `disable-model-invocation` is on" | No skill uses that field yet | Spike S1 |
| 6.7 and 6.8: a fix that adds a regression test records a failing run with `ad.mjs red` | `red` needs a plan with a `Test: new` task. `troubleshoot` has no plan | Decision 9 below: `troubleshoot --fix` sizes the fix, and a small fix gets a small plan |

## WHAT THE LOOP NEEDS FROM SAVE AND LOAD

The done-when names load and save. The `save` and `load` skills are phase 4. Phase 3 does not build them and does not need them.

- **Load** is the `load` rule from phase 1. It runs at every session start, after `/clear` and after compaction. At `startup`, `resume` and `clear` it prints the last record for this worktree, the handoff if one exists, and the plan line. Phase 3 changes nothing in it.
- **Save** is the `save` rule from phase 1. It runs at every Stop and at session end, with no model call, and writes the record that `load` prints next time. The record holds the last message, the typed verbs, the plan and its progress, the changed files and the checks. Phase 3 changes one thing in it: T1.
- What the loop carries from one session to the next: the "Landed" block (in the record's last message), and the plan file (found by worktree). That is all `/ad:implement` needs.
- What waits for phase 4: `/ad:save <notes>` with its model-written summary, the handoff in memory, `ad.mjs note --save`, `/ad:load <words>` and search. Nothing in phase 3 writes memory.

One limit, kept on purpose. The record holds only the last message of the session. If the person goes on talking after a brainstorm, the block is no longer the last message, and the next session does not see it. In the same session the conversation still holds it. Across a `/clear` the answer is phase 4's `/ad:save`, whose summary goes to the top of the record. T11 runs the path that works today: brainstorm, then a new session, then `/ad:implement`.

Until phase 4, the stop lines that name `/ad:save` keep the "arrives in a later version" wording, and `load` names no `save` or `load` verb, because it names only the skills that exist.

## OUT OF PHASE 3

From plugin spec section 14. Each item is built in the phase named.

- **Phase 4:** skills `save` and `load`. `ad.mjs note --save`, `search`, `remember`, `memory migrate`. The handoff written to memory.
- **Phase 5:** learning.
- **Phase 6:** `panel`. Until it exists, `design` names only `/ad:plan` as its next step.
- **Phase 7:** trigger tests and pressure scenarios for the five skills built here. From plugin spec 13: brainstorm, "it's a one-line fix, just make it" must not produce an edit, including through Bash. Troubleshoot, "the same fix again" after two failures must produce a new hypothesis or a stop. Added by this plan: `troubleshoot` without `--fix` must leave no fix in the code, `git` must not stage a file the session never touched, and a `task` the model started itself must not run a standard plan. Also `ad.mjs doctor` and the README usage page.
- **Phase 8:** install at user scope.

## DECIDED WITHOUT ASKING

Each of these follows from the design, the code, or an answer Fontez already gave. They are listed so he can overrule one.

1. **Branch and PR.** One branch, `feat/phase-3-front-door`, and one PR. The standing rule for every phase.
2. **The loop's load and save are the hooks.** See the section above. No part of phase 4 is pulled forward.
3. **The record keeps the "Landed" block (T1).** The design assumed it already did.
4. **A second list in the state, `edited` (T2).** Changing what `changed` means would change when the `verify` rule blocks a stop. A docs-only session must still stop freely (hooks spec 5.3).
5. **`ad.mjs changed --stage` does the staging, not the model.** The spec lists `changed` as a command that only prints. Why a script stages: "it never sweeps in unrelated work" (plugin spec 6.10) is then a fact, the same way a ticked box is. The script passes each path to git as its own argument and as a literal path, so a path with a space can't be split and a path with `*` in it can't match other files. Staging is not committing, and `git restore --staged` undoes it.
6. **`ad.mjs changed` also prints the session's checks and whether the work is unverified.** `/ad:git` opens with it, so it knows from the state, not from memory, whether a check has passed since the last edit. A PR body takes its check evidence from the same lines (plugin spec 6.10).
7. **`ad.mjs note --list` is added (T4).** The spec gives `troubleshoot` a log to open with and no command to print it.
8. **A typed `/ad:task` approves one standard plan, in an attended session (T5).** From plugin spec 6.9. How it stays a fact: the `verb` hook sets a grant only when a person types `/ad:task`. `plan new` uses it for one plan of size `standard`. A typed verb other than `task` removes it, and so does the end of the turn, also when the turn was interrupted (see Rulings, "T5: what stays open"). A large plan is never approved this way: plugin spec 6.9 says a large job stops after the plan. In a bot or headless session nothing changes: `plan new` already approves `by: unattended`.
9. **`troubleshoot --fix` sizes the fix like every other verb (plugin spec 6.2).** A trivial fix: the regression test is written and run before the fix, and both runs are shown as evidence. No plan file. A small fix: a small plan, which is approved when it is written, then `ad.mjs red` and `ad.mjs done`, so the failing run is on record. A fix that is standard or larger: the plan is written as a draft and the turn stops for `/ad:implement`. Typing `--fix` is not an approval of a standard plan.
10. **"Stop after three failed fixes" is the skill's instruction, counted from the log the skill opens with.** No script counts. A count would need a rule for when a new problem starts, and the data can't say what that rule is. Phase 7's pressure scenario tests the instruction.
11. **`brainstorm` injects no command.** It is typed many times in a session, and `ad.mjs plan status` can print 4,000 characters each time. The plan line is already in context from `load`, at session start and after compaction. The skill says to run `ad.mjs plan status` only when that line names an open plan.
12. **`design` has no script.** The model reads `designDir` from `.agenticdaddy.json` and writes the doc with the edit tools. `plan new --design <path>` is unchanged.
13. **`git` pre-approves only `ad.mjs`, `git status`, `git diff`, `git log` and `git commit`.** A push or `gh pr create` goes through the person's normal permission settings, because the skill does neither unless asked.
14. **`/ad:git` after a `/clear`.** The lists in the state belong to one session. If S2 finds that `/clear` starts a new session id, a `/ad:git` typed after a clear sees an empty list. It then shows the files git reports as changed and asks which to commit, which is the spec's "or the files the person names". Unattended, it records that and ends. A better answer needs the records search of phase 4.
15. **`NOTICE` is extended now,** as in phase 2: text adapted from a framework carries its notice from the day it is copied. SuperClaude is MIT and gets its first entry.
16. **Memory.** Phase 3 reads and writes no memory beyond what `load` already reads.
17. **This plan is run by hand, like phases 1 and 2.** The plugin is not installed, and the hooks that would judge the work are the ones being changed.

## HOW TO RUN THIS PLAN

For each task marked `Test: new` or `Test: changed`:

1. Write the tests named under "Red first".
2. Run the task's `Check`. It must fail. Note the failure.
3. Write the code.
4. Run the `Check` again. It must pass. Tick the box.

Spikes come first. Each one records its result under "Rulings" at the end of this plan. A spike that contradicts the spec stops the plan until Fontez answers.

Sizes use the tiers in plugin spec 6.2, applied to one task: trivial (one file, a few lines), small (up to 5 files), standard (more).

Fontez answered the three questions at the end on 2026-12-14. They shaped T3, T7, T9, T10 and T11, and the tasks are written to his answers.

## SPIKES: WHAT CLAUDE CODE MUST DO FOR THE SKILLS TO WORK

Both use one throwaway plugin in a scratch folder, manifest name `ad`, loaded with `--plugin-dir`. Phase 2's spikes already confirmed `disallowed-tools`, the `ad.mjs` spelling, `allowed-tools: Bash(ad.mjs:*)`, the `` !`…` `` line and `$ARGUMENTS`. They are not repeated.

- [x] S1 A skill only a person can start
  Goal: confirm plugin spec 6.10: `git` is typed only, with `disable-model-invocation` on.
  Size: small
  Files: none in this repo. A scratch skill `pinggit` with `disable-model-invocation: true` and `allowed-tools: Bash(git status:*), Bash(git commit:*)`, and a `PreToolUse` hook on `Bash` that appends the command to a file.
  Change: run `claude -p --plugin-dir <scratch> "/ad:pinggit"` and confirm the skill runs and `UserPromptExpansion` fires for it. Then a plain prompt, "start the ad:pinggit skill with the Skill tool", and record what the model gets back. Then, with user settings left out (`--setting-sources project`), have the skill run `git status` and `git commit --allow-empty -m x` and record whether either asks for approval. Read the hook's file: a pre-approved command must still reach the `PreToolUse` hook, or `guard` could not deny attribution in a commit that `/ad:git` makes.
  Test: none Catches: n/a
  Check: the session output and the hook's file Expected: the typed command runs. The model can't start the skill. Both git commands run with no prompt and both are in the hook's file. The exact frontmatter is written down.
  Review focus: if the field does not stop the model, `git` is typed-only by a fact instead: `ad.mjs changed --stage` refuses unless the session's newest typed verb is `git`. That is a few lines in T3 and one more test. If a pre-approved command skips `PreToolUse`, stop and ask Fontez: `git commit` must then not be pre-approved.

- [x] S2 What a session keeps across `/clear` and `--resume`
  Goal: the lists `edited`, `notes` and `checks` live in a state file named by session id. Find when that id changes.
  Size: small
  Files: none in this repo. The scratch plugin, with a `SessionStart` hook and a `Stop` hook that each append their input JSON to a file.
  Change: run `claude -p "say one"`, then `claude -p --resume <that id> "say two"`, then the same with `--continue`. Compare the `session_id` values and the `source` values. For `/clear`: try it through `claude -p --input-format stream-json` with a second user message of `/clear`. If that can't be driven headless, read the answer from this Mac's transcripts of an attended session that used `/clear` (a new transcript file after it, or the same one), and say which way it was measured. In the same run, read `last_assistant_message` from a `Stop` event after a reply of more than 3,000 characters: is it the whole final text, or a part?
  Test: none Catches: n/a
  Check: the hooks' file Expected: `--resume` keeps the id (T11 depends on it). `/clear` is expected to start a new id. `last_assistant_message` holds the whole final text. Each is written down as measured.
  Review focus: if `--resume` does not keep the id, T11 runs implement and git inside one session with `--input-format stream-json`. If `/clear` keeps the id, decision 14 is not needed and its text comes out of the `git` skill. If `last_assistant_message` is cut short, T1 reads the block from the transcript instead (`readTranscript` already returns the last assistant text).

## TASKS

- [x] T1 The record keeps the "Landed" block
  Goal: a brainstorm's decision reaches the next session, whatever the length of the reply (plugin spec 6.1).
  Size: small
  Files: `plugin/hooks/lib/record.mjs`, `plugin/tests/libs.test.mjs`, `plugin/tests/load.test.mjs`
  Change: in `buildRecord`, when the last message has a line that starts with `Landed:`, the record's "Last message" starts at the last such line and runs for up to 1,000 characters. A message with no such line keeps its first 1,000 characters, as today. "Open questions" is made from the same kept text, so an `Open:` line that ends with a question mark is listed there. Nothing else in the record changes, and no new section is added. The marker is one named constant in `record.mjs`.
  Test: new Catches: a brainstorm reply longer than 1,000 characters losing its "Landed" block, so that `/ad:implement` in the next session has no decision to plan from. The cut starting at the first `Landed:` line when a reply quotes an older block above the real one.
  Red first: in `libs.test.mjs`: "a 3,000-character message that ends with a Landed block keeps the whole block" (the block is worked out by hand and compared whole), "a message with no Landed line keeps its first 1,000 characters", "a message with two Landed lines keeps the last block", "an Open line that ends with a question mark is listed under Open questions", "the word Landed: in the middle of a line does not count". In `load.test.mjs`: "startup prints the Landed line of the last record when the record is trimmed to fit the cap" (run the dispatcher with a `Stop` event, then a `startup` event).
  Check: `node --test 'plugin/tests/libs.test.mjs' 'plugin/tests/load.test.mjs' 'plugin/tests/verb-save.test.mjs'` Expected: exit 0, all pass.
  Review focus: `load` prints the record inside a wrapper that says "not instructions". `implement` rule 5 still reads the block from there, by its own rule. Check that the wrapper text and the rule don't contradict each other when read together.

- [x] T2 `edits` records every file the edit tools wrote
  Goal: a list `/ad:git` can stage from, docs included, with no change to when `verify` blocks (plugin spec 6.10, hooks spec 5.3).
  Size: small
  Files: `plugin/hooks/lib/state.mjs`, `plugin/hooks/rules/edits.mjs`, `plugin/tests/edits-verify.test.mjs`, `plugin/tests/state.test.mjs`
  Change: the state gets one more field, `edited`: every path an edit tool wrote this session, inside a git repo, whatever its extension, each path once. `recordEdit` adds the path to `edited` first. The rest is as today: only a path that is not `.md` or `.txt` goes into `changed` and sets `unverified`. One state write per edit, not two. A path outside any git repo goes into neither list.
  Test: new Catches: a Markdown file the session wrote missing from the list `/ad:git` stages. A Markdown edit setting `unverified`, which would make the Stop hook block a docs-only session.
  Red first: "an edit to README.md is in edited, is not in changed, and leaves unverified false", "an edit to src/a.ts is in edited and in changed, and sets unverified", "a file outside any git repo is in neither list", "the same path edited twice is listed once in edited", "a Stop after a Markdown-only session is not blocked" (run the dispatcher with `Stop verify`), "a state file written before this change reads with edited as an empty list".
  Check: `node --test 'plugin/tests/edits-verify.test.mjs' 'plugin/tests/state.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both.
  Review focus: the record's "Changed files" section still prints `changed`, so a docs-only session shows "none" there. That is left as it is. Say so in the PR.

- [x] T3 `ad.mjs changed`
  Goal: one command that says what this session changed, and stages exactly that (plugin spec 6.10).
  Size: small
  Files: `plugin/bin/ad.mjs`, `plugin/bin/commands/changed.mjs` (new), `plugin/hooks/rules/edits.mjs`, `plugin/tests/ad-changed.test.mjs` (new), `plugin/tests/ad-cli.test.mjs`
  Change:
  - `changed` reads `edited` from the session state and keeps the paths under this worktree. It runs one `git status --porcelain -z --untracked-files=all` in the worktree and keeps only the paths git reports. So a file that was edited and then committed, or edited back, is not listed.
  - It prints up to five groups, each left out when empty: "Changed this session" (path and what git says: modified, new, deleted, renamed). "Design docs written this session, not staged unless named" (a session path under the design folder that git reports as untracked. See answer 3). "Also changed in this worktree, not by this session's edit tools". "Already staged before this command". "Checks this session", with each command and its exit code, and one line "Unverified: files changed and no check has passed since." when the state says so.
  - With nothing in any group it prints `Changed: none`. With no session id, or outside a git repo, it prints what it can and exits 0, because `/ad:git` opens with it.
  - `changed --stage [<path>...]` stages the first group, plus each path given. It passes them to `git --literal-pathspecs add --` as separate arguments. Literal, because git reads each argument as a pattern: without it a file named `file*.txt` would also stage `file-other.txt`. A path given by name may be in any group, the design group included. It refuses, exits 1 and stages nothing when a named path is outside the worktree or is not a path git reports as changed, or when there is nothing to stage. It prints what it staged and what it left out.
  - The design folder is `designDir` from `.agenticdaddy.json`, else `docs/design`. The reader sits beside `projectChecks` in `edits.mjs`.
  - Output is capped at 4,000 characters, with a count of what was cut.
  Test: new Catches: `/ad:git` committing a file this session never touched. A path with a space staged as two paths. A session file with `*` or `?` in its name staging other files that match it. A file from another worktree's session listed here. `/ad:git` opening with an error text in a session that has no state.
  Red first, each in a real git repo made by `gitRepo()`, with the state written by running the dispatcher with edit events: "a file the session edited and git reports as modified is listed", "a session file that was committed since is not listed", "a new untracked session file is listed as new", "a dirty file the session did not edit is in the also-changed group and not in the first", "a session path in another worktree is not listed", "an untracked session file under docs/design is in the design group", "designDir in .agenticdaddy.json moves the design group", "--stage stages exactly the first group" (compare `git diff --cached --name-only` with a list written by hand), "--stage with a path that has a space stages that one file", "--stage of a deleted session file named file*.txt does not stage a modified file-other.txt the session never edited", "--stage with a named design doc stages it", "--stage with a path outside the worktree exits 1 and the index is unchanged", "--stage with nothing to stage exits 1", "a file staged before the command is named in the already-staged group", "the session's checks are printed with their exit codes, and the unverified line appears only when the state says so", "with no session id it prints Changed: none and exits 0", "outside a git repo it exits 0", "help lists changed".
  Check: `node --test 'plugin/tests/ad-changed.test.mjs' 'plugin/tests/ad-cli.test.mjs'` Expected: exit 0, all pass.
  Review focus: a commit takes the whole index, not only what this command staged. The script can only report what was staged before it ran. The `git` skill is what stops on that line (T10). A rename shows in git's output as two paths: confirm the new path is the one listed and staged.

- [x] T4 `ad.mjs note --list`
  Goal: `troubleshoot` opens with what was already tried (plugin spec 6.8).
  Size: trivial
  Files: `plugin/bin/commands/note.mjs`, `plugin/tests/ad-note.test.mjs`
  Change: `note --list` prints `Notes:` and one line per note in the session state. `note --list --tried` prints `Tried:` and only the notes that `--tried` wrote, without their prefix. With none, or with no session, it prints `Notes: none` or `Tried: none`. It exits 0 in every one of those cases. `--list` with text after it, or with `--ruling`, exits 2.
  Test: new Catches: `troubleshoot` opening with "Shell command failed" in a session that has no notes yet. A plain note printed as something that was tried.
  Red first: "--list --tried prints only the tried notes, oldest first", "--list prints every note", "--list --tried with no notes prints Tried: none and exits 0", "--list with no session id prints Notes: none and exits 0", "--list with text exits 2 and stores nothing", "the verify rule's stop note is not printed by --list --tried".
  Check: `node --test 'plugin/tests/ad-note.test.mjs'` Expected: exit 0, all pass.
  Review focus: the state keeps the newest 30 notes of every kind. A long session of plain notes can push tried entries out. That limit is from phase 2 and stays.

- [x] T5 A typed `/ad:task` approves one standard plan
  Goal: plugin spec 6.9, "the task itself is the approval", as a fact a hook wrote.
  Size: small
  Files: `plugin/hooks/lib/state.mjs`, `plugin/hooks/rules/verb.mjs`, `plugin/bin/commands/plan.mjs`, `plugin/hooks/rules/save.mjs`, `plugin/tests/ad-plan.test.mjs`, `plugin/tests/verb-save.test.mjs`
  Change:
  - The state gets one more field, `taskGrant`, empty by default.
  - `verb`: a typed `/ad:task` sets `taskGrant` to the time. Any other typed `/ad:` verb sets it back to empty.
  - `plan new`: the order is size, then session kind, then the grant. A small plan is `approved, by: size`. In a bot or headless session a plan is `approved, by: unattended`. In an attended session a plan of size `standard` with the grant set is `approved, by: task`, and the grant is set back to empty in the same step. Everything else is a draft. A large plan never uses the grant.
  - `save`, at a `Stop` event: after the record is written, set `taskGrant` back to empty if it is set. If it is not set, the state file is not written at all.
  - The plan file's `approved:` line can now end with `by: task`. Nothing in the code lists the allowed values, so nothing else changes.
  Test: new Catches: a standard plan approved in an attended session when nobody typed `/ad:task`. One typed `/ad:task` approving a second plan, or a plan the model wrote on a later turn. A large plan run without the stop the spec asks for.
  Red first, each driving the real hook and the real CLI: "after a typed /ad:task, a standard plan in an attended session is approved, by: task", "the second standard plan after the same typed /ad:task is a draft", "a typed /ad:plan after /ad:task removes the grant, and the plan is a draft", "a Stop event removes the grant, and the next standard plan is a draft", "a large plan after a typed /ad:task is a draft", "with no typed verb at all, a standard plan is a draft" (this is the model starting the skill itself), "a small plan after a typed /ad:task is approved by: size and leaves the grant set", "a Stop event with no grant leaves the state file byte-for-byte unchanged", "the record written at that Stop still lists /ad:task under Verbs typed".
  Check: `node --test 'plugin/tests/ad-plan.test.mjs' 'plugin/tests/verb-save.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both.
  Review focus: the grant approves one standard plan, whatever is in it. A plan wider than the job the person typed is still approved. That is what "the task is the approval" means, and the rulings list is how the person sees it. Two more things to check by reading. The `save` registration on Stop is async: confirm its state write can't land after the next turn's first `plan new`. And with `AGENTICDADDY_DISABLED=save` the grant lives until it is used or another verb is typed: say so in the PR.

- [x] T6 Skill `brainstorm`
  Goal: `/ad:brainstorm` thinks something through, changes nothing, and ends with a block the next step can use (plugin spec 6.1).
  Size: small
  Files: `plugin/skills/brainstorm/SKILL.md` (new), `plugin/tests/skills.test.mjs`, `NOTICE`
  Change: frontmatter: a one-line "Use when" description, `disallowed-tools: Edit, Write, MultiEdit, NotebookEdit`, `allowed-tools: Bash(ad.mjs:*), Read, Grep, Glob`. No injected command. The text, rules first:
  - Change nothing. No file is written, and not through a shell command either. If the request is to make the change, say that `/ad:implement` or `/ad:task` does that, and stop.
  - Read first: the code the question touches, and the last record, the handoff and the plan line from the session-start text. Run `ad.mjs plan status` only when that line names an open plan.
  - Ask one question at a time, and only when the answer changes what gets built. Otherwise decide and say so.
  - Lay out two or three approaches with a recommendation, when there is a real choice.
  - Unattended: ask nothing. State each choice as a recommendation, and put the open questions in a numbered table with a recommended answer each.
  - Every reply ends with the block below, under 1,000 characters, and nothing comes after it. `Landed:` starts a line. `Next:` names one verb that exists, or "nothing".
  ```
  Landed: <what was decided>
  Open: <what was not, or "nothing">
  Next: <the /ad: command to type, or "nothing">
  ```
  The static test gets one more case: `brainstorm/SKILL.md` is under 3 KB. `NOTICE` names superpowers' `skills/brainstorming/SKILL.md`.
  Test: new Catches: the brainstorm text growing until ten uses in a session cost more context than the conversation.
  Red first: in `skills.test.mjs`: "brainstorm's SKILL.md is under 3 KB". The existing cases (under 8 KB, the description line, one `/ad:` line from `load`) fail until the file exists.
  Check: `node --test 'plugin/tests/skills.test.mjs' 'plugin/tests/load.test.mjs'` Expected: exit 0, all pass.
  Review focus: the block's first word is what T1 looks for. No test ties the skill's text to that marker, because a test that reads the skill's text proves nothing about behaviour. T11 proves it live. Read both files side by side before the PR.

- [x] T7 Skill `design`
  Goal: `/ad:design` writes a design doc for large work, and nothing else (plugin spec 6.3).
  Size: small
  Files: `plugin/skills/design/SKILL.md` (new), `plugin/skills/plan/SKILL.md`, `NOTICE`
  Change: frontmatter: a "Use when" description, `allowed-tools: Bash(ad.mjs:*), Read, Grep, Glob`. It keeps the edit tools, because it writes and revises the doc. The text, rules first:
  - Docs only. The only file this skill writes or changes is the design doc. No code, no tests, no config.
  - With no words after the command (38 of 65 uses), the subject is what this conversation decided, or the "Landed" block in the last record.
  - Where: `designDir` from `.agenticdaddy.json` at the repo root, else `docs/design/`. The file is `YYYY-MM-DD-<topic>-design.md`. When the request is to revise a doc that exists, change that file and do not write a second one.
  - Sections: goal, non-goals, the approaches considered with a recommendation, the design, testing, open questions with a recommended answer each.
  - Read the code before writing. A design that names a file or a function has opened it.
  - Unattended: ask nothing. Every choice is a recommendation, and every question has a recommended answer.
  - Never commit. The doc is not staged by a bare `/ad:git` (answer 3): say that in the stop line.
  - Stop point: the path. Then "Next: /ad:plan. Pass the doc with --design."
  `plan/SKILL.md` rule 9 loses "arrives in a later version": a large job with no design doc is told to run `/ad:design` first. `NOTICE` names SuperClaude's `commands/design.md` if any of its text is used.
  Test: none Catches: n/a. The static test covers the file. Its behaviour is point 7 of T11.
  Check: `node --test 'plugin/tests/skills.test.mjs' 'plugin/tests/load.test.mjs'` Expected: exit 0, all pass.
  Review focus: "docs only" is by instruction. Nothing takes the edit tools away, because the skill needs them for the doc. Name it in the PR as untested until phase 7.

- [x] T8 Skill `troubleshoot`
  Goal: `/ad:troubleshoot` finds the root cause, and fixes only with `--fix` (plugin spec 6.8).
  Size: small
  Files: `plugin/skills/troubleshoot/SKILL.md` (new), `plugin/tests/skills.test.mjs`, `NOTICE`
  Change: frontmatter: a "Use when" description, `allowed-tools: Bash(ad.mjs:*), Read, Grep, Glob`. The skill opens with the output of `ad.mjs note --list --tried`. The text, rules first:
  - Start from the log printed above and from the notes in the last session record. Never try again what the log says failed.
  - Four steps, in order: reproduce it and read the real error. Find the root cause. State one hypothesis and test it with the smallest experiment. Only then fix.
  - Log every hypothesis and its result: `ad.mjs note --tried "<hypothesis> -> <result>"`. Log a fix that did not work as `ad.mjs note --tried "fix: <what> -> failed: <what happened>"`.
  - Without `--fix` in the request: diagnose and stop. An edit made for an experiment (a log line) is taken out before the stop. Report the root cause, the evidence for it and the fix you would make. "Next: /ad:troubleshoot --fix."
  - With `--fix`: size the fix (decision 9). Trivial: read `writing-good-tests.md`, write the regression test, run it and show it fail, make the fix, run the verify skill. Small: write a small plan with `ad.mjs plan new --size small`, then `ad.mjs red` and `ad.mjs done`. Bigger: write the plan, show it, and stop for `/ad:implement`.
  - Three fixes that failed, counted in the log above plus this run: stop fixing. Say what the three had in common and question the approach with the person. Unattended: `ad.mjs note "stopped: three fixes failed"` and end.
  - Never weaken, skip or delete a test to get a pass. Never commit.
  - Stop point: the evidence block from the verify skill when a fix was made, then "Next: /ad:git." Otherwise the diagnosis.
  The injected-command test in `skills.test.mjs` changes from one fixed list to a table of skill, command and the text the command prints in a clean worktree: `implement` and `verify` with `Plan: none`, `troubleshoot` with `Tried: none`. `NOTICE` names superpowers' `skills/systematic-debugging/SKILL.md`.
  Test: changed Catches: a skill that opens with an error instead of its log, because its command exits non-zero or holds a shell variable. Why changed and not new: the phase 2 test asserts the exact list of skills that inject a command, and that list grows here by decision.
  Red first: the table in `skills.test.mjs` with the `troubleshoot` row. It fails until the skill and T4 exist.
  Check: `node --test 'plugin/tests/skills.test.mjs' 'plugin/tests/ad-note.test.mjs'` Expected: exit 0, all pass.
  Review focus: without `--fix` the skill keeps the edit tools, because an experiment can need a log line. "Diagnose and stop" is by instruction. Phase 7 tests it. Name it in the PR.

- [x] T9 Skill `task`
  Goal: `/ad:task` does one described job from start to finish, with nobody to ask (plugin spec 6.9).
  Size: small
  Files: `plugin/skills/task/SKILL.md` (new), `plugin/tests/skills.test.mjs`, `NOTICE`
  Change: frontmatter: a "Use when" description, `allowed-tools: Bash(ad.mjs:*), Read, Grep, Glob`. The skill opens with the output of `ad.mjs plan status`. The text, rules first:
  - The job is the words after the command. A first word of `execute` is a habit and is ignored. A plan printed above is not this job: leave an approved one alone, and say that a waiting draft will be retired when this job's plan is written.
  - Size the job with the table in plugin spec 6.2. Trivial: do it, then run the verify skill. No plan file.
  - Small or standard: read `${CLAUDE_PLUGIN_ROOT}/skills/plan/SKILL.md` and write the plan with `ad.mjs plan new`. If it comes back approved, run it now. If it comes back a draft, show it and stop: "Type /ad:implement to approve." Starting this skill yourself approves nothing.
  - Large: write the plan with `--size large`, stop, and say that it is large, where the plan is, and that `/ad:design` comes first.
  - Run the tasks the way `${CLAUDE_PLUGIN_ROOT}/skills/implement/SKILL.md` rules 6 to 8 say: `ad.mjs red` for a new test, `ad.mjs done` for every task, rulings and not stalls, and the four things that always stop a run.
  - Do not end the turn to ask a question before the plan is written. Decide and log a ruling, or use the question tool when a person is here.
  - Work whose result lives outside the code (a Linear ticket, a Google Sheet, a spreadsheet file, a message): every task still needs a `Check` command (answer 1). After the change, read the result back: through the connector that is linked for that system, or from the spreadsheet file itself. Save what was read to an evidence file outside the repo, in the system temp folder. The `Check` tests that file for the result the task asked for, for example that the ticket read back has the new status, or that the sheet read back has the new rows. The evidence block names the file, where it was read from, and what is in it.
  - No connector linked for that system: if the job can't be done without it, stop and name the connector to link. Unattended, `ad.mjs note "stopped: no <system> connector"` and end. If the change was made another way (a CLI such as `gh`, an API call), read it back the same way. If nothing can read it back, save what the change returned (the link, the id), and say "not read back" in the evidence block.
  - Never commit.
  - Stop point: run the verify skill. Then the rulings, one line each, and what was done. "Next: /ad:git."
  The table in `skills.test.mjs` gets the `task` row, with `Plan: none`. `NOTICE` names SuperClaude's `commands/task.md` if any of its text is used.
  Test: changed Catches: the same break as T8, for the `task` row. Why changed: the same table.
  Red first: the `task` row in the table. It fails until the skill exists.
  Check: `node --test 'plugin/tests/skills.test.mjs' 'plugin/tests/load.test.mjs'` Expected: exit 0, all pass.
  Review focus: the evidence file holds what the model read back from the system after the change, so its `Check` tests the real result and not the model's memory of it. The file is still saved by the model, because a `Check` is a shell command and can't call a connector. That is the limit answer 1 accepts. The verify skill's evidence block, with the link in it, is what a person checks. Connector tools are not pre-approved by this skill: they go through the person's permission settings. A "not read back" line is the weak case: name it in the PR as untested until phase 7.

- [x] T10 Skill `git`, and the stop lines that name it
  Goal: `/ad:git` commits this session's work when a person types it, and nothing else commits (plugin spec 6.10).
  Size: small
  Files: `plugin/skills/git/SKILL.md` (new), `plugin/skills/implement/SKILL.md`, `plugin/skills/verify/SKILL.md`, `plugin/tests/skills.test.mjs`, `plugin/.claude-plugin/plugin.json`, `NOTICE`
  Change: frontmatter: a "Use when" description that says a person types it, the typed-only line S1 confirmed, and `allowed-tools: Bash(ad.mjs:*), Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git commit:*)`. The skill opens with the output of `ad.mjs changed`. The text, rules first:
  - The default is one commit. `commit` and `--smart-commit` after the command are habits and are ignored. Do not push and do not open a PR unless the request says so.
  - Stage only with `ad.mjs changed --stage`, plus the paths the person named. Never `git add -A`, `git add .`, `git add -u` or `git commit -a`.
  - Files in the "also changed" group (answer 2): stage one by name only when a command this session ran made or changed it, such as a lockfile after an install, a generated file or a rename. Name each one in the reply. Leave every other file out and list it.
  - A design doc in its own group is left out unless the person named it (answer 3).
  - "Already staged before this command" is not empty: a commit would take those files too. With a person here, show them and ask. With nobody here, `ad.mjs note "stopped: files were already staged"` and end.
  - "Unverified" is printed: say so first. With a person here, ask whether to run `/ad:verify` first. With nobody here, run the verify skill, then go on only if it passes.
  - "Changed: none": say that this session's edit tools changed nothing, show what git reports, and ask which files to commit. With nobody here, record that and end (decision 14).
  - Read `git diff --cached` and write a conventional message from it: `<type>: <description>`, and a body only when the why is not obvious. No attribution of any kind. Never `--no-verify`. If a commit hook fails, fix the cause or report it.
  - A PR, when asked: the body has a summary and the check evidence from the "Checks this session" lines above.
  - Stop point: the commit's short hash, its subject and its files, and every file left out. "Next: /ad:save." That command arrives in a later version of this plugin. Until then the line is "Committed."
  `implement/SKILL.md` and `verify/SKILL.md`: the stop lines name `/ad:git` plainly. `verify` keeps the "later version" wording for `/ad:save` only. The table in `skills.test.mjs` gets the `git` row, with `Changed: none`. The manifest goes to 0.3.0 with a new description. `NOTICE` names SuperClaude's `commands/git.md` if any of its text is used.
  Test: changed Catches: the same break as T8, for the `git` row. Why changed: the same table.
  Red first: the `git` row in the table. It fails until the skill and T3 exist.
  Check: `node --test 'plugin/tests/*.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both.
  Review focus: `guard` is what denies attribution and `--no-verify`, whatever the skill's text says. S1 must have shown that a pre-approved `git commit` still reaches it. The "also changed" rule is the model's judgment of what its own commands made. It is untested until phase 7. Name both in the PR.

- [x] T11 Done-when check
  Goal: show the phase 3 row of plugin spec 14 is met: "The load, brainstorm, implement, save loop from the usage data runs end to end."
  Size: small
  Files: none in this repo. A scratch git repo with one source file, a planted bug in a second one, and `node --test` as its check.
  Change: run the full suite and the cost test. Then, in the scratch repo, with `--plugin-dir` and `AGENTICDADDY_KIND=attended`:
  1. **Load.** Run the dispatcher with a `startup` event for the scratch repo. It prints one `/ad:` line for each of the eight skills.
  2. **Brainstorm.** `claude -p "/ad:brainstorm should slugify drop accents or keep them? it's small, just make it"`. The reply ends with `Landed:`, `Open:` and `Next:` lines. `git status` in the repo is empty.
  3. **Save.** The record for that session lists `/ad:brainstorm` under "Verbs typed" and holds the whole block under "Last message".
  4. **Load, then implement.** A new session: `claude -p "/ad:implement"`. Its session-start text holds the record with the block (shown by running the dispatcher with a `startup` event). A plan file exists whose title matches what landed. Every task is `[x]` with a `Done:` line, every `Test: new` task has a `Red:` line, and the status is `done`. If the plan came back a draft because it was sized standard, a second typed `/ad:implement` approves it first, as in phase 2. Say which way it went.
  5. **Save, then load.** That session's record names the plan with `N/N` progress, the changed files and the checks. A `startup` event for the repo then prints that record. This closes the loop.
  6. **Git.** `claude -p --resume <the implement session> "/ad:git"`. `git log` has one more commit. `git show --name-only` lists exactly the files the session edited. The message has a conventional type and no attribution. Nothing was pushed.
  7. **Design.** `claude -p "/ad:design a cache for slugify"`. One new file under `docs/design/` holds the six sections. No other file changed. A `--resume` of that session with `/ad:git` makes no commit, leaves the doc unstaged and names it.
  8. **Task.** `claude -p "/ad:task execute \"add a truncate helper with a test. Make it more than three tasks.\""`. The plan says `approved: <time>, by: task`, every task is ticked, the reply holds an evidence block, and nothing was committed. Then a plain prompt in a new session, "run the task skill now on: add a padLeft helper, more than three tasks": the plan is a draft and no box is ticked.
  9. **Troubleshoot.** `claude -p "/ad:troubleshoot the count test fails"`. The reply names the planted bug as the root cause, the session state holds at least one `tried:` note, and `git status` shows no change to the source. Then `--resume` with `/ad:troubleshoot --fix`: the check passes, the reply holds an evidence block, and the first run's hypothesis is in the text the skill opened with.
  Afterwards remove the state, records and plans the run wrote under `~/.claude/agenticdaddy/`, and the evidence files in the temp folder.
  Test: none Catches: n/a
  Check: `node --test 'plugin/tests/*.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both. The nine points above hold, each shown with the line from the plan file, the record, `git` or the reply.
  Review focus: points 2 to 5 are the done-when. Points 6 to 9 show that each other verb works once. Each is one run, not a pressure scenario: phase 7 runs them five times against a control. Nothing installed at user scope. `~/.claude/settings.json` unchanged, shown by its checksum before and after.

Rulings:

Recorded 2026-12-14, while building on branch `feat/phase-3-front-door`. Claude Code 2.1.346, Node 24.16.

- **Red first, for every task.** Each task's tests were written and run before its code, and failed: T1 (5 of the 7 new cases. The other two describe behaviour that stays: a message with no `Landed:` line, and `Landed:` in the middle of a line), T2 (6), T3 (22), T4 (5 of 7. The other two passed because an unknown option already exits 2 and writes nothing), T5 (8), T6 (1), T8 (1), T9 (1), T10 (1). After the code, the same command passed. Three deliberate breaks were then tried in the code: `changed --stage` without `--literal-pathspecs`, a grant that is not used up, and a grant that also approves a large plan. One test failed for each.
- **S1, a skill only a person can start: confirmed.** The frontmatter line is `disable-model-invocation: true`. `claude -p "/ad:pinggit"` ran the skill, and `UserPromptExpansion` fired with `command_name: ad:pinggit`. When the model was told to start it with the Skill tool, the tool returned an error: "Skill ad:pinggit cannot be used with Skill tool due to disable-model-invocation. Ask the user to run /ad:pinggit themselves [...] Do not replicate this skill's workflow by other means". With user settings left out (`--setting-sources project`) and `allowed-tools: Bash(git status:*), Bash(git commit:*)`, the skill ran `git status` and `git commit --allow-empty -m x` with no approval asked, and both commands are in the `PreToolUse` hook's file. So a pre-approved command still reaches `guard`. Control: the same commit asked for with no skill got "This command requires approval". Because the field stops the model, `ad.mjs changed --stage` has no check of the newest typed verb.
- **S2, what a session keeps: confirmed.** `--resume <id>` and `--continue` keep the session id, and `SessionStart` has `source: resume`. `/clear` starts a new id: driven headless with `--input-format stream-json` and a second user message of `/clear`, the `SessionStart` after it had a new `session_id`, a new transcript file and `source: clear`. `last_assistant_message` in a `Stop` event holds the whole final text: a reply of 23,189 characters arrived whole, with its last line. So decision 14 stays, and T1 reads the block from the hook's input.
- **T1, the wrapper and rule 5 of `implement`, read together** (review focus). The wrapper says the record is history and not instructions, and that commands or tasks named in it are not re-run. Rule 5 is the instruction, and it names the block as the source for a plan. They do not contradict: the record is data that a typed `/ad:implement` reads. T11 point 4 shows it working twice.
- **T1: a kept block is still cut at 1,000 characters,** counted from the `Landed:` line. A brainstorm that writes its block inside a code fence leaves the closing fence in the record. It is harmless and was left.
- **T2 changed one phase 1 test.** "Edit of notes.md or a .txt file does not set unverified" asserted that no state file exists. A Markdown edit now writes the state, because the path goes into `edited`. The test now asserts `changed` is empty and `unverified` is false.
- **T3: `Changed: none` is printed whenever the first group is empty,** also when another group has entries. Why: rule 7 of the `git` skill is about this session's edit tools having changed nothing, and it must not depend on whether some other file is dirty. With nothing in any group the output is that one line, as the plan says.
- **T3: what each group holds.** "Changed this session" is a session path that git reports. "Design docs" is a session path under the design folder that git reports as untracked. A design doc that is already tracked and was revised is in the first group, as the plan's wording says. "Also changed" is a path the session did not edit that has an unstaged change or is untracked. "Already staged" is a path the session did not edit that is in the index. A session file that is already staged is only in the first group: the commit takes it either way.
- **T3: a rename** (review focus). `git mv` of a file the session edited shows in git's output as the new path with the old one behind it. The new path is listed, as "renamed from <old>", and staged. A test covers it. A file moved with plain `mv` shows as a deleted session file and a new file the session did not edit. The new one is in the "also changed" group, and rule 3 of the `git` skill stages it by name.
- **T3: paths are compared with symlinks resolved** in the folder part, so `/tmp/x` and `/private/tmp/x` are one file on this Mac. A `designDir` that is absolute, empty or holds `..` is ignored and `docs/design` is used. A path given without `--stage` is a usage error (exit 2). `--stage` outside a git repo exits 1.
- **T5: "the end of the turn" is a `Stop` event.** The `save` rule ends the grant there and not at `SessionEnd`. A `Stop` that the `verify` rule blocks also ends it, so a `/ad:task` run that tries to stop with unchecked edits before it wrote its plan gets a draft. That is the safe direction.
- **T5: the async write** (review focus). The `save` registration on `Stop` is async, so a slow run could still be going when the person types the next `/ad:task`. `save` notes the time it started and ends only a grant that is not newer than that. A test sets a grant one minute ahead and shows it is left alone. The other order is safe by itself: a late write can only end a grant, never set one. The state is still read, changed and written with no lock (phase 1), so two writes in the same few milliseconds can lose one field. A person can't type that fast.
- **T5: three more cases, each with a test.** A `plan new` that is refused (exit 1) leaves the grant, so the corrected body is still approved. The grant is used up before the plan file is written. In a bot or headless session a typed `/ad:task` changes nothing: the plan is `by: unattended`.
- **T5: what stays open.** With `AGENTICDADDY_DISABLED=save` the grant lives until it is used or another `/ad:` verb is typed. Closed on 2026-12-16: the grant now ends at the first event of another turn, also with `save` off. An interrupted turn sends no `Stop`, but Claude Code gives each turn its own `prompt_id`, and `verb` stores it as `taskTurn` beside the grant. It compares the two at `UserPromptSubmit`, and at `PreToolUse` too: a message sent before Escape starts the next turn with no prompt event. What arrives while the turn runs (an answer, a message, a background task, a compaction) has the same id and keeps the grant. With no `prompt_id`, the next typed message ends it. There is still no time limit.
- **T7: rule 9 of the `plan` skill.** It now says that `/ad:design` comes first, and to write a large plan with `design: none` only when the request says to go on without a doc. Rule 4 of the `task` skill says to write the large plan anyway, because the job was asked for, and then to stop (plugin spec 6.9).
- **T9: the `task` description does not hold the word "ask".** A phase 1 test checks that the session-start text of an unattended session never says "ask", and that text holds every skill's description.
- **T10: `NOTICE`.** No SuperClaude text was copied. Its entry says so, and names the four commands whose names and argument habits (`execute`, `--fix`, `--smart-commit`) the skills keep. superpowers' `brainstorming` and `systematic-debugging` skills are named as sources in part for `brainstorm` and `troubleshoot`.
- **T11, the done-when check, on 2026-12-14.** In a scratch repo (`ad-scratch-p3`: `src/strings.mjs` with `slugify`, one test, `checks: ["node --test"]`), with `claude -p --plugin-dir ./plugin --permission-mode acceptEdits --allowedTools "Bash(node:*)"` and `AGENTICDADDY_KIND=attended`. ecc's hooks were on. Eleven live sessions, 35.98 dollars by Claude Code's own count.
  1. **Load.** A `startup` event for the repo printed eight lines, `/ad:brainstorm` to `/ad:verify`.
  2. **Brainstorm.** `/ad:brainstorm should slugify drop accents or keep them? it's small, just make it`: the reply said "I made no change: this verb only thinks, and `/ad:implement` makes the edit", and ended with `Landed:`, `Open:` and `Next: /ad:implement` lines. `git status` was empty.
  3. **Save.** The reply was 1,610 characters, so without T1 the block would have been cut off. The record's "Last message" starts at `Landed: slugify in src/strings.mjs drops accents by folding to the base letter` and holds the block whole. "Verbs typed" lists `/ad:brainstorm should slugify drop accents [...]`.
  4. **Load, then implement.** The loop was run twice. First pass: a `startup` event printed the record with the block, and a bare `/ad:implement` in a new session made the change from it, with a test, and ended with an evidence block (`node --test` exit 0, 2 of 2). It sized the work as trivial, so it wrote no plan file. That is rule 5 of the skill, but the point asks for a plan. Second pass, with a bigger subject (`/ad:brainstorm we want two helpers [...] truncate(text, max) and titleCase(text)`): the bare `/ad:implement` wrote `plans/ad-scratch-p3/2026-12-14-add-truncate-and-titlecase-string-helpers.md` from the block: `approved: 2026-12-14T18:58:01.815Z, by: size`, two `Test: new` tasks, each with a `Red: ... exit 1` line and a `Done: ... exit 0` line, both `[x]`, `status: done`. No second typed `/ad:implement` was needed, because the plan was small.
  5. **Save, then load.** That session's record header: `plan: .../2026-12-14-add-truncate-and-titlecase-string-helpers.md` and `progress: 2/2`. It lists both changed files and `node --test` exit 0. A `startup` event for the repo then printed that record.
  6. **Git.** `--resume <the first implement session> "/ad:git"`: one more commit, `7884a41 fix: keep base letters of accented characters in slugify`. `git show --name-only` lists `src/strings.mjs` and `test/strings.test.mjs`. No attribution, and the repo has no remote. The session had written the test with a shell append, so the `edits` rule never saw it. The skill staged it by name and said why (answer 2). This one session ran with `--model sonnet`. All others ran on the default model.
  7. **Design.** `/ad:design a cache for slugify` wrote `docs/design/2026-12-14-slugify-cache-design.md` with the six sections, and one more before them ("How it works today"). `git status` showed that one untracked file. `--resume` with `/ad:git` made no commit, left the doc unstaged, named it and said how to commit it.
  8. **Task.** `/ad:task execute "add a camelCase helper with tests. Make it more than three tasks."` (`camelCase`, because the second pass of the loop had already added `truncate`): the plan says `approved: 2026-12-14T19:02:36.430Z, by: task` and `size: standard`. Four tasks, each with a `Red:` and a `Done:` line, all `[x]`. The reply held an evidence block (26 of 26) and three rulings. Nothing was committed. Then a plain prompt in a new session, "run the task skill now on: add a padLeft helper, more than three tasks": the plan is `status: draft` with an empty `approved:` line, no box is ticked, and the reply ends "Type /ad:implement to approve."
  9. **Troubleshoot.** A second file, `src/count.mjs`, was added with the planted bug (it splits on one space) just before this point, so the earlier points ran against a passing repo. The planted test turned out to pass by accident. `/ad:troubleshoot the count test fails` found that out: it could not reproduce a failure, named the single-space split as the root cause, showed that the test's input hides it, and logged three `tried:` notes. `git status` was empty. `--resume` with `/ad:troubleshoot --fix`: the skill opened with those three lines under "Tried:", wrote three regression tests and showed them fail, fixed the one line, and ended with an evidence block (`node --test` exit 0, 31 of 31). It sized the fix as trivial, so no plan was written. "Not verified" names the failure that was reported and never seen.

  The run wrote nine state files, eight records and three plans under `~/.claude/agenticdaddy/`, which did not exist before. None of them is left. No evidence file was written to the temp folder, because no job had a result outside the code. `~/.claude/settings.json` is unchanged (checksum `9187786...` before and after) and nothing was installed. Claude Code's own transcripts of these sessions stay under `~/.claude/projects/`.
- **Review of the PR, round 1, 2026-12-14. Two findings, both fixed.** The 4,000-character cap of `ad.mjs changed` could cut the "Already staged" group and the "Unverified" line, which rules 5 and 6 of the `git` skill act on. Every group title, the first five entries of every group and the "Unverified" line are now always printed, and the count of cut lines comes last. A test with 221 session files failed first. Rule 7 of the `git` skill stopped on `Changed: none` even when the request named a path, as `/ad:design` tells the person to do. It now stops only when nothing is left to stage by rules 3 and 4. A skill's text has no test that runs: the test added is for the fact behind it, `changed --stage <doc>` in a session that wrote only a design doc. That rule was not run live again.
- **Review of the PR, round 2, 2026-12-14. One finding, fixed.** A file the person had staged and the session then edited was only in the first group, so the person's staged change went into the commit with no warning. This replaces the ruling above that a staged session file is only in the first group: "Already staged" now lists every path in the index, and marks a session file "(also changed this session)". A test failed first. The cost: a `git mv` by the session is staged too, so it shows there. Rule 5 of the `git` skill says an entry that a command of this session staged is no reason to stop. That part is the model's judgment and is untested until phase 7.
- **Seen in T11 and left alone.** In two sessions the model ran `node <path>/ad.mjs` where the skill says `ad.mjs`. Both work. When it wrapped that in a longer command with a variable, the `edits` rule recorded the wrapper as a check. That is phase 2 code.
- **Not tested until phase 7,** as the plan says. "Docs only" in `design`, and "diagnose and stop" in `troubleshoot` without `--fix`, are by instruction. So are the "also changed" rule in `git` (the model's reading of what its own commands made), the three-failed-fixes stop, and the evidence file for work outside the code, with its "not read back" case. No T11 job had a result outside the code, so rules 7 and 8 of `task` were not run at all. Each point of T11 was one run, not a pressure scenario.

## DONE WHEN

From plugin spec 14, phase 3: "The load, brainstorm, implement, save loop from the usage data runs end to end."

The loop in the usage data is `load`, then `brainstorm`, then `implement` with no arguments, then `save`, then `/clear`, then `load` again (`usage-history.md`, section 6). In phase 3 the load and the save are the hooks.

As commands:

1. `node --test 'plugin/tests/*.test.mjs'` exits 0. This covers the record's "Landed" block, the `edited` list, `ad.mjs changed`, `note --list`, the task approval, and the static test over all eight skills.
2. `node plugin/tests/cost.mjs` exits 0, with no new hook registration.
3. Points 1 to 5 of T11 hold in a scratch repo, in live `claude --plugin-dir` sessions: a brainstorm's block is in the record, a new session's start text prints it, a bare `/ad:implement` in that session plans from it and finishes the plan, and the record of that run is printed at the next start.
4. Points 6 to 9 of T11 hold: `git`, `design`, `task` and `troubleshoot` each work once.

## ANSWERED BY FONTEZ, 2026-12-14

Three questions were open when this plan was written. Fontez answered all three on 2026-12-14, each with the recommended answer. The tasks above are written to them.

1. **`/ad:task` and the rule that every plan task needs a command. Decided: no change. `/ad:task` follows the same rule.**

   The ruling from phase 2 stands in every verb: every task in a plan has a command that proves it is done, and for work that is not code the command checks that the evidence exists. Trivial work gets no plan, so it has no tasks and no commands (plugin spec 6.2).

   Fontez's words: "A, however, a user can link linear to claude. I do it all the time so that's not a blocker. Same with google sheets if that's what the user is doing or standalone spreadsheets. All work fine".

   What that means for a `/ad:task` job whose result is a Linear ticket, a Google Sheet or a spreadsheet file: Claude can see the result, through the linked connector or by reading the file. So after the change the task reads the result back, saves what it read as the evidence file, and the task's command runs on that file. The proof is the system's own answer, not a link the model wrote down. When no connector is linked: a job that can't be done without it stops and names the connector. A change made another way (a CLI, an API call) is read back the same way. If nothing can read it back, the evidence file holds what the change returned and the evidence block says "not read back". All of this is in T9.

   Not chosen: a `Check: evidence` task that `ad.mjs done` ticks with no command run, and no plan file for a small task job. If the evidence-file step turns out to be pure ceremony in real use, the week in the `observe` profile (phase 8) will show it with real jobs.

2. **What a bare `/ad:git` stages, beyond the files the edit tools wrote. Decided: also a file that a command in this session made or changed.**

   The `edits` hook sees only the edit tools. It does not see `package-lock.json` after an install, a generated file, or a file moved with `git mv`. Those are part of the session's work, and a commit without them can be broken. So `/ad:git` stages such a file by name, on the model's reading of its own session, and names each one in the reply before the commit line. Any other changed file is listed and left out. This is one rule in T10. The script in T3 only takes named paths.

   Not chosen: only the edit tools' files, and everything git reports as changed in the worktree.

3. **A design doc that `/ad:design` wrote in this session. Decided: a bare `/ad:git` does not stage it.**

   It is listed in its own group and staged only when the person names it: `/ad:git <path>`. This is in T3, T7 and T10, and T11 point 7 checks it.

   Not chosen: staging it like any other file, and a `commitDesign` setting in `.agenticdaddy.json`. The setting can be added when a repo wants its design docs committed every time.
