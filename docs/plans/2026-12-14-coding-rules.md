---
status: done
approved: 2026-12-14, by: Fontez (the task asks for the feature itself; no separate approval)
size: standard
worktree: ~/orca/workspaces/agenticDaddy/coding-rules   branch: fontezbrooks/coding-rules   design: this file
---
# PLAN: CODING RULES PER LANGUAGE, INSTALLABLE AND REMOVABLE

Goal: Fontez asked for what ECC's rules do: "a bunch of rules for coding agents to follow to ensure code quality based on the language", and for them to be "loadable, installable and uninstallable the same way as ECC". This builds rule packs in the plugin and one `ad.mjs` command that installs, lists and removes them.

Constraints:
- Node 24, standard library only. No packages.
- No new hook, and nothing added to the session-start text except the verb line a new skill gets. `node plugin/tests/cost.mjs` must still pass.
- Tests and trial runs use a temporary HOME. Nothing is installed on this Mac, and `~/.claude/rules/ecc/` is not touched.
- `ad.mjs` exits 0 only on success, 1 for a refusal, 2 for a wrong call.
- Conventional commits, one pull request to `main`, never merged by the agent. No AI attribution.

## WHAT WAS FOUND FIRST

**Claude Code** (docs read 2026-12-14, version 2.1.346 on this Mac):
- Rules are every `.md` file under `.claude/rules/` and `~/.claude/rules/`, found in subfolders too.
- A file with no `paths:` front matter loads at launch. A file with `paths:` loads when Claude uses Read, Write or Edit on a matching file. `paths` is the only field read, as a YAML list or a comma-separated string, with brace expansion.
- User rules load before project rules. Neither overrides the other.
- Links in the rules folder are followed.
- A plugin ships skills, commands, agents, hooks, MCP and LSP servers, output styles, workflows and a `bin/` folder. It does not ship rules, and a `CLAUDE.md` at the plugin root is not loaded. So rules must be copied into a rules folder, as ECC's README says.
- The `InstructionsLoaded` hook event fires when a rule file is loaded, with the reason. The live check below uses it.

**ECC** (read only, at `~/.claude/plugins/marketplaces/ecc`):
- Its README and `rules/README.md` say: copy the folders by hand into `~/.claude/rules/ecc/`. Nothing records what was copied. This is how the rules on this Mac got there: `~/.claude/ecc/install-state.json` does not exist.
- `rules/README.md` also says `./install.sh typescript` installs "common + one or more language-specific rule sets". It does not. A dry run in a temporary HOME plans 861 file operations for the `claude` target: module `rules-core` is the whole `rules/` folder (all 22 packs, 122 files), plus every agent and command. The language only filters rules for the Antigravity target (`scripts/lib/install/plan.js`).
- That scripted path does keep a record (`install-state.json`, a SHA-256 per copied file), refuses a destination that is a link, keeps a changed file on uninstall, and has `--dry-run`. Those four ideas are taken over here.

**The owner's repositories** (`gh repo list`, languages per repository, and the folders on this Mac): TypeScript and JavaScript in most, with React, Next.js, and React Native with Expo; Python in several; shell in several; PL/pgSQL from Supabase migrations, and dbt at work; Playwright (a starter kit, and QA is the day job); Vue in one, pushed this week. Swift, Rust, C# and C++ each appear in one or two, mostly older.

## DESIGN

**Packs.** `plugin/rules/<pack>/` holds one to three `.md` rule files and a `pack.json`. `common` has no `paths:`. Every other file has `paths:` and names the `common` file it extends. Ten packs: common, typescript, react, nextjs, react-native, python, shell, sql, playwright, vue.

**Where they go.** `~/.claude/rules/agenticdaddy/<pack>/` (or under `CLAUDE_CONFIG_DIR`), or `<git root>/.claude/rules/agenticdaddy/<pack>/` with `--project`. A folder of its own, so it never mixes with `rules/ecc/` or the person's files.

**The command.** `ad.mjs rules [list] | install <pack>... | uninstall <pack>... | --all`, with `--project`, `--dry-run`, `--force`. Two files: `commands/rulepacks.mjs` plans and applies, `commands/rules.mjs` prints. The skill `/ad:rules` is how a person reaches it in a session; only a person starts it.

**The record.** `rules/agenticdaddy/installed.json`: `{ version, made, packs: { <pack>: { <file>: <sha256> } } }`. `made` says which folders install created, so `uninstall --all` can take them away again.

**Rules of the installer.**
- Install plans first, then writes. Per file: absent, add; same bytes as the pack, current; hash equals the record, update; anything else, keep and name. `--force` replaces a kept file.
- A file the pack no longer ships is removed if unedited.
- When nothing would change, nothing is written, the record included.
- Uninstall touches only files the record names, and removes one only while its hash still matches. A kept file makes it exit 1.
- `common` comes along with any pack, and so does every pack the named one extends (its `pack.json` says which). Neither can be removed while a pack that extends it is installed.
- A link at or under `rules/agenticdaddy` is refused, for install and uninstall. The `rules` folder itself may be a link.
- A pack name must match `^[a-z0-9][a-z0-9-]*$`.
- A record that cannot be read stops both. So does one that names anything but pack names, single `.md` file names and hashes: the record is data from disk, and a project's record comes with the repo.
- With `--project`, a `.claude` or `rules` folder that links out of the repo is refused.

**Suggestions.** `list` reads the project's file names and `package.json` dependencies, two folders deep and 5,000 entries at most, matches them against each pack's `pack.json`, and prints the packs and the command. It installs nothing.

