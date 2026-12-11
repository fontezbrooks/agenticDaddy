---
status: approved
approved: 2026-12-10, by: unattended (Fontez answered the 15 questions; the decisions are at the end of this plan)
size: large
worktree: ~/agenticDaddy   branch: feat/phase-1-hooks-foundation   design: docs/design/2026-12-09-plugin-design.md, docs/design/2026-12-09-hooks-mvp-design.md
---
# PHASE 1 PLAN: HOOKS AND FOUNDATION

Goal: build the approved hooks MVP, additions 1, 2, 3 and 5 from plugin spec section 11, the `ad.mjs` skeleton with shared state code, the record format from plugin spec section 9, and the memory adapter with both backends. Phase 1 is done when the hook unit tests, the cost test and the memory contract test pass, and `load` prints a handoff written by hand.

Constraints:
- Node 24, standard library only, ES modules (`.mjs`). No npm packages. No `package.json` unless a task needs one.
- At most one process on any tool call. Zero processes on `Read`, `Glob` and `Grep`. Median under 60 ms per tool-call event (hooks spec 5).
- Fail open, except `guard`. An advisory rule that crashes or times out allows the call with no output. `guard` denies when it can't parse its input (hooks spec 4).
- Nothing is installed at user scope. Live checks use `claude --plugin-dir ./plugin` in a scratch repo. `~/.claude/settings.json` is not changed (plugin spec 14).
- ecc's hooks stay on. Nothing here turns them off.
- Tests never touch the real `~/.claude/agenticdaddy`, `~/.serena` or `~/.claude/skills`. Every test sets `HOME` to a temporary folder.
- The plugin never writes a file into a repo. It never creates `.serena/` in a repo (plugin spec 8.2, 6.4).
- Tests follow superpowers' `writing-good-tests.md` (plugin spec 6.7 and 13): each names the break it catches, expected values are worked out by hand, scripts are tested by running them, never by reading their text. Read the source at `docs/framework_inspiration/superpowers-repomix.xml`, `skills/test-driven-development/writing-good-tests.md`, before writing the first test.
- Commit only when Fontez asks. `docs/design/` stays untracked.

## SCOPE

Phase 1 builds the parts every later phase stands on. That is the hook dispatcher and its switches, the five MVP rules (`load`, `guard`, `edits`, `verify`, `save`), the `verb` rule, the richer session record, the shared state file, the secret masker and transcript reader that phase 5 reuses, the memory adapter with the `serena` and `files` backends, and an `ad.mjs` that routes commands but has none of its own yet. It ships no skills. So `/ad:` commands don't exist yet, and nobody uses the plugin in phase 1.

This plan lives in `docs/plans/` because the plugin doesn't exist yet. Plans made by the plugin will live in `~/.claude/agenticdaddy/plans/`.

## OUT OF PHASE 1

From plugin spec section 14. Each item is built in the phase named.

- **Phase 2, plan chain:** `ad.mjs plan`, `red`, `done`, `note`. Skills `plan`, `implement`, `verify`. `writing-good-tests.md` and `reviewer.md` in the plugin.
- **Phase 3, other verbs:** skills `brainstorm`, `design`, `task`, `troubleshoot`, `git`. `ad.mjs changed`.
- **Phase 4, records and memory:** skills `save` and `load`. `ad.mjs search`, `remember`, `memory migrate`. The `migrate` case of the memory contract test.
- **Phase 5, learning:** addition 4 (the `learn` rule on PreCompact and SessionEnd, and `hooks/learn-worker.mjs`). The `learn` skill and `ad.mjs learn`. The learned-skill lines in `load`, and its "learning has failed three times" line. The six checks in plugin spec 10.7. Converting the 17 old ecc learned files. Filling the record's "learned skills written" field.
- **Phase 6:** the `panel` skill and its rosters.
- **Phase 7, hardening:** skill tests, pressure scenarios, `ad.mjs doctor`, the README usage page, `NOTICE`.
- **Phase 8, go live:** install at user scope, a week in the `observe` profile beside ecc, then `standard`.
- **After phase 8:** decide ecc's hooks and rules, remove `~/.claude/hooks/world50-sc-load.sh`, retire `sc:`.

## HOW TO RUN THIS PLAN

`ad.mjs red` and `ad.mjs done` arrive in phase 2, so this plan is run by hand. For each task marked `Test: new`:

1. Write the tests named under "Red first".
2. Run the task's `Check`. It must fail. Note the failure.
3. Write the code.
4. Run the `Check` again. It must pass. Tick the box.

Spikes come first. Each one records its result under "Rulings" at the end of this plan. A spike that contradicts the spec stops the plan until Fontez answers.

Sizes use the tiers in plugin spec 6.2, applied to one task: trivial (one file, a few lines), small (up to 5 files), standard (more).

## SPIKES: THE "CONFIRM AT BUILD TIME" ITEMS THAT TOUCH PHASE 1

- [ ] S1 Serena reads files written straight to disk
  Goal: confirm the three Serena facts in plugin spec 8.2 before T12 is written.
  Size: small
  Files: none in this repo. A scratch git repo outside `~/agenticDaddy` with a `.serena/` folder.
  Change: with Serena running on the scratch repo, write `.serena/memories/ad/handoff.md` by hand. Without a restart, call Serena's `list_memories`, then `read_memory` with key `ad/handoff`. Then find out where `.serena` moves when the location template in `serena_config.yml` changes. Read Serena's docs or source first. If it must be tried live, back up `~/.serena/serena_config.yml` and restore it after.
  Test: none Catches: n/a
  Check: `list_memories` in the scratch session Expected: the hand-written file is listed and read as `ad/handoff`. The location rule is written down.
  Review focus: if Serena needs a restart, or rejects the `ad/` subfolder key, T12 changes before it starts.

- [x] S2 `UserPromptExpansion` fires for `/ad:` in `claude -p`
  Goal: confirm the open item in plugin spec 11, addition 1.
  Size: small
  Files: a throwaway plugin in a scratch folder. Manifest name `ad`, one dummy skill `ping`, and a `UserPromptExpansion` hook that appends its standard input to a file.
  Change: run `claude -p --plugin-dir <scratch> "/ad:ping hello"`. Then type `/ad:ping hello` in an interactive session. Also have the model start the skill itself, and check the event does not fire on that path. Keep the captured JSON (masked) as `plugin/tests/fixtures/verb/user-prompt-expansion.json`.
  Test: none Catches: n/a
  Check: the capture file Expected: one event per typed command, in both modes, and none when the model starts the skill.
  Review focus: the "not on the model path" result is what makes the approval stamp safe. Record it, not just the `-p` result.

- [ ] S3 Manifest name `ad` under marketplace name `agenticdaddy`
  Goal: confirm the rule in plugin spec 5: "If Claude Code rejects the mismatch, name both `ad`."
  Size: trivial
  Files: the S2 scratch plugin, plus a one-entry `.claude-plugin/marketplace.json` named `agenticdaddy`.
  Change: add the marketplace and install the plugin at project scope in the scratch repo, never at user scope. Type `/ad:ping`. Uninstall afterwards.
  Test: none Catches: n/a
  Check: `claude plugin install agenticdaddy@agenticdaddy --scope project` Expected: it installs and `/ad:ping` runs. If not, record the install command that works with both named `ad`.
  Review focus: the hooks spec's install command changes if the names must match. Note that in Rulings.

- [x] S4 Capture real event JSON for fixtures (added by this plan, not marked in the spec)
  Goal: fixtures that mirror the real event structure (plugin spec 6.7), and the answer to one gap `edits` depends on.
  Size: small
  Files: `plugin/tests/fixtures/` (new). Scratch plugin as in S2.
  Change: log standard input for SessionStart (`startup`, `resume`, `clear`, `compact`), PreToolUse `Bash`, PostToolUse `Edit` and `Bash`, Stop (with `stop_hook_active` false and true), and SessionEnd. Run one Bash command that exits 0 and one that exits 1. Find where the exit code sits, and whether a non-zero exit arrives as PostToolUse or as a separate failure event. Copy one short transcript JSONL as well. Mask anything secret, then save each under `plugin/tests/fixtures/<event>/`.
  Test: none Catches: n/a
  Check: `ls plugin/tests/fixtures/*` Expected: one file per case above, and a written answer on the exit-code question.
  Review focus: if a failing Bash command does not reach PostToolUse, T5 must register the failure event too. That adds a registration, still one process per call.

- [ ] S5 How plugin options reach a hook (added by this plan, not marked in the spec)
  Goal: the hooks spec says the three switches "can be set in plugin options", and plugin spec 8.1 reads `memory_backend` from a plugin option. Find how a hook process sees them.
  Size: trivial
  Files: the S2 scratch plugin.
  Change: declare one option in the manifest, set it, and log the environment and input a hook receives.
  Test: none Catches: n/a
  Check: the hook's log Expected: the option's value appears, and where it appears is written down.
  Review focus: if options don't reach hooks, T1 and T11 read environment variables only. Tell Fontez.

## TASKS

- [x] T1 Manifest, marketplace, dispatcher and switches
  Goal: one Node entry point per event, with the on/off switches, and nothing else.
  Size: small
  Files: `plugin/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `plugin/hooks/hooks.json`, `plugin/hooks/dispatch.mjs`, `plugin/hooks/lib/flags.mjs`, `plugin/tests/flags.test.mjs`, `plugin/tests/hooks-config.test.mjs`
  Change: manifest name `ad` (or as S3 rules), marketplace `agenticdaddy` pointing at `./plugin`. `hooks.json` starts with no rules; each rule task adds its own registration, each running `node "${CLAUDE_PLUGIN_ROOT}/hooks/dispatch.mjs" <event>`. `dispatch.mjs` reads the event from its argument and JSON from standard input, asks `flags.mjs` which rules are on, runs each rule's module from `hooks/rules/`, and writes its output. `flags.mjs` reads `AGENTICDADDY=off`, `AGENTICDADDY_PROFILE=minimal|standard` (default `standard`), `AGENTICDADDY_DISABLED=<id,id>`, and plugin options as S5 rules. Profile table as in hooks spec 5.
  Test: new Catches: a switch that doesn't turn a rule off, for example `DISABLED=guard,verify` read as one name, so neither is off. A registration that runs on reads, or two registrations on one tool.
  Red first: `flags.test.mjs`: "AGENTICDADDY=off turns every rule off", "DISABLED=guard,verify turns off exactly those two", "minimal turns off edits and verify and keeps load, guard, save, verb". `hooks-config.test.mjs`: "no registration matches Read, Glob or Grep", "no tool is matched by more than one registration per event", "every registration runs dispatch.mjs", "dispatch with an event no rule handles exits 0 with empty output" (run as a child process).
  Check: `node --test 'plugin/tests/flags.test.mjs' 'plugin/tests/hooks-config.test.mjs'` Expected: exit 0, all pass.
  Review focus: `dispatch.mjs` must import only the modules for the event it was called with, so its start time stays near bare Node.

- [x] T2 Shared state
  Goal: one module for the per-session state file, used by every rule and by `ad.mjs`.
  Size: small
  Files: `plugin/hooks/lib/state.mjs`, `plugin/tests/state.test.mjs`
  Change: path `~/.claude/agenticdaddy/state/<session_id>.json`, built from `HOME`. Reading a missing file gives defaults. `update(sessionId, fn)` builds a new object and writes it to a temporary file, then renames it into place. Fields for phase 1: `changed`, `unverified`, `lastCheck` (command, exit code), `verbs`, `notes`, `kind`, `activePlan` (hooks spec 5.3, plugin spec 5). `project(cwd)` gives the repo or folder name (open question 5). `kind(env)` gives `attended`, `bot` or `headless` from `CLAUDE_CODE_ENTRYPOINT` and `ORCA_*` (open question 4).
  Test: new Catches: a session id such as `../../x` writing outside the state folder. One rule's write erasing a field another rule set. A half-written file after a crash.
  Red first: "refuses a session id with a slash or ..", "update keeps fields it did not touch", "a missing file reads as defaults", "kind is attended for entrypoint cli with no ORCA variables". Add the bot and headless cases once open question 4 is answered.
  Check: `node --test 'plugin/tests/state.test.mjs'` Expected: exit 0, all pass.
  Review focus: no field for learning yet. Phase 5 adds its own.

- [x] T3 `ad.mjs` skeleton
  Goal: the CLI entry point that phases 2 to 5 add commands to.
  Size: trivial
  Files: `plugin/bin/ad.mjs`, `plugin/tests/ad-cli.test.mjs`
  Change: a table of commands, holding only `help` in phase 1. An unknown command prints usage to standard error and exits 2. It imports `hooks/lib/state.mjs` for state; it keeps no copy of its own.
  Test: new Catches: a mistyped command that exits 0, which a skill would read as success.
  Red first: "unknown command exits 2 and prints usage", "help exits 0".
  Check: `node --test 'plugin/tests/ad-cli.test.mjs'` Expected: exit 0, all pass.
  Review focus: state comes from `hooks/lib/state.mjs`, not a second copy. How the CLI finds the session id is open question 9, not decided here.

- [x] T4 Rule `guard` (PreToolUse `Bash`)
  Goal: deny the commands in hooks spec 5.2, and nothing else.
  Size: small
  Files: `plugin/hooks/rules/guard.mjs`, `plugin/hooks/hooks.json`, `plugin/tests/guard.test.mjs`, `plugin/tests/fixtures/guard/`
  Change: split the command on `;`, `&&`, `||` and `|`, then match tokens. Deny with `hookSpecificOutput.permissionDecision: "deny"` and a reason that says what to do instead. Never `ask`. Pass with no output. Unparseable input denies. Runs `git status --porcelain` only for `reset --hard`, `clean -f…` and `checkout -- .`, and looks up the remote default branch only for a force push.
  Test: new Catches: each listed command getting through, and over-blocking normal work.
  Red first: deny cases: "commit --no-verify", "push --no-verify", "-c core.hooksPath=", "config core.hooksPath", "push --force to main", "push -f to master", "push +refspec to the remote default branch", "reset --hard with a dirty tree", "clean -fd with a dirty tree", "rm -rf ~", "rm -rf $HOME", "rm -rf ..", "rm -rf a path outside the project and temp folders", "commit message with Co-Authored-By: Claude", "commit message with Generated with Claude Code", "the same denied command retried is denied again", "unparseable input denies". Allow cases: "--force-with-lease to a feature branch", "reset --hard on a clean tree", "rm -rf ./build inside the project", "ls", "AGENTICDADDY_DISABLED=guard lets a denied command through". The git cases run in a temporary repo.
  Check: `node --test 'plugin/tests/guard.test.mjs'` Expected: exit 0, all pass.
  Review focus: deliberate evasion is out of scope (hooks spec 5.2). Check that a plain Bash call starts no child process.

- [x] T5 Rule `edits` (PostToolUse)
  Goal: record what changed and whether a check ran (hooks spec 5.3).
  Size: small
  Files: `plugin/hooks/rules/edits.mjs`, `plugin/hooks/lib/shell.mjs`, `plugin/hooks/hooks.json`, `plugin/tests/edits-verify.test.mjs`
  Change: one registration matching `Edit|Write|MultiEdit|NotebookEdit|Bash`, plus the failure event if S4 says one is needed. After an edit: add the path to `changed` and set `unverified`, except for `*.md`, `*.txt` and files outside a git repo. After Bash: if the command matches the default check patterns or `.agenticdaddy.json` `checks`, set `unverified` to false and store the exit code. No output.
  Test: new Catches: a failing check clearing the flag as if it passed. A Markdown edit forcing a test run.
  Red first: "Edit of src/a.ts in a git repo adds it to changed and sets unverified", "Edit of notes.md does not set unverified", "Edit outside a git repo does not set unverified", "Bash npm test exit 0 clears unverified and stores 0", "Bash npm test exit 1 stores 1", "Bash ls changes nothing", "a pattern from .agenticdaddy.json checks counts as a check", "malformed input exits 0 with no output".
  Check: `node --test 'plugin/tests/edits-verify.test.mjs'` Expected: exit 0, all pass.
  Review focus: the event fixtures come from S4, not from memory of the docs.

- [x] T6 Rule `verify` (Stop)
  Goal: don't finish a turn with unchecked edits (hooks spec 5.4).
  Size: small
  Files: `plugin/hooks/rules/verify.mjs`, `plugin/hooks/hooks.json`, `plugin/tests/edits-verify.test.mjs`
  Change: when `unverified` is true or the last check exited non-zero, return `decision: "block"` with the changed files and the known check commands. When `stop_hook_active` is true, let the stop through and add one note to state for the record. Off in `minimal`. Silent when only Markdown changed.
  Test: new Catches: a block loop (ignoring `stop_hook_active`). A block after a passing check.
  Red first: "blocks when unverified, reason lists changed files and checks", "blocks when the last check exited 1", "lets the stop through when stop_hook_active is true and adds one note", "silent when verified", "silent when only Markdown changed", "silent in the minimal profile".
  Check: `node --test 'plugin/tests/edits-verify.test.mjs'` Expected: exit 0, all pass.
  Review focus: the block message names no skill yet. The `verify` skill arrives in phase 2.

- [x] T7 Secret masker
  Goal: one masker for records now and the learning digest in phase 5 (plugin spec 9, 10.3).
  Size: trivial
  Files: `plugin/hooks/lib/mask.mjs`, `plugin/tests/libs.test.mjs`
  Change: replace text that looks like a key or token with a fixed placeholder. Start from the token shapes ecc's redactor covers: `sk-`, `gh*_`, `github_pat_`, `glpat-`, `npm_`, `AKIA`, JWT `eyJ…`, Slack `xox…` (open question 12).
  Test: new Catches: a real token reaching a record on disk.
  Red first: "masks each token shape", using samples written by hand, "leaves ordinary prose and file paths unchanged".
  Check: `node --test 'plugin/tests/libs.test.mjs'` Expected: exit 0, all pass.
  Review focus: none beyond the pattern list.

- [x] T8 Transcript reader
  Goal: read the transcript Claude Code writes, for the record now and for learning in phase 5.
  Size: small
  Files: `plugin/hooks/lib/transcript.mjs`, `plugin/tests/libs.test.mjs`, `plugin/tests/fixtures/transcript/` (from S4)
  Change: read the JSONL file. Return typed prompts (first 200 characters, up to 30), the names of `Skill` calls, and the last assistant message. Skip a line that doesn't parse.
  Test: new Catches: tool results, hook output or slash-command expansions counted as typed prompts.
  Red first: "returns only the typed prompts", with the count worked out by hand from the fixture, "caps at 30 prompts of 200 characters", "lists Skill calls by name", "a broken line is skipped, not fatal".
  Check: `node --test 'plugin/tests/libs.test.mjs'` Expected: exit 0, all pass.
  Review focus: no reading from an offset yet. Phase 5 adds that.

- [x] T9 Record format
  Goal: the record in plugin spec 9, with a fixed header that search can filter on in phase 4.
  Size: small
  Files: `plugin/hooks/lib/record.mjs`, `plugin/tests/libs.test.mjs`
  Change: build a record from fields, and parse its header back. Fields from hooks spec 5.5: cwd, branch, start and end time, first prompt (200), changed files, checks with exit codes, open questions (`?` lines in the last assistant message), last assistant message (1,000). Fields from plugin spec 9: `kind`, typed verbs with arguments (200 each), typed prompts (200 each, up to 30), plan path and progress, rulings, notes and summary, learned skills used. "Learned skills written" stays empty until phase 5. All text goes through `mask.mjs`.
  Test: new Catches: a field that search will filter on (kind, project, branch, date) missing or unparseable. A secret on disk.
  Red first: "the header round-trips every field", "a token in the last message is masked", "verbs, prompts and the last message are cut at their limits".
  Check: `node --test 'plugin/tests/libs.test.mjs'` Expected: exit 0, all pass.
  Review focus: header layout must stay readable by a plain line scan, since phase 4 search uses no index.

- [x] T10 Rule `save` (Stop async, SessionEnd), with retention
  Goal: write the richer record each turn and at session end (addition 3).
  Size: small
  Files: `plugin/hooks/rules/save.mjs`, `plugin/hooks/hooks.json`, `plugin/tests/verb-save.test.mjs`
  Change: on Stop (async registration) and SessionEnd, read state and transcript, build the record and write `~/.claude/agenticdaddy/sessions/<project>/<date>-<session>.md` through a temporary file. At write time, prune headless records older than 30 days. Keep attended and bot records. No model call, no output.
  Test: new Catches: retention deleting attended records, which would empty search. A new file per turn instead of one per session.
  Red first: "a Stop event writes a record with the transcript's first prompt and the state's changed files", "a second Stop in the same session overwrites the same file", "a headless record 31 days old is removed", "attended and bot records 31 days old are kept", "verify's stop note appears in the record", "malformed input exits 0 with no output".
  Check: `node --test 'plugin/tests/verb-save.test.mjs'` Expected: exit 0, all pass.
  Review focus: SessionEnd hooks share a 1.5-second budget (hooks spec 5.6). Time the prune on a folder of a few thousand files.

- [x] T11 Memory adapter, `files` backend and the contract test
  Goal: the six-function adapter in plugin spec 8.1, proven on the backend that touches nothing real.
  Size: small
  Files: `plugin/memory/index.mjs`, `plugin/memory/store.mjs`, `plugin/memory/backends/files.mjs`, `plugin/tests/memory-contract.test.mjs`
  Change: `index.mjs` reads `AGENTICDADDY_MEMORY` (and the `memory_backend` option as S5 rules), default `serena`, and returns a backend with `save`, `load`, `search`, `list`, `remove`, `health`. `files` keeps Markdown under `~/.claude/agenticdaddy/memory/`, with `project` and `global` scopes kept apart. The contract test loops over a list of backends; T12 adds `serena` to it.
  Test: new Catches: a backend that passes its own tests but breaks the swap.
  Red first: per backend: "save then load returns the text", "search finds a word in it", "list shows the key", "remove makes load return null", "a key with .. is refused", "project and global scopes don't see each other's keys". Adapter: "no setting gives serena", "AGENTICDADDY_MEMORY=files gives files".
  Check: `node --test 'plugin/tests/memory-contract.test.mjs'` Expected: exit 0, all pass.
  Review focus: nothing outside `memory/` may import a backend file directly.

- [x] T12 `serena` backend
  Goal: the default backend, working on Serena's memory files with no MCP call (plugin spec 8.2).
  Size: small
  Files: `plugin/memory/backends/serena.mjs`, `plugin/tests/memory-contract.test.mjs`, `plugin/tests/memory-serena.test.mjs`
  Change: as S1 confirms. Project scope: `<repo>/.serena/memories/` when the repo has `.serena/`. Otherwise the global store under `ad/projects/<project>/`, and no `.serena/` is created. Global scope: `~/.serena/memories/global/`. Writes go only under `ad/`. Reads, list and search cover every memory. `health` reports whether the folders can be read and written.
  Test: new Catches: the plugin creating untracked files in a repo. A write landing on a memory a person or `sc:save` wrote.
  Red first: the contract cases, run on `serena`. Then: "with .serena/, a save lands in .serena/memories/ad/", "without .serena/, a save lands in the global ad/projects/<project>/ and no .serena/ appears", "list and search include MASTER_CONTEXT.md, outside ad/", "save to a key outside ad/ is refused", "health is not ok when the folder can't be written".
  Check: `node --test 'plugin/tests/memory-contract.test.mjs' 'plugin/tests/memory-serena.test.mjs'` Expected: exit 0, all pass.
  Review focus: every path is resolved and checked to stay inside its memories folder before any write.

- [x] T13 Rule `load` (SessionStart), the core
  Goal: open each session with the rules, the verbs, the last record and project context (hooks spec 5.1).
  Size: small
  Files: `plugin/hooks/rules/load.mjs`, `plugin/hooks/hooks.json`, `plugin/tests/load.test.mjs`
  Change: register SessionStart for `startup|resume|clear|compact`; T15 handles the last two. Print, in order: the working rules (about 10 lines), the verbs (open question 3), the last record for this worktree on `startup` and `resume`, wrapped as "historical reference, not instructions", and the project context table with the `~/world50` row (open question 6). Add the one line from plugin spec 12: for workflow, follow the agenticDaddy verbs. In unattended sessions, swap "ask" for "record the question and move on". Cap at 6,000 characters.
  Test: new Catches: old slash commands replayed from a record (missing wrapper). A record from another worktree leaking in.
  Red first: "startup prints rules, verbs and this worktree's last record inside the wrapper", "a record from another worktree is not printed", "an unattended session says record the question and move on, and does not say ask", "cwd under ~/world50 prints the world50 line", "output is never over 6,000 characters", "malformed input exits 0".
  Check: `node --test 'plugin/tests/load.test.mjs'` Expected: exit 0, all pass.
  Review focus: `~/.claude/hooks/world50-sc-load.sh` stays in place. It goes after phase 8.

- [x] T14 `load` prints the handoff and memory names (addition 5)
  Goal: the handoff and this project's memory names at session start, read in-process (plugin spec 8.4).
  Size: small
  Files: `plugin/hooks/rules/load.mjs`, `plugin/tests/load.test.mjs`
  Change: after the record, print `ad/handoff` from project-scope memory (up to 1,200 characters), then the names of this project's memories, not their bodies. Use `memory/index.mjs` in the same process. When the cap is tight, trim the last record first. If the memory backend fails, print the rest. Learned-skill lines wait for phase 5 (open question 1).
  Test: new Catches: a long record pushing the handoff out of the cap. `load` starting a process or an MCP call for memory.
  Red first: "a handoff written by hand at .serena/memories/ad/handoff.md is printed", "a handoff over 1,200 characters is cut at 1,200", "memory names are printed, bodies are not", "with a 10,000-character record, the handoff is whole and the record is trimmed", "a failing backend still prints rules and record".
  Check: `node --test 'plugin/tests/load.test.mjs'` Expected: exit 0, all pass.
  Review focus: the first red case is the unit form of the done-when check.

- [x] T15 `load` on `clear` and `compact` (addition 2)
  Goal: reprint context after `/clear` and after compaction (plugin spec 11).
  Size: trivial
  Files: `plugin/hooks/rules/load.mjs`, `plugin/tests/load.test.mjs`
  Change: on `clear`, print the record as on `startup`. On `compact`, print only the plan line and the saved notes from state. The plan line format is open question 10.
  Test: new Catches: every compaction re-injecting the full 6,000 characters (one session compacted 15 times).
  Red first: "clear prints the last record", "compact prints the plan line and notes and nothing else".
  Check: `node --test 'plugin/tests/load.test.mjs'` Expected: exit 0, all pass.
  Review focus: none.

- [x] T16 Rule `verb` (UserPromptExpansion) (addition 1)
  Goal: log typed verbs, and stamp approval when the person types `/ad:implement` (plugin spec 11).
  Size: small
  Files: `plugin/hooks/rules/verb.mjs`, `plugin/hooks/lib/plans.mjs`, `plugin/hooks/hooks.json`, `plugin/tests/verb-save.test.mjs`
  Change: register for the plugin's own command names only. Append the verb and its arguments (200 characters) to `verbs` in state. On `implement`, find the newest plan in `~/.claude/agenticdaddy/plans/<project>/` with `status: draft` and this worktree, and set `status: approved` and `approved: <time>, by: typed`. Change only those two lines. With no draft, log the verb and write nothing else. Plans for the tests are written by hand in the plugin spec 6.4 format (open question 2).
  Test: new Catches: approving the wrong plan (an older draft, or another worktree's).
  Red first: using the S2 fixture: "a typed /ad:task logs the verb and arguments", "/ad:implement stamps the newest draft for this worktree", "an older draft stays draft", "a draft for another worktree is untouched", "an approved plan is untouched", "no draft: the verb is logged and no plan file changes".
  Check: `node --test 'plugin/tests/verb-save.test.mjs'` Expected: exit 0, all pass.
  Review focus: a live check waits for phase 2, when `/ad:implement` exists. S2 is the evidence that the event never fires on the model's path.

- [x] T17 `observe` profile
  Goal: the log-only mode the phase 8 week runs in (hooks spec 7).
  Size: small
  Files: `plugin/hooks/lib/flags.mjs`, `plugin/hooks/lib/state.mjs`, `plugin/hooks/rules/guard.mjs`, `plugin/hooks/rules/verify.mjs`, `plugin/tests/flags.test.mjs`, `plugin/tests/guard.test.mjs`, `plugin/tests/edits-verify.test.mjs`
  Change: `AGENTICDADDY_PROFILE=observe` runs the `standard` rules, but `guard` and `verify` deny and block nothing. They log what they would have done, to `~/.claude/agenticdaddy/observe.jsonl` (question 7).
  Test: changed Catches: the observe week blocking work beside ecc, or logging nothing to compare with GateGuard.
  Red first: "observe: guard on commit --no-verify prints nothing and logs one would-deny line", "observe: verify with unverified state lets the stop through and logs it".
  Check: `node --test 'plugin/tests/flags.test.mjs' 'plugin/tests/guard.test.mjs' 'plugin/tests/edits-verify.test.mjs'` Expected: exit 0, all pass.
  Review focus: `observe` must not change what `edits` and `save` record.

- [x] T18 Cost test
  Goal: the script in hooks spec 7 that holds the per-call budget.
  Size: small
  Files: `plugin/tests/cost.mjs`
  Change: time 200 runs of `dispatch.mjs` per registered event, fed the S4 fixtures. Fail if the median for PreToolUse `Bash` or PostToolUse is 60 ms or more. Print the medians for the other events. Takes `--budget <ms>`, default 60.
  Test: new Catches: a rule that adds a child process or a slow import to every Bash call.
  Red first: run it once with `--budget 1`. It must fail. Then run it with the default.
  Check: `node plugin/tests/cost.mjs` Expected: exit 0, medians printed, tool-call medians under 60 ms.
  Review focus: run on this Mac when it is not under load. The "no reads, one per tool" checks live in `hooks-config.test.mjs` (T1), not here.

- [x] T19 Done-when check
  Goal: show the phase 1 row of plugin spec 14 is met.
  Size: small
  Files: none in this repo. A scratch git repo with a `.serena/` folder.
  Change: run the full suite and the cost test. In the scratch repo, write `.serena/memories/ad/handoff.md` by hand with a sentinel line. Pipe a SessionStart `startup` event for that repo into `dispatch.mjs` and look for the sentinel. Then start `claude --plugin-dir ~/agenticDaddy/plugin` in the scratch repo and ask it to quote the handoff from its session-start context.
  Test: none Catches: n/a
  Check: `node --test 'plugin/tests/*.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both. The sentinel appears in the dispatcher output and in the live session's answer.
  Review focus: nothing installed at user scope. `~/.claude/settings.json` unchanged. Nothing left in the scratch repo except the hand-written handoff.

Rulings:

Recorded 2026-12-10, while building on branch `feat/phase-1-hooks-foundation`. Claude Code 2.1.340, Node 24.16.

- **Red first, for the whole plan.** Every test file was written before the code it tests. The first run of `node --test 'plugin/tests/*.test.mjs'` failed in every file, because no module existed. After the code was written the same command passed. Eleven deliberate breaks in the code were then tried (for example: a failing check clears the flag, `stop_hook_active` is ignored, another worktree's record is printed, retention deletes attended records). The tests caught ten on the first try. The other one, dropping the "not typed by a person" filter in the transcript reader, got through, so two record shapes found in real transcripts were added to the fixture and it is now caught.
- **Test files were merged.** `libs.test.mjs` holds the masker, transcript and record tests. `edits-verify.test.mjs` and `verb-save.test.mjs` each hold two rules. Why: the pairs share setup. The `Check` lines above were updated to match.
- **S1, Serena reads files written to disk: not confirmed live.** The Serena MCP server timed out when this session started, and its docs could not be fetched. What was found: Serena's config on this Mac has `project_serena_folder_location: $projectDir/.serena`, with placeholders `$projectDir` and `$projectFolderName`, and the backend follows that template (tested). `~/world50/.serena/memories/` already holds a `session/` subfolder, which supports subfolder keys. Still to confirm in a session where Serena connects: `list_memories` shows a file written by hand without a restart, and `read_memory` accepts `ad/handoff`. Cost if wrong: the model can't reach our memories through Serena's own tools. The hooks, `load` and `ad.mjs` are not affected, because they read the files directly.
- **S2, `UserPromptExpansion`: confirmed.** `claude -p "/ad:ping hello"` fired the event once, with `command_name: "ad:ping"`, `command_args: "hello"`, `command_source: "plugin"`. When the model started the same skill through the Skill tool, the event did not fire (only PreToolUse and PostToolUse for `Skill`). So the approval stamp is safe from the model. A matcher on this event is tested against the command name: `ad:.*` matched `/ad:ping` and `zzz:.*` did not. Not tried: an interactive session, since this run has no terminal. The capture is `plugin/tests/fixtures/verb/user-prompt-expansion.json`.
- **S3, manifest name `ad` under marketplace `agenticdaddy`: not run.** Adding a marketplace writes to `~/.claude/plugins/known_marketplaces.json`, and this task may not touch user-level Claude files. What was done: `claude plugin validate` passes on a manifest named `ad`, and `claude --plugin-dir` loads it and serves `/ad:ping`. One thing changes in the hooks spec either way: the plugin's name is `ad`, so the install command is `claude plugin install ad@agenticdaddy --scope user`, not `agenticdaddy@agenticdaddy`. Confirm at the start of phase 8.
- **S4, real event JSON: captured, with one finding that changed T5.** A Bash command that exits non-zero does not arrive as PostToolUse. It arrives as a separate event, `PostToolUseFailure`, with `error: "Exit code 1"` and no `tool_response`. A command that exits 0 arrives as PostToolUse with no exit code field at all. So `hooks.json` registers `PostToolUseFailure` for `Bash`, and `edits` reads the exit code from the error text. Still one process per tool call. Also found: the Stop event carries `last_assistant_message`, so `save` uses it and reads the transcript only for prompts and Skill calls. Captured live: SessionStart `startup`, PreToolUse `Bash`, PostToolUse `Edit` and `Bash`, PostToolUseFailure `Bash`, Stop, SessionEnd, and three transcripts. Not captured live: SessionStart `resume`, `clear` and `compact`, and Stop with `stop_hook_active: true`. The tests make those by changing one field of a captured event.
- **S5, plugin options: partly confirmed.** A hook's environment carries `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PLUGIN_DATA`, `CLAUDE_PROJECT_DIR`, `CLAUDE_CODE_SESSION_ID` and `CLAUDE_CODE_ENTRYPOINT`. A declared option with only a default value did not appear in the environment. ecc reads its options as `CLAUDE_PLUGIN_OPTION_<NAME>`, and ours do the same. Not confirmed: that a value set by the person arrives under that name, because setting one writes to user settings. Cost if wrong: the options do nothing and the environment variables still work. Confirm in phase 8.
- **`guard` also denies `--force-with-lease` to main, master or the default branch.** The spec lists only `--force`, `-f` and `+refspec`, and says lease to a feature branch passes. Why: a lease push to main still rewrites main. Cost if wrong: one retry without the flag.
- **`guard` lets a recursive forced delete through when the path holds a variable other than `$HOME`, or a glob.** Why: the hook can't know what the shell will expand it to, and denying every delete of `"$BUILD_DIR"` would block normal scripts. Marked in the code.
- **`edits` decides "is this a check" per command segment.** A segment counts when it holds a check word (`test`, `vitest`, `jest`, `pytest`, `tsc`, `lint`) and its first word is not a plain file or git command. So `cat test.txt` and `git commit -m "add test"` don't clear the flag. Cost if wrong: a check the list doesn't know is not counted, and `verify` blocks once. `.agenticdaddy.json` `checks` fixes it per repo.
- **Records put the last message before the prompt list.** Why: `load` trims a long record from the end, and the last message (the "Landed" block) is the part the next session needs.
- **The state file has three fields the plan did not list:** `checks` (every check this session, for the record), `rulings` and `summary` (empty until phases 2 and 4 fill them).
- **State files are never deleted.** One small JSON file per session stays in `~/.claude/agenticdaddy/state/`. Cost: a few thousand small files a year. Add a clean-up to `ad.mjs doctor` in phase 7.
- **Two tool calls that finish at the same instant can lose one state update,** because the state file is read, changed and written with no lock. Marked in the code. Cost: one changed path missing from a record.
- **T18, the cost test: passed on an idle Mac on 2026-12-11 at 11:02.** All five tool-call events had medians of 29.6 to 30.3 ms against the 60 ms budget. That run was made outside the build session and reported by the coordinator. History: the red check worked (with `--budget 1` it exits 1). On 2026-12-10 the default budget failed in three full runs, with medians of 30 to 71 ms, while this Mac's load average was 14 to 73 and a bare `node -e 0` start measured 27 to 90 ms. The test now prints that bare start as a baseline, so a loaded machine is easy to tell from a slow dispatcher. Nothing in the budget or the test was loosened.
- **Two fixes from the review of the phase 1 PR, 2026-12-11.** `guard` now follows `git -C <dir>`: the dirty-tree and branch checks look at that directory, where before they looked at the session's folder. `edits` now counts exit 0 as a passed check only when the check is joined to everything after it by `&&`. A check followed by `;`, `||`, a pipe or a new line no longer clears the flag, because a later command sets the exit code there. Cost: a passing check run as `npm test | tail` is not counted, and `verify` blocks once and says to run the check as its own command.
- **Two more fixes from the second review, 2026-12-11.** `guard` now follows a `cd` earlier in the same command, so `cd <other repo> && git reset --hard` is checked against that repo. For a delete, the path is resolved from where the command runs, but "the project" stays the session's project. A `cd` to a path built from a variable can't be followed and leaves the folder unchanged. `edits` no longer counts a package manager's install, add, remove or update as a check, so `npm install --save-dev eslint` does not clear the flag.
- **Later review rounds on the phase 1 PR, 2026-12-11.** Nine more fixes, each with a test. In `guard`: a remote default branch with a slash in its name keeps its full name; it is read from the shared git folder, so linked worktrees are covered; `HEAD` and `@` in a push mean the checked-out branch; a forced push with a wildcard destination is denied; a `cd` is followed only to a folder that exists, and when the shell might skip the `cd`, the command is checked in both folders. In `edits`: exit 0 does not count for a check right after `||`, in the background (`&`), or negated with `!`.
- **T19, the done-when check, on 2026-12-10.** In a scratch repo with `.serena/memories/ad/handoff.md` written by hand, the dispatcher printed the sentinel line, and a live `claude -p --plugin-dir ~/agenticDaddy/plugin` session quoted it word for word from its session-start context. That run wrote one state file and one record under `~/.claude/agenticdaddy/`, which were removed afterwards. `~/.claude/settings.json` was not changed and nothing was installed.

## DONE WHEN

From plugin spec 14, phase 1: "Hook unit tests, the cost test and the memory contract test pass. `load` prints a handoff written by hand."

As commands:

1. `node --test 'plugin/tests/*.test.mjs'` exits 0. This covers the hook unit tests and the memory contract test, run on both backends.
2. `node plugin/tests/cost.mjs` exits 0.
3. In a scratch repo, a handoff written by hand at `.serena/memories/ad/handoff.md` is printed by `load`, both from the dispatcher directly and in a live `claude --plugin-dir` session (T19).

## QUESTIONS, DECIDED

Fontez answered the 15 questions on 2026-12-10. Each line below is his answer, the decision taken from it, and one line of why. Where he said "follow the plugins we use", the file that was followed is named. Paths under `ecc/` are in `~/.claude/plugins/cache/ecc/ecc/2.2.3/`, and paths under `superpowers/` are in `~/.claude/plugins/cache/claude-plugins-official/superpowers/6.4.1/`.

1. **Learned-skill lines in `load`.** Answer: whichever is more efficient, as long as the feature is complete. **Decision: built in phase 5, with the learn worker.** Why: the lines need each learned skill's scope and use count, and that format is first written in phase 5. Building them now would mean writing the format twice.
2. **`verb`'s approval stamp in phase 1.** Answer: feature completeness matters, order does not. **Decision: built now (T16),** tested with plans written by hand. Why: it is small, the event capture (S2) is already done, and phase 2 can then test `/ad:implement` end to end on day one.
3. **Which verbs `load` names in phase 1.** Answer: no ad skill exists yet; build the plugin first. **Decision: `load` names only the skills that exist in `plugin/skills/`,** one line each, taken from the skill's own description. Phase 1 ships no skills, so it names none. Why: a session is never told about a command that doesn't work, and each later phase's verbs appear with no change to `load`.
4. **How to tell `bot` from `headless`, and an interactive Orca session from a bot.** Answer: research it and decide. **Decision, in plain words:** every session is one of three kinds, and the hooks work it out from the environment variables Claude Code and Orca set.
   - **attended:** a person is typing. That is the normal terminal (`CLAUDE_CODE_ENTRYPOINT=cli`) or an Orca chat or terminal that is not a worker.
   - **bot:** an Orca worker that another agent started. Nobody is there to answer a question. Orca marks it with `ORCA_TERMINAL_HANDLE=structworker_...`.
   - **headless:** a one-off run with no person and no Orca, such as `claude -p` or a scheduled job. Claude Code marks it with `CLAUDE_CODE_ENTRYPOINT=sdk-cli` (or another `sdk-` value).
   - The rule in code (`plugin/hooks/lib/state.mjs`, `kind()`): a `structworker_` handle means bot. Any other Orca session means attended. With no Orca variables, entrypoint `cli` means attended and anything else means headless. `AGENTICDADDY_KIND=attended|bot|headless` overrides the guess.
   - Why it matters: attended sessions are told to ask; bot and headless sessions are told to record the question and move on. Headless records are deleted after 30 days; attended and bot records are kept.
   - What was measured on this Mac (2026-12-10): this Orca worker session had `CLAUDE_CODE_ENTRYPOINT=orca`, `ORCA_TERMINAL_HANDLE=structworker_...`, `ORCA_AGENT_SESSION_ID` set and no terminal. A `claude -p` run had `CLAUDE_CODE_ENTRYPOINT=sdk-cli`. Both had `CLAUDE_CODE_SESSION_ATTENDED=0`, so that variable does not separate bot from headless and is not used.
   - **Not measured:** an Orca chat with a person typing. The rule assumes its handle does not start with `structworker_`. If that is wrong, a person's Orca chat is treated as a bot. The fix is the override variable, then one line in `kind()`.
5. **Project name for a git worktree.** Answer: you decide. **Decision: the main repo's folder name, for every worktree of that repo.** Why: records, plans and memory for one repo then sit in one folder whichever worktree the session ran in. `load` still shows only the record for the exact worktree. Followed: `ecc/scripts/lib/utils.js`, `getRepoIdentity` (it uses the repo's common git folder for the same reason). Ours reads the `.git` file and starts no process.
6. **Where the `load` project-context table lives.** Answer: follow the installed plugins. **Decision: a file inside the plugin, `plugin/hooks/project-context.json`, plus optional extra rows in `~/.claude/agenticdaddy/project-context.json`.** Why: superpowers keeps its session-start text in a plugin file that its hook reads (`superpowers/hooks/session-start` reads `skills/using-superpowers/SKILL.md`), and ecc keeps defaults in the plugin with per-machine state under `~/.claude` (`ecc/scripts/lib/hook-flags.js`, `readManagedHookConfig`). The `~/world50` row ships in the plugin file.
7. **`observe` logging.** Answer: follow the installed plugins. **Decision: one JSON line per would-deny or would-block, appended to `~/.claude/agenticdaddy/observe.jsonl`** (time, session, rule, what it would have done, reason, the masked command). Why: that is how ecc logs GateGuard decisions (`ecc/scripts/lib/gateguard-metrics.js`, `metrics.jsonl`, one JSON line per decision) and Bash commands (`ecc/scripts/hooks/post-bash-command-log.js`, an append-only log with tokens redacted). JSON lines can be compared with GateGuard's file in the phase 8 week.
8. **Plugin options.** Answer: follow how `sc:load` works. **Decision: no setup is needed, and every switch is an environment variable with a plugin option behind it.** Why: `~/.claude/commands/sc/load.md` has no settings at all. It uses Serena by default and takes flags on the command. So agenticDaddy also works with nothing configured (Serena, `standard` profile). The four options (`enabled`, `profile`, `disabled`, `memory_backend`) are declared in the manifest's `userConfig` and read as `CLAUDE_PLUGIN_OPTION_<NAME>`, the way `ecc/scripts/lib/hook-flags.js` reads its own. The environment variable wins when both are set. See ruling S5 for what was not confirmed live.
9. **How `ad.mjs` finds the current session id.** Answer: follow the installed plugins. **Decision: `--session <id>` if given, else `CLAUDE_CODE_SESSION_ID`, else `CLAUDE_SESSION_ID`.** Why: ecc takes `session_id` from the hook's input and falls back to the environment (`ecc/scripts/lib/session-bridge.js` line 136, `ecc/scripts/hooks/gateguard-fact-force.js` line 1590). On Claude Code 2.1.340 the variable a Bash command sees is `CLAUDE_CODE_SESSION_ID` (measured in this session and in the spike), so that name is tried first. Code: `currentSessionId()` in `plugin/hooks/lib/state.mjs`.
10. **The plan line `load` prints after compaction.** Answer: plan path and status; keep it easy to update in phase 2. **Decision: `Plan: <path> (status: <status>, <done>/<total> tasks done)`, or `Plan: none`.** Why: it is made in one function, `planLine()` in `plugin/hooks/lib/plans.mjs`. Phase 2 changes that function when `ad.mjs plan status` exists, and `load` does not change.
11. **Two registrations on Stop.** Answer: yes. **Decision: two.** One blocking registration runs `verify`. One `async` registration runs `save`. Why: a slow record write can't delay the block decision. Neither is a tool call, so the per-call budget is unchanged.
12. **Masker patterns.** Answer: not yet, maybe later. **Decision: only the starting list** (`sk-`, `gh*_`, `github_pat_`, `glpat-`, `npm_`, `AKIA`/`ASIA`, JWT, Slack `xox`). Why: as answered. More patterns are one line each in `plugin/hooks/lib/mask.mjs`.
13. **Hook pressure scenarios.** Answer: feature completeness matters, order does not. **Decision: built in phase 7, with the other pressure scenarios.** Why: they are headless model runs that need a control run, and phase 7 builds that harness once for hooks and skills together. Phase 1 covers the same rules with unit tests.
14. **An unknown `AGENTICDADDY_MEMORY` value.** Answer: use Serena. **Decision: any value that is not a known backend name means `serena`.** Why: as answered. A typo can't crash a hook or send writes somewhere unexpected.
15. **Branch for the build.** Answer: one branch and one PR per phase. **Decision: branch `feat/phase-1-hooks-foundation`, cut from `main` at e60a10c.** Each later phase gets its own branch and PR, with conventional commits, a PR body with a summary and a test plan, and no AI attribution anywhere. Nothing is committed or pushed until Fontez says so.
