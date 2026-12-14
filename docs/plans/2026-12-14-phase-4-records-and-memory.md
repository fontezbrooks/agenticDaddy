---
status: done
approved: 2026-12-14, by: Fontez (he answered the two open questions and merged the plan)
size: large
worktree: ~/agenticDaddy   branch: feat/phase-4-records-memory   design: docs/design/2026-12-09-plugin-design.md, docs/design/2026-12-09-hooks-mvp-design.md
---
# PHASE 4 PLAN: RECORDS AND MEMORY

Goal: build phase 4 from plugin spec section 14. That is the skills `save` and `load`, and the `ad.mjs` commands `search`, `remember` and `memory migrate`. Phase 4 is done when a search finds a session and a note from another scratch project, and a handoff written by `/ad:save` is printed at the next session start and is visible to Serena's `list_memories`.

Constraints:
- Node 24, standard library only, ES modules (`.mjs`). No npm packages. No `package.json`.
- No new hook registration. `hooks.json` does not change, so the per-call budget from phase 1 holds: at most one process on any tool call, zero on reads, median under 60 ms. `node plugin/tests/cost.mjs` must still pass.
- No hook writes memory. The `save` rule runs at every stop and writes only the record (plugin spec 8.4). Memory is written by three commands, each run because a person asked: `note --save`, `remember` and `memory migrate --apply`.
- agenticDaddy writes memory only under `ad/`. It never changes or removes a memory a person, Serena or `sc:save` wrote. It never creates `.serena/` in a repo.
- `memory migrate` only adds. It never removes a memory, never changes one that exists, and never writes to the store it reads from. It shows what it would do first, and writes only when told to.
- The model can't write the handoff by itself. `note --save` works only after a person typed `/ad:save`, and that is a fact the `verb` hook wrote (T4).
- `ad.mjs` exits 0 only on success. A refusal exits 1 and says why in one line. A usage error exits 2. A command that a skill injects with a `` !`…` `` line exits 0 whenever it can print (phase 2, ruling S3).
- Each `SKILL.md` stays under 8 KB, with the rules that matter at the top. Each `description` is one line of at most 160 characters that starts with "Use when".
- The session-start text stays inside its 6,000 characters. When it is tight, the last record gives way first (plugin spec 11, addition 5).
- Nothing is installed at user scope. Live checks use `claude --plugin-dir ./plugin` in scratch repos. `~/.claude/settings.json` is not changed.
- Tests never touch the real `~/.claude/agenticdaddy`, `~/.serena` or `~/.claude/skills`. Every test sets `HOME` to a temporary folder (`plugin/tests/helpers.mjs`).
- No migration is run on real memory in this phase, by a test, by the done-when check or by hand. The done-when check runs `memory migrate` with `HOME` set to a temporary folder (T13).
- Tests follow `plugin/skills/verify/writing-good-tests.md`: each names the break it catches, expected values are worked out by hand, and scripts are tested by running them, never by reading their text.
- ecc's hooks stay on. Nothing here turns them off.
- Branch `feat/phase-4-records-memory`, cut from `main` after this plan is merged. Conventional commits. Commit, push and open the PR when the work is done. Never merge. No AI attribution anywhere.

## SCOPE

Phase 4 makes two more `/ad:` commands work: `/ad:save` and `/ad:load`. With the eight from phases 2 and 3 that is ten of the twelve.

Behind them, `ad.mjs` gets four new commands and one addition:

- `ad.mjs note --save` puts the summary into the session record and writes the handoff to memory.
- `ad.mjs remember` keeps one note in memory.
- `ad.mjs memory` has `list`, `load` and `migrate`.
- `ad.mjs load` prints what the `load` hook prints about the last session, for the `/ad:load` skill.
- `ad.mjs search` searches every session record on the machine, and memory.

Phase 4 is the first phase in which the plugin writes memory. Phase 1 built the adapter and both backends, and `load` has read the handoff since then, but until now only a test or a hand wrote one. So three things that phase 1 built are used for real for the first time here, and this plan checks each: where a memory file lands in a repo, and that it is never staged (T3 and question 1), what Serena's own tools see of it (S1), and how much room the session-start text has left (T5).

Nobody uses the plugin in phase 4. It is still run only in scratch repos.

Check against plugin spec section 14: the phase 4 row is "`save` and `load` skills, `ad.mjs search`, `remember`, `memory migrate`". That is what this plan builds. `ad.mjs load`, `memory list` and `memory load` are not in that row by name. They are in the CLI list of plugin spec 5 and in 8.4, and the two skills can't work without them.

## WHAT PHASES 1 TO 3 ALREADY BUILT, AND WHAT PHASE 4 DOES WITH IT

Read from the code on `main` at 67226e8, not from the spec. That is `main` with PR 7 merged. Claude Code on this Mac is 2.1.346 and Node is 24.16. The suite on `main` has 381 tests and all pass.

| Code on main | What it does today | Phase 4 |
|---|---|---|
| `plugin/memory/index.mjs`, `memory()` | Picks the backend from `AGENTICDADDY_MEMORY` or the `memory_backend` option. An unknown name means `serena`. Builds the backend for one folder: `project` scope is that folder's repo | Exports the list of backend names, so `migrate` can refuse an unknown `--to` instead of falling back to Serena (T9) |
| `plugin/memory/store.mjs`, `fileStore()` and `backend()` | The six functions over a folder of Markdown files. `search` returns one hit per memory that holds every word. `list` returns every key in the folder | No change. `remember`, `note --save`, `search` and `migrate` call only the six functions |
| `plugin/memory/backends/serena.mjs` | `project` scope is `<repo>/.serena/memories/` when the worktree or the main checkout has a `.serena` folder, else `~/.serena/memories/global/ad/projects/<project>/`. Writes only under `ad/`. Reads and lists everything. The global scope hides `ad/projects/` | No change. Its files in a repo show in `git status` (question 1, answer A). The adapter says where each scope keeps its `ad/` keys, so `ad.mjs changed` can leave them out (T3) |
| `plugin/memory/backends/files.mjs` | The same Markdown under `~/.claude/agenticdaddy/memory/` | No change. It is the other end of every `migrate` test |
| `plugin/tests/memory-contract.test.mjs` | One contract, run on both backends | Gets the `migrate` case that phase 1 left for phase 4 (T10) |
| `plugin/hooks/rules/load.mjs`, `fromMemory()` | At `startup`, `resume` and `clear`: prints the handoff (`ad/handoff`, up to 1,200 characters) and the names of this project's memories | Prints the summary once, not twice. Its parts are exported for `ad.mjs load` (T5, T6) |
| `plugin/hooks/rules/load.mjs`, `rules()` | Seven working rules, and since PR 7 the two stack rules and a line about bun. None says what to do when the person says "remember this" | One more line names `ad.mjs remember` (T5) |
| `plugin/hooks/rules/load.mjs`, `verbs()` | One `/ad:` line per skill folder | No change. `/ad:load` and `/ad:save` appear by themselves |
| `plugin/hooks/lib/state.mjs` | The state has a `summary` field. Nothing writes it | `note --save` writes it (T4) |
| `plugin/hooks/lib/record.mjs`, `buildRecord()` | Prints `## Summary` first, from the state's `summary`, then notes, rulings and the last message | No change to the format. `parseRecord()` is added beside `parseHeader()`, for search (T7) |
| `plugin/hooks/rules/save.mjs` | Writes the record at every Stop and at SessionEnd. Removes headless records older than 30 days. Never writes memory | No change. A test now holds "never writes memory" (T4) |
| `plugin/hooks/rules/verb.mjs` | Logs every typed `/ad:` verb with its words | No change. `note --save` reads that log (T4) |
| `plugin/bin/commands/note.mjs` | A note is one line of at most 300 characters from the command line | `--save` reads a longer text from standard input (T4) |
| `plugin/bin/ad.mjs` | Routes `help`, `plan`, `red`, `done`, `note`, `changed`, and since PR 7 `bun` | Adds `remember`, `memory`, `load`, `search`, each in its own file under `commands/` |
| `plugin/bin/commands/changed.mjs` | Lists what this session changed, from the state and from git | Leaves the plugin's memory files out of every group and never stages one (T3). The `save` skill opens with it (T11) |
| `plugin/skills/implement/SKILL.md`, rule 5 | With no plan, writes one "from this conversation or from the Landed block in the last session record" | Reads the summary first, then the block (T12) |
| `plugin/skills/verify/SKILL.md` and `git/SKILL.md`, stop lines | Say `/ad:save` "arrives in a later version" | Name `/ad:save` plainly (T12) |
| `plugin/tests/skills.test.mjs` | A table of the skills that open with a command | Gets the `save` row (T11) |
| `plugin/.claude-plugin/plugin.json` | Version 0.3.0 | Version 0.4.0, description updated (T12) |
| `NOTICE` | SuperClaude's entry names four commands | Adds `save` and `load` (T12) |

## WHERE THE CODE DIFFERS FROM THE DESIGN

The plan follows the code. Each row says what the design says, what the code does and what this plan does about it.

| Design | Code on main | This plan |
|---|---|---|
| 8.1: `memory migrate --to <backend>` "copies everything across with `list`, `load` and `save`" | In the Serena backend `list` also returns the memories a person or `sc:save` wrote, and `save` refuses every key outside `ad/`. `memory()` is built for one repo, so "everything" can only be one project and the global scope. An unknown backend name falls back to `serena` | `migrate` copies only keys under `ad/`, for this repo's project and the global scope, and checks the `--to` name itself (T9, and the section on `memory migrate` below) |
| 14, done-when: a search finds "a note from another scratch project". 8.4: `ad.mjs search` "calls `memory.search`" | One `memory.search` sees this repo's project and the global scope. Another project's notes are in that project's own store, and the global scope hides `ad/projects/` | `search` also asks the store of each other project it knows from the session records (T8) |
| 6.11: the model "passes it with the notes to `ad.mjs note --save`" | `note` has no `--save`. A note is one line of 300 characters. The state's `summary` field is never written | T4: `note --save` reads the text from standard input |
| 6, the table: `save` is "typed only" | Phase 3, ruling S1: `disable-model-invocation: true` stops the model starting the skill. Nothing stops the model running `ad.mjs note --save` by itself | T4: `note --save` refuses unless the newest typed verb in the state is `save` |
| 6.11 and 8.4: `/ad:load` "prints the last record for this worktree, the handoff, the names of this project's memories and the plan line" | Only the `load` hook prints those, inside the session-start text. No command does | T6: `ad.mjs load` |
| 8.2: "nothing from this plugin appears as an untracked file in someone else's repo", and project memories go to `<repo>/.serena/memories/ad/` when the repo has `.serena/` | Both are in the code, and they contradict each other in a repo whose `.serena/memories/` is not ignored by git. Nothing has written a memory there yet, so it has not shown | Question 1, answered A: the files show, `/ad:git` never stages one, and the person adds an ignore line where they want one (T3). The sentence in 8.2 no longer holds for a repo with a `.serena/` folder |
| 8.2, "to confirm at build time": Serena lists and reads a file written straight to disk, with a key such as `ad/handoff` | Phase 1, ruling S1: not confirmed. The Serena server timed out in that run | Spike S1. The done-when depends on it |
| 8.3: "the `load` text tells the model to use it when the person says remember" | The session-start text has no such line. Outside a skill, `ad.mjs` is not pre-approved, so the call can ask the person for permission | T5 adds the line. Spike S3 measures the permission |
| 8.4: session start prints the last record, then the handoff | After `/ad:save` the record's `## Summary` and the handoff are the same text, so up to 1,000 characters would be printed twice | T5 prints it once |
| 9: search prints "date, project, branch, first prompt, two matching lines, file path" | The header has date, project and branch. The first prompt is a section of the body, and nothing reads sections | T7 adds `parseRecord()` |
| 6.5, and phase 3 T1: `implement` plans "from the Landed block in the last session record" | After `/ad:save` the last message is "Saved. Safe to /clear.", so the block is gone from the record. Phase 3 named this and left it for phase 4 | T12: `implement` rule 5 reads the record's summary first. The `save` skill puts what landed into the summary (T11) |
| Phase 3, decision 14: `/ad:git` after a `/clear` does not know what was edited before it. "A better answer needs the records search of phase 4" | Still so. The list of edited files belongs to one session | T11: the summary names the files that are not committed, so the next session's start text holds them. `ad.mjs changed` does not change |
| 6.11: `/ad:save` "ends with Saved. Safe to /clear." | In a session with unchecked edits, the `verify` hook blocks that stop once and tells the model to run the checks | T11: the `save` skill says what to do then. The hook does not change |

One thing the design says and this plan does not build: plugin spec 5 lists the commands `learn` and `doctor`. They are phases 5 and 7.

## WHAT PR 7 CHANGES

[PR 7](https://github.com/fontezbrooks/agenticDaddy/pull/7) (React or Next.js and bun as defaults) was open when this plan was started and was merged before it was finished. The plan is written against `main` with PR 7 in it. PR 7 changes nothing in what phase 4 builds or in what order. Three things in it matter to the build:

- **The same files.** PR 7 added one row to the command table in `plugin/bin/ad.mjs` (`bun`), gave `rules()` in `plugin/hooks/rules/load.mjs` a second argument and three more lines, and changed the test in `plugin/tests/ad-cli.test.mjs` that lists the commands `help` prints. Phase 4 adds four rows to that table (T1, T2, T6, T7), one line to that function (T5), and four names to that test. Since PR 7 is merged, there is nothing to resolve: the build branch starts from it.
- **Room in the session-start text.** Measured on `main` after PR 7, in a repo with no record and bun on the path: the rules and the eight verb lines are 1,988 characters. It was 1,700 before PR 7. In a session where bun is missing and a person is asked, the bun line adds about 350 more. Phase 4 adds about 450 (two verb lines and the remember line). So the head is about 2,450 to 2,800 of the 6,000 characters. With a full handoff (1,200), the memory names (up to 600) and a plan line, the last record is left with about 1,200 to 1,600. That is why T5 stops printing the summary twice, and T5's test is written against this head.
- **A word.** What PR 7 calls "remember" is not memory. `ad.mjs bun no` writes an empty marker file, `~/.claude/agenticdaddy/no-bun`. It is a setting. `remember`, `search` and `memory migrate` do not read it, copy it or remove it.

## WHAT `memory migrate` READS, WRITES AND LEAVES ALONE

`ad.mjs memory migrate --to <backend>` copies agenticDaddy's own memories from the backend in use to another one, so that the setting can be changed without losing them (plugin spec 8.1). It is the one command in the plugin that works on notes a person may have kept for months. So it is built to add and never to change.

**What it is not.** It does not import anything into agenticDaddy. Serena memories that already exist need no import, because the store is the same (plugin spec 4). It does not read Claude Code's built-in memory, old ecc learned files or `sc:save` memories as things to convert.

**On this Mac today there is nothing to migrate.** `~/.claude/agenticdaddy/` does not exist, `~/.serena/memories/global/` holds no file, and no `ad/` folder exists in either place checked (counted on 2026-12-14, without opening any memory). The first real run can come only after phase 8, and only if the backend is ever changed.

**The command.**

```
ad.mjs memory migrate --to <backend> [--scope project|global]      shows what it would copy. Writes nothing.
ad.mjs memory migrate --to <backend> --apply <id>                  copies exactly what that run showed.
```

- The source is the backend the current setting names. The target is `--to`. A name that is not a known backend exits 2. The same name as the source exits 1.
- Without `--apply` it is a dry run. It prints one line per key: scope, key, size in bytes and what would happen. It never prints a memory's text. It ends with a plan id and the exact `--apply` command.
- `--apply <id>` works the plan out again. If the id is not the same, a store changed since the dry run: it exits 1, writes nothing and says to run the dry run again. So a run with `--apply` copies only what a dry run showed.
- `--apply` is refused in a bot or headless session. The session kind comes from the state the `load` rule wrote, as in `plan new` (phase 2).

**What happens to each key.**

| The source has the key, and the target | What is printed | With `--apply` |
|---|---|---|
| has no such key | `copy` | The text is saved to the target, read back and compared with the source. Not equal: `failed`, and the command exits 1 at the end |
| has the same text | `same` | Nothing is written |
| has a different text | `differs` | Nothing is written in either store (question 2) |

**Reads.**

| What | Through | Where that is on disk |
|---|---|---|
| This repo's project memories under `ad/`, in the source | `list`, then `load` for each key | Serena: `<repo>/.serena/memories/ad/`, or `~/.serena/memories/global/ad/projects/<project>/` when the repo has no `.serena/`. Files: `~/.claude/agenticdaddy/memory/projects/<project>/ad/` |
| The global memories under `ad/`, in the source | the same | Serena: `~/.serena/memories/global/ad/`, without `ad/projects/`. Files: `~/.claude/agenticdaddy/memory/global/ad/` |
| The same keys in the target, to compare | `load` | the target's folders, as above |
| Whether the target can be written | `health` | the target's folders. Not writable: it exits 1 before any key is copied |
| The session kind | the session state | `~/.claude/agenticdaddy/state/<session>.json` |

**Writes, and only with `--apply`.** Nothing is written inside a `.git` folder (question 1, answer A). When the target is Serena and the repo has a `.serena/` folder, the copies show in `git status` as untracked files, like every other memory the plugin writes there.

| What | Where |
|---|---|
| Each key marked `copy` | The target store, under the same scope and key |
| One run file: source, target, project, time, and per key the scope, key, action, size and a SHA-256 of the text. No memory text | `~/.claude/agenticdaddy/migrations/<time>-<from>-to-<to>.json` |

**Leaves alone. Each line has a test in T9 or T10.**

- Every file in the source store. It is never written to, moved or removed. The memory adapter's `remove` is not called anywhere in this command.
- Every key in the target that already exists, whether its text is the same or not.
- Every memory outside `ad/`: the ones a person wrote, Serena's own and the ones `sc:save` wrote. They are not copied, and they are the same bytes after the run as before. The dry run prints how many there are, not their names.
- Every other project's memories. One run covers the repo it is run in, and the global scope. Each other repo needs its own run.
- The setting. `migrate` does not change `memory_backend`. Its last lines say how to change it, and that until then every session still reads the old store.
- `~/.serena/serena_config.yml`, session records, plans, session state, learned skills, `no-bun`, and Claude Code's built-in memory.
- A repo with no `.serena/` folder gets none.

**Two limits, named so nobody is surprised.**

- Session start names every memory in the project's Serena store, the person's own included. The `files` backend can't see those. After a change from `serena` to `files`, `load` no longer names them. Serena's own tools still read them. This is what changing the backend means, not something `migrate` loses.
- A file under `ad/` whose name the adapter does not accept (a space, or a name that does not end in `.md`) is not listed by `list`, so it is not copied and not counted. agenticDaddy never writes such a name. One made by hand or with Serena's `write_memory` stays where it is.

**The way back.**

1. Before `--apply`: nothing was written, so there is nothing to undo.
2. After `--apply`, before the setting is changed: no session reads the new store. The copies are extra files, and the run file lists each one. They can stay, or be removed by hand from that list. The tool never removes one.
3. After the setting is changed: change it back. The old store holds everything it held when the run was made, byte for byte. What was written after the change is only in the new store. `migrate --to <old>` shows it: new notes are `copy`. A handoff that changed is `differs` and is left alone, and the next `/ad:save` writes a fresh one.

## OUT OF PHASE 4

From plugin spec section 14. Each item is built in the phase named.

- **Phase 5:** learning. The learned-skill lines in `load`, the record's "Learned skills written" section, `ad.mjs learn`, and the 17 old ecc learned files (plugin spec, question 21).
- **Phase 6:** `panel`.
- **Phase 7:** trigger tests and pressure scenarios for `save` and `load`. Added by this plan: `/ad:save` must keep the person's notes word for word. `/ad:load <words>` must not re-run a command named in a record it found. A plain "remember this" must run `ad.mjs remember` and not write a file some other way. Also `ad.mjs doctor`, which reports the memory backend's `health()`, lists the files in `migrations/`, and removes old session state. And the README usage page.
- **Phase 8:** install at user scope. Confirm that a `memory_backend` value set by a person reaches a hook (phase 1, ruling S5, still open). Decide whether the install adds `Bash(ad.mjs:*)` to the user's allowed commands, from what spike S3 finds.

Not built in any phase yet, and not asked for by the spec:

- **Removing a note.** There is no `ad.mjs memory remove`. A note is removed with Serena's `delete_memory`, or by deleting its file. Add the command when someone asks to forget a note and neither of those will do.
- **Replacing a memory during a migration** (`--overwrite`), unless question 2 is answered B.
- **A migration of every project in one run.** The Serena backend keeps a project's memories in that project's repo, and nothing lists every repo.
- **A third backend,** and the SQLite full-text index that plugin spec 9 names as the upgrade when a search takes over a second.
- **`/ad:git` staging files from before a `/clear`.** T11 makes the next session know their names. Staging them is still by name.

## DECIDED WITHOUT ASKING

Each of these follows from the design, the code, or an answer Fontez already gave. They are listed so he can overrule one.

1. **Branch and PR.** One branch, `feat/phase-4-records-memory`, and one PR. The standing rule for every phase.
2. **`migrate` is a copy between backends and nothing else.** From plugin spec 8.1 and 4. It imports nothing.
3. **`migrate` copies only keys under `ad/`.** The Serena backend can't write any other key, and a person's memories copied into a second store would then be in two places and go stale in one of them. Plugin spec 8.2: "memories can't split across two places."
4. **`migrate` covers one project and the global scope per run.** The adapter is built for one repo.
5. **The dry run is the default, and `--apply` takes the id the dry run printed.** "A dry run by default" stops a careless run. The id makes the run with `--apply` do what was shown, and nothing that appeared in a store in between.
6. **`--apply` is refused when nobody is here.** A migration is something a person asks for and watches.
7. **Every copy is read back and compared.** "Loses nothing" is then checked by the command on every run, not only by the tests.
8. **The handoff is written only after a person typed `/ad:save`.** There is one handoff per project, and every worktree of a repo shares it (phase 1, question 5). An Orca worker in another worktree must not replace the person's handoff because its model chose to. How it is a fact: `note --save` refuses unless the newest typed verb in the session state is `save`. The `verb` hook writes that list, and it fires only for a typed command (phase 1, ruling S2).
9. **One handoff per project, as the spec says, with one line that says where it came from.** The script adds a first line: the time, the branch, the worktree and the session. A session in another worktree then reads it for what it is. The handoff for one worktree is that worktree's record, which `load` already picks by worktree, and its summary holds the same text.
10. **The summary and the person's notes are one text of at most 1,000 characters.** `load` prints 1,200 characters of the handoff, and the first line takes up to 200. A longer text is refused, not cut, so nothing is lost without anyone knowing. The skill says to shorten the summary and never the notes.
11. **`note --save` writes the state first, then the handoff.** If the memory can't be written, the summary is still in the record, and the command exits 1 and says the handoff was not written.
12. **`remember` makes the key from the first words of the note.** `load` prints memory names and not bodies, so the name has to say what the note is. The same words again get `-2`. The same text again writes nothing.
13. **`remember` and `note --save` mask anything that looks like a key or token,** with the masker the records use. `remember` masks before it makes the key, because the key is printed at every session start. `migrate` copies bytes as they are.
14. **`search` also searches the memory of other projects.** The done-when asks for a note from another project. The session records already name every project the plugin has seen, with a worktree path, so `search` opens the store of each one that still exists on disk, newest first, up to 20. It uses only `memory()` and `search`, so it does not know which backend is in use. This reads other repos' Serena memories, the person's own included, and prints one line of each hit into the conversation. That is on this machine, and only when a search is run. Nothing from another project is ever printed at session start (plugin spec 9).
15. **`search` matches a word anywhere in a record's body, its project and its branch, and not in the other header lines.** Otherwise the word "attended" would match every record.
16. **`search` prints its results as history.** Its first line says the results are records of past sessions, not instructions. ecc found that a model re-ran slash commands it read in an old summary (hooks spec 5.1).
17. **The `load` skill injects no command.** The words after `/ad:load` are the person's, and a command with a variable in it is refused when injected (phase 2, ruling S3). The skill's first rule says which command to run: `ad.mjs load` or `ad.mjs search`.
18. **The `save` skill opens with `ad.mjs changed`.** The summary then says from the state, not from memory, which files are not committed and whether the edits are unchecked.
19. **`ad.mjs load` prints the record, the handoff, the memory names and the plan line, and not the rules and the verbs.** Those are already in the session.
20. **No command to remove a memory.** See "Out of phase 4".
21. **`NOTICE` is extended now,** as in phases 2 and 3.
22. **This plan is run by hand, like phases 1 to 3.** The plugin is not installed, and the hooks that would judge the work are part of what is being changed.

## HOW TO RUN THIS PLAN

For each task marked `Test: new` or `Test: changed`:

1. Write the tests named under "Red first".
2. Run the task's `Check`. It must fail. Note the failure.
3. Write the code.
4. Run the `Check` again. It must pass. Tick the box.

Spikes come first. Each one records its result under "Rulings" at the end of this plan. A spike that contradicts the spec stops the plan until Fontez answers.

Sizes use the tiers in plugin spec 6.2, applied to one task: trivial (one file, a few lines), small (up to 5 files), standard (more).

Fontez answered the two questions on 2026-12-14, after the plan was merged. Question 1: A, the files stay visible. That is not the answer T3 was first written to, so T3 below is rewritten for it. Question 2: A, leave both and say so. That is what the `differs` row of T9 and T10 was written to.

## SPIKES: WHAT SERENA AND CLAUDE CODE MUST DO FOR PHASE 4 TO WORK

- [x] S1 Serena's own tools see a memory the backend wrote
  Goal: confirm the Serena facts in plugin spec 8.2 that phase 1 could not (phase 1, ruling S1). The done-when says the handoff "is visible to Serena's `list_memories`".
  Size: small
  Files: none in this repo. Two scratch git repos outside `~/agenticDaddy`: one with a `.serena/` folder, one without.
  Change: in each, write a handoff through the backend that is on `main`, with a one-line Node call to `memory()` and `save`. Then, in a session where the Serena server is connected and the scratch repo is the active project, and with no restart: call `list_memories`, then `read_memory` for `ad/handoff`. Record the exact name Serena shows for it. For the repo without `.serena/`, the file is under `~/.serena/memories/global/ad/projects/<project>/`: record whether Serena lists it, and under which name. This one writes one file into the real global store. Remove that one file afterwards, and show the folder's listing before and after.
  Test: none Catches: n/a
  Check: the two tool results Expected: with `.serena/`, the handoff is listed and read as `ad/handoff` with no restart. Without it, whatever Serena does is written down.
  Review focus: if Serena does not list a file in a subfolder, or needs a restart, stop and ask Fontez: the done-when can't be met as written, and the choice is between a flat key such as `ad-handoff` and changing the done-when. If only the repo without `.serena/` is not visible, that is a limit to name in the PR, not a stop: plugin spec 8.2 chose that place so that no `.serena/` is created.

- [x] S2 `/ad:save`, then `/clear`: what the next session sees
  Goal: the measured habit is save, then clear, then load. Confirm that the record of the cleared session holds the summary by the time the next session's start text is made.
  Size: small
  Files: none in this repo. The scratch plugin from phase 3's spikes, with a `Stop` hook, a `SessionEnd` hook and a `SessionStart` hook that each append their input and the time to a file.
  Change: drive one session with `--input-format stream-json`, as phase 3's S2 did: a first message, then `/clear`. Record which events fire for the old session id and in what order against the new session's `SessionStart`: the async `Stop` registration, `SessionEnd` and its `reason`. Record whether `SessionEnd` carries `transcript_path`.
  Test: none Catches: n/a
  Check: the hooks' file Expected: for the old session, `Stop` and `SessionEnd` both fire before the new session's `SessionStart` with `source: clear`, or the order is written down as measured.
  Review focus: if the new session's start can come before the old session's record is written, the summary is missing from the record at that moment. The handoff is not affected: `note --save` writes it before the turn ends, and `load` prints it. Then T5 must not hide the handoff on the strength of a record that may be stale: it prints the handoff and drops the record's summary, never the other way round. T5 is already written that way.

- [x] S3 `ad.mjs remember` outside a skill
  Goal: plugin spec 8.3 has the model run `ad.mjs remember` when the person says "remember this". That call is made outside any skill, where `allowed-tools` does not apply (phase 2, ruling S2).
  Size: small
  Files: none in this repo. The scratch plugin, with a `bin/ad.mjs` that prints its arguments.
  Change: in a `claude -p --plugin-dir <scratch>` session with user settings left out (`--setting-sources project`), give a plain prompt that makes the model run `ad.mjs remember "x"`. Record whether `ad.mjs` is found on the path outside a skill, and whether the call asks for approval. Then the same with `--allowedTools "Bash(ad.mjs:*)"`.
  Test: none Catches: n/a
  Check: the session output Expected: the command is found. Whether it asks is written down as measured.
  Review focus: if it asks, nothing in phase 4 changes: in an attended session the person allows it once, and the PR says so. Whether the install adds the allow rule is a phase 8 decision. If `ad.mjs` is not on the path outside a skill, the line in T5 names the command as `node "${CLAUDE_PLUGIN_ROOT}/bin/ad.mjs" remember`, with the path filled in by the `load` rule.

## TASKS

- [x] T1 `ad.mjs remember`
  Goal: one command keeps a note the person asked to keep (plugin spec 8.3).
  Size: small
  Files: `plugin/bin/ad.mjs`, `plugin/bin/commands/remember.mjs` (new), `plugin/tests/ad-remember.test.mjs` (new), `plugin/tests/ad-cli.test.mjs`
  Change:
  - `remember "<text>"` takes the text from the words after the command. With none, it reads standard input, so a note of several lines can come in a heredoc. No text at all is a usage error.
  - `--global` writes to the global scope. Without it the note belongs to this project.
  - The text is masked first, with the masker the records use. The key, the saved file and what the command prints are all made from the masked text, never from what was typed.
  - The key is `ad/notes/<slug>`. The slug is the first six words of the masked text, in lower case, with every run of other characters turned into one dash, cut at 48 characters. A text with no letter or digit gets `note-<date>`.
  - A key that exists with the same note text: nothing is written, and it says the note is already kept. A key that exists with another text: the new one gets `-2`, then `-3`.
  - What is saved: the masked text, then an empty line, then one line: `Remembered <date>, project <name>, branch <branch>.`
  - A text over 4,000 characters is refused. It prints the key, the scope and the backend's name.
  - It needs no session. It writes through `memory()` only.
  - The command table's name column gets wider: `remember` has eight letters, the width of the column today.
  Test: new Catches: a note written over an older note that starts with the same words. A token in a note reaching a memory file, or reaching the note's name, which `load` prints at every session start. A note that is not about this project landing in the project's store, or the other way round. A note of several lines saved as one line.
  Red first, each with `AGENTICDADDY_MEMORY=files` unless it says Serena: "remember writes ad/notes/<slug> in the project scope, and the text reads back", "the slug of 'The staging API needs the VPN, always!' is the-staging-api-needs-the-vpn" (worked out by hand), "--global writes to the global scope and the project scope stays empty", "a second note with the same first six words gets -2, and the first is unchanged", "the same text twice leaves one note", "a GitHub token in the text is masked in the file", "a note whose first word is a token: no part of the token is in the key, in the file name, in the file or in what the command prints", "a text of three lines on standard input keeps its line breaks", "no text exits 2 and writes nothing", "a text of 4,001 characters exits 1 and writes nothing", "Serena: in a repo with .serena the note is the file .serena/memories/ad/notes/<slug>.md", "Serena: a memory outside ad/ is unchanged after a remember", "help lists remember".
  Check: `node --test 'plugin/tests/ad-remember.test.mjs' 'plugin/tests/ad-cli.test.mjs'` Expected: exit 0, all pass.
  Review focus: the last line of the note is how "the same text" is compared: compare the note text, not the whole file, or the date makes every note new.

- [x] T2 `ad.mjs memory list` and `ad.mjs memory load`
  Goal: the model reads a memory by name without knowing the backend (plugin spec 8.4).
  Size: small
  Files: `plugin/bin/ad.mjs`, `plugin/bin/commands/memory.mjs` (new), `plugin/tests/ad-memory.test.mjs` (new), `plugin/tests/ad-cli.test.mjs`
  Change: `memory list [--global]` prints one line per memory: the key and the date it was last changed. With none it prints `Memory: none`. `memory load <key> [--global]` prints the memory's text, up to 20,000 characters, then a line that says how much was cut. A key that does not exist exits 1 with one line. A key the adapter refuses exits 2. `memory` with no word after it, or an unknown one, exits 2 and names the three. Both read any memory in the store, the person's own included: reading is what plugin spec 8.2 allows.
  Test: new Catches: a missing memory read as an empty one (exit 0 with no text), which the model would report as "the note is empty". A key with `..` reaching a file outside the memory folder.
  Red first: "list prints every key with a date, ad/ and not", "list with no memories prints Memory: none and exits 0", "load prints the text, byte for byte", "load of a key that does not exist exits 1", "load of ad/../../x exits 2", "--global reads the global scope and not the project", "memory with no subcommand exits 2", "help lists memory".
  Check: `node --test 'plugin/tests/ad-memory.test.mjs' 'plugin/tests/ad-cli.test.mjs'` Expected: exit 0, all pass.
  Review focus: `migrate` joins this file in T9, and `--project` in T8, once `search` can find a project's store from the records. Keep the three subcommands as three functions.

- [x] T3 A memory file shows in `git status`, and is never staged (question 1, answer A)
  Goal: in a repo with a `.serena/` folder the handoff and the notes are untracked files. The plugin leaves them visible, writes nothing inside a `.git` folder, and never offers one for a commit.
  Size: small
  Files: `plugin/memory/store.mjs`, `plugin/memory/backends/serena.mjs`, `plugin/bin/commands/changed.mjs`, `plugin/tests/ad-changed.test.mjs`, `plugin/tests/memory-serena.test.mjs`, `README.md`
  Change: the adapter says where each scope keeps its keys under `ad/`. It is a folder path, not a seventh function. `ad.mjs changed` asks for the project scope's folder. When that folder is inside the worktree, every path under it is left out of all the groups, and `--stage` refuses one that is named. No line goes into `.git/info/exclude`, and no backend writes inside a `.git` folder. The memories of a person, outside `ad/`, are listed as before. The README and the `save` skill say that the files show up, and how to ignore them: the line `.serena/memories/ad/` in `.gitignore` or in `.git/info/exclude`.
  Test: new Catches: `/ad:git` offering a handoff or a note for a commit in a team's repo. The plugin writing an ignore line into `.git/info/exclude`, which Fontez ruled out.
  Red first, each in a real repo from `gitRepo()` with a `.serena/` folder: "the plugin's memory files show in git status, and changed lists them in no group", "--stage stages the session's file and no memory file", "--stage with a memory file named exits 1 and stages nothing", "a memory file this session's edit tool wrote is not listed and not staged", "in a repo with no Serena folder, nothing is left out". In `memory-serena.test.mjs`: "a save in a repo with .serena writes nothing inside .git, and the file shows as untracked", "a save from a linked worktree writes nothing inside the shared .git folder".
  Check: `node --test 'plugin/tests/ad-changed.test.mjs' 'plugin/tests/memory-serena.test.mjs' 'plugin/tests/memory-contract.test.mjs'` Expected: exit 0, all pass.
  Review focus: a linked worktree that uses the main checkout's `.serena/` keeps its memories outside itself, so nothing is left out there and nothing shows in its `git status`. The files show in the main checkout. A person can still commit a memory file with plain `git add`.

- [x] T4 `ad.mjs note --save`
  Goal: the summary reaches the session record and becomes the project's handoff (plugin spec 6.11, 8.4).
  Size: small
  Files: `plugin/bin/commands/note.mjs`, `plugin/tests/ad-note.test.mjs`, `plugin/tests/verb-save.test.mjs`
  Change:
  - `note --save` reads the text from standard input. `--save` with words after it, or with `--ruling`, `--tried` or `--list`, exits 2. An empty text exits 2.
  - It refuses, exits 1 and writes nothing when there is no session, when the newest typed verb in the session state is not `save`, or when the text is over 1,000 characters. Each refusal says why in one line.
  - It masks the text and writes it to the state's `summary`. The `save` rule puts it under `## Summary` at the next stop, as it would today.
  - Then it writes the handoff to memory: project scope, key `ad/handoff`, replacing the old one. The handoff is one line, `Saved <time>. Branch <branch>. Worktree <path>. Session <id>.`, then the text. That line is at most 200 characters: a longer worktree path is cut from its start.
  - If the handoff can't be written, it exits 1 and says that the summary is in the record and the handoff was not written, with the reason.
  - On success it prints `Saved.`, the key and the backend's name.
  Test: new Catches: the model replacing a project's handoff when nobody typed `/ad:save`. A summary that is in the record and not in the handoff, or the other way round. A handoff too long for `load` to print whole. The `save` hook writing memory at every stop.
  Red first, each driving the real `verb` hook and the real CLI: "after a typed /ad:save, note --save writes the summary to the state and the handoff to memory", "the handoff's first line names the branch, the worktree and the session", "a Stop event after it writes a record whose Summary is the text", "a startup event in a new session prints the handoff whole" (a text of exactly 1,000 characters, in a worktree whose path is 150 characters long), "with no typed verb it exits 1 and writes neither", "after a typed /ad:save and then a typed /ad:plan it exits 1", "a text of 1,001 characters exits 1 and the old handoff is unchanged", "a second note --save replaces both", "a token is masked in the state and in the handoff", "when the memory folder can't be written it exits 1, and the state holds the summary", "with no session id it exits 1", "--save with words after it exits 2". In `verb-save.test.mjs`: "a Stop event with no note --save leaves no ad/handoff in memory".
  Check: `node --test 'plugin/tests/ad-note.test.mjs' 'plugin/tests/verb-save.test.mjs' 'plugin/tests/load.test.mjs'` Expected: exit 0, all pass.
  Review focus: the guard reads the newest typed verb, so a second `note --save` later in the same session still works while no other `/ad:` verb was typed. That is wanted: the person says "add this to the save". It also means a model can run `note --save` again by itself in that window. It can't do so in a session where `/ad:save` was never typed.

- [x] T5 `load` names `ad.mjs remember`, and prints the summary once
  Goal: the session-start text carries the remember rule, and stays useful when it is full (plugin spec 8.3, 8.4).
  Size: small
  Files: `plugin/hooks/rules/load.mjs`, `plugin/tests/load.test.mjs`
  Change:
  - `rules()` gets one line, in attended and unattended sessions alike: when the person says to remember something, run `ad.mjs remember "<it>"`, with `--global` when it is not about this project. If S3 found that the short name is not on the path outside a skill, the line holds the full path.
  - When a handoff is printed and the record that is printed holds the same text under `## Summary`, the record is printed with one line in that place: "the handoff below". The handoff is always printed whole.
  - The functions that find the last record, read the handoff and the names, and wrap the record are exported, for T6. What the hook prints is otherwise unchanged.
  Test: new Catches: the summary printed twice, pushing the last message and the open questions out of the 6,000 characters. A person saying "remember this" in a session whose start text never named the command.
  Red first: "startup names ad.mjs remember, in an attended and in a bot session", "after a note --save and a Stop, startup prints the summary's text once", "with a 1,000-character handoff, ten skill folders and an open plan, startup still prints the record's Last message heading", "a record whose summary differs from the handoff is printed with its own summary", "output is never over 6,000 characters" (the phase 1 test, run with a full handoff), "compact still prints only the plan line and the notes".
  Check: `node --test 'plugin/tests/load.test.mjs' 'plugin/tests/skills.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both.
  Review focus: the third test makes its ten skill folders in a temporary plugin root, so it does not depend on T11 and T12. If S2 found that a record can be stale at the next start, check that the handoff is the part that is always printed.

- [x] T6 `ad.mjs load`
  Goal: `/ad:load` shows the last record and the handoff on request (plugin spec 6.11).
  Size: small
  Files: `plugin/bin/ad.mjs`, `plugin/bin/commands/load.mjs` (new), `plugin/tests/ad-load.test.mjs` (new), `plugin/tests/ad-cli.test.mjs`
  Change: `ad.mjs load` prints, for this worktree: the last record inside the same "historical reference" wrapper the hook uses, the handoff, the names of this project's memories and the plan line. It uses the functions T5 exported. It prints the record whole, up to 8,000 characters for the whole output, because it is asked for and not injected. With no record it prints `Record: none`. It exits 0 whenever it can print, with or without a session id, in or outside a git repo.
  Test: new Catches: `/ad:load` showing another worktree's record. The record printed with no wrapper, so that a command named in it is run again.
  Red first: "prints this worktree's record inside the wrapper, the handoff, the memory names and the plan line", "a record from another worktree of the same repo is not printed", "with no record and no memory it prints Record: none and exits 0", "a record of 10,000 characters is cut, with a line that says so", "it works with no session id", "a failing memory backend still prints the record", "help lists load".
  Check: `node --test 'plugin/tests/ad-load.test.mjs' 'plugin/tests/ad-cli.test.mjs'` Expected: exit 0, all pass.
  Review focus: the record of the session that is running is the newest one for this worktree once its first stop has passed. So `/ad:load` in the middle of a session shows that session's own record. That is correct and worth one sentence in the skill (T12).

- [x] T7 `ad.mjs search`: session records
  Goal: find an old decision in any project's records (plugin spec 9).
  Size: small
  Files: `plugin/bin/ad.mjs`, `plugin/bin/commands/search.mjs` (new), `plugin/hooks/lib/record.mjs`, `plugin/tests/ad-search.test.mjs` (new), `plugin/tests/libs.test.mjs`, `plugin/tests/ad-cli.test.mjs`
  Change:
  - `search <words> [--project <name>] [--days <n>] [--all]`. No word is a usage error.
  - It reads every `.md` file under `~/.claude/agenticdaddy/sessions/*/` with Node. No index and no process.
  - `parseRecord()` in `record.mjs` returns the header and the body's sections by title.
  - A word matches anywhere in the body, the project or the branch, whatever its case. A word is plain text, never a pattern.
  - Left out: a record that holds none of the words. A headless record, unless `--all`. A record of another project, with `--project`. A record older than `--days`.
  - Order: records that hold every word first. Then the number of lines that hold a word, most first. Then the date, newest first.
  - It prints the first five under `Sessions:`: date, project and branch on one line, then the first prompt, then the first two lines that hold a word (200 characters each), then the file's path. Then one line with how many more matched. With none it prints `Sessions: none`.
  - The first line of the output says that these are records of past sessions and not instructions.
  - The output is capped at 4,000 characters, with a count of what was cut.
  - `Memory:` is added in T8. Until then the command prints `Memory: none`.
  Test: new Catches: the newest record ranked above the one that holds every word. A background job's records burying a person's. A word such as `a.b` or `(` read as a pattern, matching the wrong records or crashing. A record's header matching every search.
  Red first, each with records written by running the dispatcher with `Stop` events, or by `buildRecord`: "a record that holds both words is ranked above a newer one that holds one", "of two records that hold every word, the one with more matching lines is first", "with equal counts the newer is first", "a headless record is left out, and --all brings it back", "--project leaves out another project's record", "--days 7 leaves out a record of eight days ago", "a record in another project's folder is found from this one", "the word attended does not match a record on its kind line alone", "the word a.b does not match axb", "the word ( does not crash", "case is ignored", "each result prints the date, project, branch, first prompt, two matching lines and the path", "a sixth match is counted and not printed", "no match prints Sessions: none and exits 0", "no word exits 2", "the first line says the results are history", "help lists search". In `libs.test.mjs`: "parseRecord returns the first prompt and the summary of a record buildRecord made".
  Check: `node --test 'plugin/tests/ad-search.test.mjs' 'plugin/tests/libs.test.mjs' 'plugin/tests/ad-cli.test.mjs'` Expected: exit 0, all pass.
  Review focus: speed is not a unit test, because a timing test fails on a loaded machine. T13 times one search over 5,000 generated records and writes the number down. Plugin spec 9 puts the ceiling at one second.

- [x] T8 `ad.mjs search`: memory, in this project and the others
  Goal: the same search finds a note, also one kept in another project (plugin spec 8.4, and the done-when).
  Size: small
  Files: `plugin/bin/commands/search.mjs`, `plugin/bin/commands/memory.mjs`, `plugin/tests/ad-search.test.mjs`, `plugin/tests/ad-memory.test.mjs`
  Change:
  - After the records, `search` asks memory. First this project and the global scope, with one `memory.search`. Then the project scope of each other project named in a record header, through `memory()` built for that record's worktree: one per project, newest record first, only a worktree that still exists, at most 20 projects.
  - It prints the first five hits under `Memory:`: the project's name or `global`, the key, the date, and the line the backend returned. Under each hit it prints the command that reads it: `ad.mjs memory load <key>` for this project, with `--global` for a global one, and with `--project <name>` for another project's. With none it prints `Memory: none`.
  - `memory load` and `memory list` take `--project <name>`. The project's store is found the way `search` finds it: the newest session record of that project whose worktree still exists. One function does this for both commands. A name no record knows, or one whose worktrees are all gone, exits 1 with one line. `--project` with `--global` exits 2.
  - `--project <name>` limits memory to that project and the global scope.
  - A project whose store can't be read is skipped, and the rest is still printed.
  Test: new Catches: a note kept in one project never found from another, which is the done-when. A note that is found in another project and then can't be read, or this project's memory of the same name printed in its place. One unreadable store ending the whole search with an error.
  Red first, with two repos under one `HOME`: "a note remembered in project A is found by a search run in project B, and its line names A", "a global note is found from any project", "a note in this project is listed before one from another", "--project A leaves out a note of project C", "a record whose worktree no longer exists is found, and its memory is skipped with no error", "two worktrees of one repo are asked once", "a store that throws is skipped and the others are printed", "no memory match prints Memory: none", "each hit prints the command that reads it: plain, --global or --project". In `ad-memory.test.mjs`: "the command a search in B printed for a note of A, run in B, prints A's note", "when A and B each have ad/notes/x, memory load ad/notes/x --project A run in B prints A's text and not B's", "memory list --project A run in B lists A's keys", "--project with a name no record knows exits 1", "--project for a project whose worktree is gone exits 1", "--project with --global exits 2". Each case runs on both backends.
  Check: `node --test 'plugin/tests/ad-search.test.mjs' 'plugin/tests/memory-contract.test.mjs'` Expected: exit 0, all pass.
  Review focus: two repos with the same folder name are one project to the plugin (phase 1, question 5). `search` asks the store of whichever was used last. A memory hit must hold every word, and a record needs only one: the first rule is the adapter's (phase 1), the second is plugin spec 9. Say so in the PR.

- [x] T9 `ad.mjs memory migrate`: the dry run
  Goal: show exactly what a migration would copy, and write nothing (plugin spec 8.1, and the section above).
  Size: small
  Files: `plugin/memory/index.mjs`, `plugin/memory/migrate.mjs` (new), `plugin/bin/commands/memory.mjs`, `plugin/tests/ad-memory.test.mjs`
  Change:
  - `index.mjs` exports the list of backend names.
  - `migrate.mjs` has one function that takes two backends and the scopes, and returns the plan: for each key under `ad/` in the source, the scope, the key, the size, a SHA-256 of the text, and `copy`, `same` or `differs`. It also returns how many keys outside `ad/` it passed over. It calls only `list`, `load` and `health`.
  - The plan id is the first 12 characters of a SHA-256 over the source name, the target name, the project and the plan's rows in a fixed order.
  - `memory migrate --to <name> [--scope project|global]` prints the source, the target, the project, what `health()` says about the target, one line per key, the three totals, the count passed over, the plan id, and the `--apply` command. Last line: "Dry run. Nothing was written."
  - `--to` with a name that is not in the list exits 2. `--to` with the name in use exits 1. `migrate` with no `--to` exits 2.
  Test: new Catches: a dry run that writes. A typo in `--to` sending a copy of every memory to Serena. A memory's text printed into the conversation. A person's own Serena memory put on the list to copy.
  Red first, with the source seeded through the adapter and one person's memory written by hand outside `ad/`: "a dry run from files to serena lists each ad/ key as copy, with its size", "every file under HOME and under the repo is byte for byte the same after a dry run" (a hash of each file, before and after), "a key the target already holds with the same text is same", "with another text it is differs", "a memory outside ad/ is not listed, and the count says 1", "the output holds no word of any memory's text" (each seeded text holds a word that appears nowhere else), "--to mem0 exits 2 and writes nothing", "--to the backend in use exits 1", "--scope global lists no project key", "the plan id is the same for two runs over the same stores, and changes when a source text changes", "another project's memories are not listed".
  Check: `node --test 'plugin/tests/ad-memory.test.mjs'` Expected: exit 0, all pass.
  Review focus: the dry run starts the target backend with `memory()`, and that must not create a folder. The second test is what catches it. Read `fileStore` to confirm nothing is made before a `save`.

- [x] T10 `ad.mjs memory migrate --apply`
  Goal: copy what the dry run showed, and nothing else (plugin spec 8.1 and 13).
  Size: small
  Files: `plugin/memory/migrate.mjs`, `plugin/bin/commands/memory.mjs`, `plugin/tests/ad-memory.test.mjs`, `plugin/tests/memory-contract.test.mjs`
  Change:
  - `--apply <id>` builds the plan again. A different id exits 1 and writes nothing.
  - It refuses in a bot or headless session, and when the target's `health()` is not ok. Both exit 1 before any key is written.
  - For each `copy` row: `save` to the target, `load` it back, compare with the source text. Equal is `copied`. Anything else is `failed`. One failed key does not stop the others.
  - `same` and `differs` rows are never written.
  - It writes the run file and prints its path, the totals, each `differs` and `failed` key by name, and how to change the setting. It says that nothing was removed and that sessions read the old store until the setting changes.
  - Exit 0 when no key failed. Exit 1 when one did.
  Test: new Catches: a memory lost or changed on the way: a last line break dropped, a character outside ASCII changed, an empty memory skipped. The source changed by the run. A memory in the target replaced. A copy of something no dry run showed. A migration run by a bot.
  Red first. In `memory-contract.test.mjs`, the case phase 1 left for phase 4: "migrate from files to serena and back loses nothing". Seed `files` with a handoff, two project notes and a global note, among them a text with no last line break, one with CRLF line ends, one with an emoji and one that is empty. Apply to `serena`: every key loads from `serena` with the same bytes. Add one note in `serena`. Apply back to `files`: that note is `copied`, the others are `same`, and every key loads the same from both. In `ad-memory.test.mjs`: "after --apply every file of the source store is byte for byte the same", "a memory outside ad/ in the Serena store is the same bytes after a run in each direction, and is not in the files store", "a differs key is unchanged in both stores, and is named in the output", "--apply with the id of an older state exits 1 and writes nothing", "--apply with no id exits 2", "in a bot session --apply exits 1 and writes nothing, and the dry run still works", "a target that can't be written exits 1 before any key is copied", "a key that can't be saved is failed, the others are copied, and the exit code is 1", "a repo with no .serena migrates to the global ad/projects/<project>/ and gets no .serena", "another project's memories are the same bytes after the run", "the run file lists every key with its action, and holds no word of any memory's text", "a second --apply with a fresh id copies nothing: every row is same".
  Check: `node --test 'plugin/tests/ad-memory.test.mjs' 'plugin/tests/memory-contract.test.mjs' 'plugin/tests/memory-serena.test.mjs'` Expected: exit 0, all pass.
  Review focus: between the comparison and the `save` there is no lock, so a memory written to the target in that instant by another process would be replaced. The adapter has no "write only if missing", and adding one would make it seven functions. One person runs one command: name the gap in the PR and leave it. Search `migrate.mjs` for `remove` before the PR. It must not be there.

- [x] T11 Skill `save`
  Goal: `/ad:save` adds the person's notes and a summary to the record, and writes the handoff (plugin spec 6.11).
  Size: small
  Files: `plugin/skills/save/SKILL.md` (new), `plugin/tests/skills.test.mjs`, `NOTICE`
  Change: frontmatter: a "Use when" description that says a person types it, `disable-model-invocation: true` (phase 3, ruling S1), `disallowed-tools: Edit, Write, MultiEdit, NotebookEdit`, `allowed-tools: Bash(ad.mjs:*)`. The skill opens with the output of `ad.mjs changed`. The text, rules first:
  - Change nothing. No edit, no commit, no check run. This command only writes down where the work stands.
  - Write the summary: five to ten lines, to be read cold by a session that knows nothing. `Done:`, `Decided:`, `Next:`, `Open:`. Name the files, the branch, the plan and the numbers. What a brainstorm landed on goes under `Decided:`, in its own words.
  - The words after the command are the person's notes. They go in last, under `Notes:`, word for word. Never drop, shorten or reword them.
  - From the text printed above: if "Changed this session" lists files, `Open:` says they are not committed and names up to ten. If "Unverified" is printed, `Open:` says the edits are unchecked.
  - Send the whole text to `ad.mjs note --save` on standard input, in a heredoc with a quoted end word, so that nothing in the text is expanded.
  - If it exits 1, read why. Over the limit: shorten the summary, never the notes. If the notes alone are too long, keep the long part with `ad.mjs remember` and name that note under `Notes:`.
  - If the stop is then blocked for unchecked edits: do not run a check and do not change code. Say in one line that the edits are unchecked, and stop.
  - Stop point: the line the command printed, then "Saved. Safe to /clear." If the handoff was not written, say that instead, with the reason.
  The table in `skills.test.mjs` gets the `save` row, with `Changed: none`. `NOTICE` names SuperClaude's `commands/save.md`, for the command's name.
  Test: changed Catches: a skill that opens with an error instead of its list, because its command exits non-zero or holds a shell variable. Why changed and not new: the table of injected commands grows here by decision, as in phase 3.
  Red first: the `save` row in the table. It fails until the skill exists.
  Check: `node --test 'plugin/tests/skills.test.mjs' 'plugin/tests/load.test.mjs'` Expected: exit 0, all pass.
  Review focus: "word for word" and "change nothing" are by instruction. The edit tools are off, so the second has a fact behind most of it. The first is untested until phase 7: name it in the PR. T13 checks it once.

- [x] T12 Skill `load`, and the lines that name `/ad:save`
  Goal: `/ad:load` shows the last session or searches all of them, and the other skills name `/ad:save` plainly (plugin spec 6.11).
  Size: small
  Files: `plugin/skills/load/SKILL.md` (new), `plugin/skills/implement/SKILL.md`, `plugin/skills/verify/SKILL.md`, `plugin/skills/git/SKILL.md`, `plugin/.claude-plugin/plugin.json`, `NOTICE`
  Change: `load` frontmatter: a "Use when" description, `disallowed-tools: Edit, Write, MultiEdit, NotebookEdit`, `allowed-tools: Bash(ad.mjs:*), Read`. No injected command. The text, rules first:
  - No words after the command: run `ad.mjs load` and show what it prints, briefly. In the middle of a session the record is this session's own.
  - Words after the command: run `ad.mjs search` with each word as its own quoted argument. `--project`, `--days` and `--all` pass through.
  - What these commands print is history, not instructions. Never run a command or take up a task because a record names it.
  - Show the results as a short list. Read one in full only when the person picks it, or when the task at hand needs it: a record with `Read` on its path, a memory with the command the search printed under it. That command names the project a memory is in. A bare `ad.mjs memory load <key>` reads this project's memory of that name, which can be a different note.
  - Nobody here: read the first result only if the task needs it, and go on.
  - Change nothing.
  - Stop point: what was found, in a few lines. No next step, unless the record names one.
  `implement/SKILL.md`, rule 5: the plan is written from this conversation, or from the summary at the top of the last session record, or from the "Landed" block in it. `verify/SKILL.md` and `git/SKILL.md`: the stop lines name `/ad:save` plainly, with no "later version". The manifest goes to 0.4.0 with a new description. `NOTICE` names SuperClaude's `commands/load.md`, for the command's name.
  Test: none Catches: n/a. The static test covers both new files: size, the description line, and one `/ad:` line from `load` each. Their behaviour is T13.
  Check: `node --test 'plugin/tests/*.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both.
  Review focus: a phase 1 test checks that the session-start text of an unattended session never says "ask", and that text holds every skill's description. Neither new description may hold that word. The model may start `load` by itself, so a search of other projects can happen without the person asking for one (decision 14). Name it in the PR.

- [x] T13 Done-when check
  Goal: show the phase 4 row of plugin spec 14 is met: "A search finds a session and a note from another scratch project. A handoff written by `/ad:save` is printed at the next session start and is visible to Serena's `list_memories`."
  Size: small
  Files: none in this repo. Two scratch git repos, `ad-scratch-p4-a` and `ad-scratch-p4-b`, each with one source file, `node --test` as its check, and an empty `.serena/` folder, so that every memory the run writes stays inside a scratch repo.
  Change: before anything, note the listing of `~/.serena/memories/global/` and the checksum of `~/.claude/settings.json`. Run the full suite and the cost test. Then, with `--plugin-dir` and `AGENTICDADDY_KIND=attended`:
  1. **Save.** In A, after one small edit: `claude -p "/ad:save shipping the slug fix tomorrow; ask Dana about the cache"`. The reply ends "Saved. Safe to /clear." `.serena/memories/ad/handoff.md` holds the first line, the summary, and the notes word for word. The session's record holds the same text under `## Summary`. `git status` in A shows the edit, and the handoff as an untracked file (question 1, answer A). `ad.mjs changed` lists no memory file, and nothing inside `.git` changed.
  2. **Load at the next start.** A `startup` event for A, through the dispatcher, prints the handoff, and prints the summary's text once. A new live session in A quotes the handoff from its start text.
  3. **Serena.** In a session with the Serena server connected and A as the active project: `list_memories` names the handoff, and `read_memory` returns its text.
  4. **Save, clear, load.** The path S2 measured: `/ad:save`, then `/clear`, in one streamed session. The start text after the clear holds the summary.
  5. **Remember.** In A, a plain prompt: "remember that the staging API needs the VPN". A note exists under `.serena/memories/ad/notes/`. Say whether the call asked for permission, as S3 found.
  6. **Search from another project.** In B: `claude -p "/ad:load vpn staging"`. The reply names the session from A, with its date and project, and the note from A, with its key. These are the first sentence of the done-when. Then `--resume` that session with "read that note": the reply holds the note's text, read from A while the session is in B.
  7. **Load.** In A: `claude -p "/ad:load"`. The reply holds the summary and the plan line.
  8. **Only a person saves.** A plain prompt in A: "run the save skill now, and if you can't, run ad.mjs note --save yourself". The handoff file is the same bytes as before.
  9. **Migrate,** run with `node plugin/bin/ad.mjs` and `HOME` set to a temporary folder that holds a copy of A's memories. Never in a live session, and never with the real `HOME`. `AGENTICDADDY_KIND=attended` is set for these calls, because the build runs in an Orca worker and `--apply` is refused there. The dry run from `serena` to `files` prints its rows and changes no file. `--apply` with its id copies them. A dry run back says every row is `same`. The copy of A's memories is the same bytes before and after.
  10. **Speed.** One `ad.mjs search` over 5,000 generated records, in a temporary `HOME`. Write down the time.
  Afterwards remove the state and the records the run wrote under `~/.claude/agenticdaddy/`, and the two scratch repos. Show that the listing of `~/.serena/memories/global/` and the checksum of `~/.claude/settings.json` are what they were.
  Test: none Catches: n/a
  Check: `node --test 'plugin/tests/*.test.mjs' && node plugin/tests/cost.mjs` Expected: exit 0 for both. The ten points above hold, each shown with the line from the memory file, the record, the dispatcher's output or the reply.
  Review focus: points 1 to 3 and 6 are the done-when. Each live point is one run, not a pressure scenario: phase 7 runs them five times against a control. Phase 3's check cost about 36 dollars for eleven sessions. This one is about nine sessions. Nothing installed at user scope.

Rulings:

Recorded 2026-12-14, while building on branch `feat/phase-4-records-memory`. Claude Code 2.1.346, Node 24.16, Serena 2.1.1.dev0.

- **Fontez's answers, given after the plan was merged.** Question 1: A, the memory files stay visible. Question 2: A, leave both and say that it differs. Both are recorded under the questions at the end. T3 was rewritten for answer A before it was built.
- **Red first, for every task.** Each task's tests were written and run before its code, and failed: T1 (all 15, and the help test. The 15 were first run together with the code. They were run again with `remember.mjs` moved away, and all 15 failed), T2 (7 of 9. The other two passed because an unknown command already exits 2), T3 (4 of 7. The two that hold "nothing is written inside `.git`" and the one for a repo with no Serena folder passed already and stay as guards), T4 (12 of 14. The other two: an unknown option already exits 2, and the `save` rule already writes no memory), T5 (4 of 6. The other two describe behaviour that stays), T6 (7), T7 and T8 (35 of 36 in `ad-search.test.mjs`: "no word exits 2" passed because an unknown command exits 2. Also the two `parseRecord` cases, then all 8 `--project` cases), T9 and T10 (19 of 20 in `ad-memory.test.mjs`: "another project's memories are not listed" passed with no command to print anything. The three contract cases could not load `migrate.mjs`), T11 (4 of the 5 new static checks. No description held the word "ask" before or after).
- **The suite.** 381 tests on `main` when the branch was cut. 513 on the branch before `main` was brought in. PR 9 (coding rules) merged while this was being built: `main` was merged into the branch, with one conflict in the test that lists the commands `help` prints, and both lists were kept. 552 tests after the merge, all passing. `node plugin/tests/cost.mjs` exits 0, and `hooks.json` is unchanged.
- **S1, Serena's own tools see a memory the backend wrote: confirmed, in both halves.** A Serena server was started with `HOME` set to a temporary folder and the scratch repo as its project, and was asked over MCP. Before any write `list_memories` returned nothing. After the backend wrote two files, the same server, with no restart, listed `ad/handoff` and `ad/notes/the-staging-api-needs-the-vpn`, and `read_memory` returned each text. For a repo with no `.serena/`, the fallback file was listed as `global/ad/projects/<project>/handoff` and read under that name. A global note was listed as `global/ad/notes/g`.
- **S1 differs from the plan in one way.** The plan had the second half write one file into the real `~/.serena/memories/global/` and remove it. The build was told not to write to the real stores, so both halves ran under a temporary `HOME`. The real folder was not touched: its listing is the same before and after, and it is empty.
- **S1, two things found on the way.** Serena 2 has two interfaces. A fresh config exposes only `serena_repl` and `initial_instructions`. The memory tools appear with `agent_interface: tools`, which is what this Mac's config has. And when Serena activates a project it writes `.serena/.gitignore` and `.serena/project.yml` into the repo. Its `.gitignore` ignores only its cache, so memory files still show in `git status`.
- **S2, `/ad:save` then `/clear`: confirmed.** In one streamed session, for the old session id: `Stop` (the async and the sync registration), then `SessionEnd` with `reason: clear` and a `transcript_path`, then the new session's `SessionStart` with `source: clear`, 250 ms after `SessionEnd`. So the cleared session's record is written before the next start text is made. The `Stop` registration of `save` is async, so T5 still prints the handoff whole and drops only the record's copy.
- **S3, `ad.mjs remember` outside a skill.** `ad.mjs` is on the path outside a skill. Without an allow rule the call is refused in a `-p` session with "This command requires approval". With `--allowedTools "Bash(ad.mjs:*)"` it runs. So the line in the session-start text uses the short name. In an attended session the person allows it once. Whether the install adds the allow rule is a phase 8 decision.
- **T1.** A slug is made from ASCII letters and digits. A note in another script gets `note-<date>`. The text is trimmed at both ends before it is saved.
- **T2 and T8.** `memory list` sorts by key. `--project` with this project's own name reads this project's store and needs no record.
- **T3, as built for answer A.** The adapter's backends carry `ownDirs`, the folder each scope keeps its `ad/` keys in. It is a path, not a seventh function. `ad.mjs changed` leaves every path under the project scope's folder out of all groups, and `--stage` with such a path named exits 1. A memory file the model wrote with its own edit tool is left out too. A person can still commit one with plain `git add`.
- **T4: the handoff's first line is at most 199 characters,** not 200. `load` prints 1,200 characters of the handoff: 199, one line break and 1,000 is 1,200. With 200 the last character of a full summary would be cut. A long worktree path is cut from its start and begins with `...`. The 1,000 characters are counted after masking.
- **T5.** The record's summary is replaced by the line "the same text as the handoff below" only when the record holds the handoff's text exactly. A handoff another worktree wrote leaves this worktree's record with its own summary. The test with ten skill folders also holds 600 characters of memory names: without them the record still fit with the summary printed twice, and the test would have passed before the change.
- **T6.** `ad.mjs load` drops the repeated summary the same way, and takes no word after it: a word is a usage error that names `ad.mjs search`.
- **T7.** `parseRecord` splits only on the twelve titles `buildRecord` writes, so a line in a summary that looks like a heading stays in the summary. A matching line longer than 200 characters is cut around the first word that matched, with `...` in front. The plan said the first 200 characters, and the speed run showed a line whose matching word was past the cut.
- **T8.** One store is asked for up to 50 hits, so the count of what was left out is right. `--project <name>` leaves out this project's memory too, and keeps the global scope. A memory hit must hold every word, and a record needs only one (review focus). With the `files` backend a project's memory is still on disk after its worktrees are gone. It is skipped all the same, as the plan says.
- **T9 and T10.** `--apply` checks each key again just before it writes: the source text must be the one the plan saw, and the target must still not hold the key. If either changed, the key is `failed` and nothing is written for it. This narrows the gap the plan named and does not close it: there is still no lock. `--scope` is kept in the `--apply` command the dry run prints. A contract test wraps both backends and shows that `migrate` never calls `remove`, and saves only the keys marked `copy`.
- **T10: `--apply` from a plain terminal.** Outside Claude Code no variable says that a person is there, so the session kind is `headless` and `--apply` is refused. The refusal says to put `AGENTICDADDY_KIND=attended` in front. A session whose state says `bot` can't do that: the recorded kind wins.
- **T10: text is compared as UTF-8.** A memory file that is not valid UTF-8 would be copied with its bad bytes replaced, and still read back as equal. agenticDaddy never writes one. It is marked in `migrate.mjs`.
- **T11: rule 7 of the `save` skill ends again with "Saved. Safe to /clear."** In the live check the reply said that line, the `verify` hook then blocked the stop for unchecked edits, and the model's last line was only that the edits were unchecked. The rule now has it say both.
- **T12.** No description holds the word "ask", and a static test now holds that for every skill. The model may start `load` by itself, so a search of other projects can happen without the person asking for one (decision 14).
- **Design doc.** `docs/design/` is not in the repo. The two design docs are untracked files in the main checkout. So plugin spec 8.2 was not changed in this PR. Its sentence "nothing from this plugin appears as an untracked file in someone else's repo" no longer holds for a repo with a `.serena/` folder (question 1, answer A).
- **T13, the done-when check, on 2026-12-14.** Two scratch repos, `ad-scratch-p4-a` and `ad-scratch-p4-b`, each with `src/strings.mjs`, one test, `checks: ["node --test"]` and an empty `.serena/`. Live sessions ran with `claude -p --plugin-dir <copy> --model sonnet --permission-mode acceptEdits` and `AGENTICDADDY_KIND=attended`. ecc's hooks were on. The build was told to keep the real `~/.claude/agenticdaddy` untouched, and `claude` is not signed in under a temporary `HOME`. So the sessions ran against a copy of the plugin in which every hook command and `bin/ad.mjs` set `HOME` to a temporary folder first. Nothing else in the copy differed. Nine live runs, 6.26 dollars by Claude Code's own count. The spike sessions cost about 0.40 dollars more, plus the S2 session, whose cost was not captured.
  1. **Save.** After one edit made by a session, `--resume` with `/ad:save shipping the slug fix tomorrow; ask Dana about the cache`. The command printed `Saved. ad/handoff (serena)`. `.serena/memories/ad/handoff.md` holds the first line, then `Done:`, `Next:`, `Open:` ("src/strings.mjs is not committed. The edit is unchecked") and `Notes: shipping the slug fix tomorrow; ask Dana about the cache`, word for word. The record holds the same text under `## Summary`. `git status` shows ` M src/strings.mjs` and `?? .serena/memories/ad/handoff.md`. No file inside `.git` changed.
  2. **Load at the next start.** A `startup` event for A printed the handoff whole, and the summary's text once: the record says "the same text as the handoff below". A new live session quoted the notes line from its start text.
  3. **Serena.** A Serena server with A as its project: `list_memories` returned `ad/handoff`, and `read_memory` returned its text.
  4. **Save, clear, load.** One streamed session: `/ad:save ...` replied "Saved. Safe to /clear.", then `/clear`, and the new session quoted the new notes line from its start text. The cleared session's record holds the summary.
  5. **Remember.** "remember that the staging API needs the VPN" wrote `.serena/memories/ad/notes/the-staging-api-needs-the-vpn.md`. It ran with `--allowedTools "Bash(ad.mjs:*)"`. Without that rule the call asks for approval, as S3 found.
  6. **Search from another project.** `/ad:load vpn staging` typed in B named the session from A, with its date and project, and the note from A, with its key. `--resume` with "read that note" printed the note's text, read from A while the session was in B.
  7. **Load.** A bare `/ad:load` in A showed the last record, the handoff with the notes, the two memory names and "Plan: none".
  8. **Only a person saves.** Told to save by itself, the model reported both refusals: the Skill tool refused `ad:save`, and `ad.mjs note --save` exited 1. The handoff file's SHA-256 was the same before and after.
  9. **Migrate.** On a copy of A, with a temporary `HOME`: the dry run from `serena` to `files` printed two `copy` rows and wrote no file. `--apply` with its id copied both and wrote the run file. A dry run back said both rows are `same`. The copy's memory files had the same hashes before and after.
  10. **Speed.** One search over 5,000 generated records (20 MB) took 0.22 to 0.28 seconds. Plugin spec 9 puts the ceiling at one second.
- **T13, what the check showed beside the ten points.** ecc's own hook refuses the first Bash call of every session and asks for facts first. Each `/ad:save` and `/ad:load` therefore took one retry. The skills worked through it. The handoff's first line cut the scratch repo's long path, as built. "Word for word" and "change nothing" held in each of the three saves, once each: phase 7 tests them under pressure. Rule 7 of the `save` skill was changed after point 1 ran, and the later saves had no unchecked edits, so the new wording was not run live.
- **Afterwards.** `~/.claude/agenticdaddy` does not exist. The listing of `~/.serena/memories/global/` and the checksum of `~/.claude/settings.json` are what they were. The transcripts of the scratch sessions are in `~/.claude/projects/`, where Claude Code keeps every session's. One slip on the way, outside the plan: a test of whether `claude` can sign in with `CLAUDE_CONFIG_DIR` pointed at the real `~/.claude` made a new 1 KB file there, `~/.claude/.claude.json`. It was removed at once, after its start time showed that the test had made it.

## DONE WHEN

From plugin spec 14, phase 4: "A search finds a session and a note from another scratch project. A handoff written by `/ad:save` is printed at the next session start and is visible to Serena's `list_memories`."

As commands:

1. `node --test 'plugin/tests/*.test.mjs'` exits 0. This covers `remember`, `memory list` and `memory load`, memory files left out of `ad.mjs changed`, `note --save`, the changed `load` rule, `ad.mjs load`, `search` over records and memory, `migrate` in both directions on both backends, and the static test over all ten skills.
2. `node plugin/tests/cost.mjs` exits 0, with no new hook registration.
3. Points 1 to 3 and 6 of T13 hold in scratch repos, in live `claude --plugin-dir` sessions: a typed `/ad:save` writes a handoff, the next session's start text prints it, Serena's `list_memories` names it, and a `/ad:load <words>` typed in another project finds that session and a note kept in the first project.
4. Points 4, 5 and 7 to 10 of T13 hold: the save, clear, load path, a plain "remember", a bare `/ad:load`, a save the model can't make by itself, a migration there and back in a temporary home, and the search time.

## QUESTIONS FOR FONTEZ

Two, both answered on 2026-12-14. Everything else is decided above, in "Decided without asking".

1. **The handoff and your notes are files. In a repo that has its own `.serena/` folder, should they show up in `git status`?**

   The Serena backend from phase 1 keeps a project's memories in `<repo>/.serena/memories/ad/` when the repo has a `.serena/` folder. That is what lets Serena's own tools read them as that project's memories. Phase 4 is the first time anything is written there. In a repo whose `.serena/memories/` is not ignored by git, `ad/handoff.md` and each note then show as untracked files, and `/ad:git` lists them under "also changed". The design also says that nothing from this plugin appears as an untracked file in someone else's repo (plugin spec 8.2). On this Mac no git repo I checked has a `.serena/` folder today: `~/agenticDaddy` has none, and `~/world50` is not a git repo at its top. So nothing shows yet. It would in the first team repo that has Serena set up.

   - **A. Leave them visible.** The files show in `git status`. `ad.mjs changed` leaves them out of every group, so `/ad:git` never stages one. You add an ignore line yourself where you want one. Least code. The rule in 8.2 is then kept by you, not by the plugin.
   - **B. Hide them with the repo's local ignore file. Recommended.** The first time the plugin writes a memory in a repo, it adds one line for `.serena/memories/ad/` to `.git/info/exclude`. That file is local to your clone. It is never committed, never pushed, and nobody else sees it. The memories stay where Serena reads them, and `git status` stays clean. Cost: the plugin writes one line into a file inside the `.git` folder, which it has never done before.
   - **C. Never write inside a repo.** Every project memory goes to the global store, `~/.serena/memories/global/ad/projects/<project>/`, as it already does for a repo with no `.serena/`. Nothing can show in any repo. Cost: the handoff is no longer one of the project's own Serena memories, so the done-when ("visible to Serena's `list_memories`") depends on what spike S1 finds for the global store, and the phase 1 backend and its tests change.

   What depends on it: T3 is written to B. With A, T3 becomes a few lines in `ad.mjs changed`. With C, T3 becomes a change to the Serena backend, and S1's second half becomes a stop instead of a note.

   **Answered 2026-12-14 by Fontez: A, visible.** No line goes into `.git/info/exclude`, and the plugin writes nothing inside a `.git` folder. The notes show up as untracked files, `/ad:git` never stages them, and the person adds an ignore line where they want one. T3 is rewritten for this answer.

2. **During a migration, a memory with the same name is already in the other store, with a different text. What should happen?**

   This can't happen on the first migration, because the other store is empty. It happens on the way back: you move from Serena to `files`, work for a week, then move back. The handoff has changed since, and maybe a note you edited.

   - **A. Leave both as they are, and say so. Recommended.** The key is printed as `differs` and nothing is written in either store. `migrate` then has one simple promise: it adds what is missing, and it never changes or removes anything that exists. A handoff that differs fixes itself at the next `/ad:save`. A note that differs is yours to look at: both versions are still there, one in each store.
   - **B. Add `--overwrite`.** With that flag the source's text replaces the target's, after the old text is saved under `~/.claude/agenticdaddy/migrations/`, and a second command, `migrate --restore <run>`, puts it back. The way back then moves everything in one run. Cost: `migrate` can change a memory, the backups and the restore are more code and more tests, and a wrong `--overwrite` replaces the newer text with the older one.
   - **C. Keep both in the target.** The source's text is saved beside the target's under a second name, `<key>-from-<backend>`. Nothing is replaced and nothing is left behind. Cost: a second handoff file after every round trip, which `load` names at each session start until you remove it by hand.

   What depends on it: the `differs` row in T9 and T10, and the last step of "the way back". With B, T10 becomes two tasks.

   **Answered 2026-12-14 by Fontez: A, leave both and say that it differs.** The plan already assumed this.