**Both installed.** `list` and `install` print one line when `rules/ecc` is in the same rules folder. `plugin/rules/README.md` says what happens.

## DECIDED WITHOUT ASKING

- **Which packs.** The five named, plus shell, sql, playwright and vue from the repositories. Sixteen ECC packs are left out (listed in the README).
- **Three files a pack at most,** not ECC's five to eight. A file is split off only where its `paths:` differ or a reviewer looks for it by name.
- **Framework packs are marked `"scope": "project"`** (nextjs, react-native, playwright), because a path pattern cannot tell frameworks apart. The command says so; it does not refuse.
- **Install exits 0 when it keeps an edited file; uninstall exits 1.** After install the pack is installed, in the person's version. After uninstall it is not gone.
- **No `install --suggested`.** Install takes names. The suggestion prints the command to copy.
- **`CLAUDE_CONFIG_DIR` is honoured** for user rules. Claude Code's docs do not say this for rules; ECC's installer does it, and that is where Claude Code keeps its config. Not checked live, because a second config folder has no login.
- **The plugin version is not raised,** so this does not conflict with the phase 4 branch.
- **This is the one place the plugin's own command writes into a repo** (`--project`), and only when a person asks.

## TASKS

- [x] T1 The installer: `ad.mjs rules install | list | uninstall`
  Files: `plugin/bin/commands/rulepacks.mjs`, `plugin/bin/commands/rules.mjs`, `plugin/bin/ad.mjs`, `plugin/tests/ad-rules.test.mjs`, `plugin/tests/ad-cli.test.mjs`
  Test: 24 tests, 23 written first and seen failing with "unknown command: rules".   Catches: an overwritten edit, a deleted file of the person's own, a write through a link, a dry run that writes, a path in a pack name. The last one (the note for a framework pack) was written after its code and checked by breaking the code: it failed.
  Check: `node --test plugin/tests/ad-rules.test.mjs plugin/tests/ad-cli.test.mjs`   Expected: exit 0

- [x] T2 The ten packs
  Files: `plugin/rules/*/pack.json`, `plugin/rules/*/*.md`, `plugin/tests/rule-packs.test.mjs`, `NOTICE`
  Test: 7 tests, seen failing before the packs existed.   Catches: a language file with no `paths:`, `common` growing past 1,250 tokens, a file over 4 KB, a dead link, a name of an ECC agent or skill, a shipped pack that does not install.
  Check: `node --test plugin/tests/rule-packs.test.mjs`   Expected: exit 0
  Version-specific rules were checked against current docs on 2026-12-14: Next.js 16 (`proxy`, async request APIs), React 19 (`ref` as a prop, `useActionState`), Expo (New Architecture, SDK 54 and 55), React Native Testing Library 14 (async `render`).

- [x] T3 The verb and the docs
  Files: `plugin/skills/rules/SKILL.md`, `plugin/rules/README.md`, this plan
  Check: `node --test plugin/tests/skills.test.mjs`   Expected: exit 0

- [x] T4 Whole suite, cost test, and two real checks
  Check: `node --test 'plugin/tests/*.test.mjs'` and `node plugin/tests/cost.mjs`   Expected: both exit 0
  Real check 1, a temporary HOME: install, list, reinstall, an edited file kept, uninstall leaving the folder as it was.
  Real check 2, Claude Code: a project-scope install in a scratch repo, with an `InstructionsLoaded` hook that logs each rule file as it loads. The TypeScript rule loads when a `.ts` file is read, and not in a session that reads only a `.txt` file.

## DONE WHEN

The pull request is open against `main` with no conflicts, both commands above exit 0, both real checks are in the pull request, and the review has no open comments.

## RESULTS, 2026-12-14

- `node --test 'plugin/tests/*.test.mjs'`: 414 pass, 0 fail. `node plugin/tests/cost.mjs`: exit 0, tool-call medians 35.6 to 36.6 ms against a 60 ms budget.
- Real check 1, in a temporary HOME that held made-up `rules/ecc/` files and a rule file of the person's own: a dry run wrote nothing; install added 7 files; installing again changed nothing on disk; after one file was edited, installing again kept it and named it; `uninstall --all` removed 6 files, kept the edited one and exited 1; `uninstall --all --force` removed it. The home folder then compared equal, file by file, to how it started. A pack name of `../../etc` exited 2, and a link at `rules/agenticdaddy` was refused with nothing written behind it.
- The first run of that check found two faults, fixed in commit 21b748d with tests first: the reinstall said "Everything is current" above a kept file, and uninstall forgot a file it kept, so that `--force` could no longer remove it.
- Real check 2, Claude Code 2.1.346, `claude -p` in a scratch repo with `typescript` installed with `--project` and an `InstructionsLoaded` hook writing each load to a file:
  - A session that read only `notes.txt` loaded the three `common` files at `session_start`, and no TypeScript rule.
  - A session that read `src/a.ts` loaded the same three, then `typescript/coding-style.md` with reason `path_glob_match`, triggered by `src/a.ts`. `typescript/testing.md` did not load, because `a.ts` is not a test file.
  - In the same two sessions ECC's rules, at user level on this Mac, loaded 10 files at the start and 13 more on that one `.ts` read. Eight of the 13 were its `react-native` files, in a repo with no React Native in it.
- Claude Code does not load rules from a folder inside a session's scratchpad (its debug log says so). The scratch repo for this check has to be somewhere else.

Rulings:
