# Rule packs

Coding rules for an agent to follow and a reviewer to check, by language. One folder is one pack.

```
plugin/rules/
  common/         every language: coding-style, testing, security. No `paths:`, so always loaded.
  typescript/     TypeScript and JavaScript
  react/          React components and hooks
  nextjs/         Next.js, App Router first
  react-native/   React Native and Expo
  python/         Python
  shell/          Bash, zsh and sh scripts
  sql/            SQL and migrations, Postgres first
  playwright/     Playwright end-to-end tests
  vue/            Vue 3 single-file components
```

Every pack but `common` extends it, and every one of its files starts with `paths:` front matter. A pack can extend others too, named in its `pack.json`: `react` and `vue` extend `typescript`; `nextjs` and `react-native` extend `react` and `typescript`. Install brings along what a pack extends, and uninstall will not remove a pack that an installed one extends. Claude Code loads such a file only when it reads, writes or edits a file that matches. `common` loads at the start of every session.

## Install, list, uninstall

A Claude Code plugin cannot ship rules that load by themselves, so a pack is copied to where Claude Code reads rules: `~/.claude/rules/agenticdaddy/<pack>/` for you, or `<project>/.claude/rules/agenticdaddy/<pack>/` for one project. Nothing is copied until you ask.

In a session, type `/ad:rules`, `/ad:rules install typescript react`, or `/ad:rules uninstall react`. From a shell, with `ad` standing for `node <plugin>/bin/ad.mjs`:

```
ad rules list                                  every pack, what is installed where, what each costs
ad rules install typescript react              for you; common comes along
ad rules install --project nextjs              for the project you are in (its git root); react and typescript come along
ad rules install typescript --dry-run          say what it would do, write nothing
ad rules install typescript                    again: updates files you did not edit, keeps the ones you did
ad rules install typescript --force            replaces your edits too
ad rules uninstall react                       one pack
ad rules uninstall react python                several
ad rules uninstall --all                       every pack, the record, and the folders install made
ad rules uninstall --all --project             the same for the project
```

`list` also reads the project you are in (file names and `package.json` dependencies, two folders deep) and prints the packs it shows, with the command to install them. It never installs on its own.

Exit codes: 0 done; 1 refused, or uninstall had to keep a file; 2 wrong call.

## What keeps it safe

- **A record.** `rules/agenticdaddy/installed.json` holds the SHA-256 of every file as it was installed. It is not a `.md` file, so Claude Code does not load it.
- **Uninstall removes only what the record names,** and only while the file still has that hash. A file you edited is kept and named, and uninstall exits 1; `--force` removes it. A file of your own in a pack folder is never touched.
- **Installing again** replaces a file whose hash still matches the record, keeps one that does not, removes a file the pack no longer ships (if unedited), and writes nothing at all when everything is current.
- **A file that was already there** and differs from the pack's is kept and never recorded, so a later uninstall leaves it.
- **Links.** If `rules/agenticdaddy`, a pack folder, a rule file or the record is a symbolic link, the command refuses and changes nothing. The `rules` folder itself may be a link (to a dotfiles repo, say): that one is yours.
- **Pack names** are checked against `^[a-z0-9][a-z0-9-]*$` before anything is read: a name that holds a path is a wrong call.
- **`--dry-run`** runs the same plan and writes nothing.
- **The record is checked before it is believed.** It is read from disk, and in a project it comes with the repo. A record that cannot be read, or that names anything but packs, single `.md` file names and hashes, stops install and uninstall. Without a record every file in the folder counts as yours.
- **With `--project`,** a `.claude` or `rules` folder that links out of the repo is refused: the repo may not be your own.

## What it costs

Tokens are bytes divided by 4, as in `docs/framework_profiles/ecc.md`. `ad rules list` prints the current numbers.

| Pack | Files | Tokens | Loaded |
|---|---|---|---|
| common | 3 | about 980 | always |
| typescript | 2 | about 900 (580 style, 320 tests) | on `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`; tests on test files only |
| react | 3 | about 1,240 (720 style, 220 security, 300 tests) | on `.tsx`, `.jsx`; tests on test files only |
| nextjs | 1 | about 680 | on files under `app/`, `pages/`, `components/`, and `proxy`, `middleware`, `next.config` |
| react-native | 3 | about 1,050 (540 style, 230 security, 280 tests) | on `.tsx`, `.jsx`, `app.json`, `app.config`, `eas.json` |
| python | 2 | about 730 (475 style, 255 tests) | on `.py`, `.pyi`; tests on `test_*.py`, `*_test.py`, `conftest.py` |
| shell | 1 | about 480 | on `.sh`, `.bash`, `.zsh` |
| sql | 1 | about 540 | on `.sql` |
| playwright | 1 | about 470 | on `playwright.config`, `*.spec.*`, files under `e2e/` |
| vue | 2 | about 690 (485 style, 200 security) | on `.vue` |

ECC's `common` is 19,904 bytes in its repo, about 4,980 tokens, always loaded. This `common` is under 1,000, and a test fails if it passes 1,250 (`plugin/tests/rule-packs.test.mjs`). Nothing here adds to the session-start text except one line for the `/ad:rules` verb, about 35 tokens.

`nextjs`, `react-native` and `playwright` are written for one framework, but a `paths:` pattern cannot tell a Next.js `app/` folder from an Expo Router one, or a Playwright `*.spec.ts` from a Jest one. Install those three with `--project`. `list` suggests them that way, and `install` says so when one goes to your user rules.

## With ECC's rules also installed

ECC's packs live in `rules/ecc/`; these live in `rules/agenticdaddy/`. Neither command touches the other's folder. When both are present:

- **Both load.** Claude Code loads every `.md` under `rules/`, and gives neither set priority. Where they disagree, Claude may follow either.
- **They do disagree.** ECC's `common` asks for planner, TDD and reviewer agents and 80% coverage on every change, and for npm in places. agenticDaddy's verbs and its bun rule say otherwise. The session-start text already carries one line for this: "For workflow, follow the agenticDaddy verbs above over other workflow rules in context."
- **You pay for both.** ECC's `common` alone is about 4,100 tokens in every session as installed on this Mac (16,371 bytes).
- **The command tells you.** `list` and `install` print one line when they see `rules/ecc` in the same rules folder.

To stop the overlap, remove the ECC packs that have a counterpart here. That is yours to do: this plugin never removes or edits ECC's files. The plugin design leaves the decision about ECC's hooks and rules to phase 8.

## What differs from ECC, and why

| ECC | Here | Why |
|---|---|---|
| The README says copy folders by hand (`cp -r rules/typescript ~/.claude/rules/ecc/`). Nothing records what was copied | A command copies and records a hash per file | So that update and uninstall can tell your edit from an installed file |
| `./install.sh typescript` does not install one pack. On the `claude` target it plans 861 file operations: all 22 rule packs, every agent and every command | `install typescript` writes `common` and `typescript`, nothing else | The language name should mean the language |
| Uninstall works from `~/.claude/ecc/install-state.json`. Hand-copied rules (the README path) have no state, so ECC cannot remove them | One record beside the files, per scope | A project's record travels with its rules |
| 22 packs, 121 files, up to 8 files a pack | 10 packs, 19 files, 1 to 3 files a pack | Fewer, shorter, each rule checkable. A file is split off only where its `paths:` differ (tests) or a reviewer looks for it by name (security) |
| `common` holds 10 files, among them agents, hooks, git workflow, development workflow, performance (model choice) | `common` holds coding style, testing, security | The rest is workflow, which the `/ad:` verbs own |
| React Native rules load on every `.ts` and `.tsx` file | Framework packs are marked for project install, and say so | A pattern cannot tell frameworks apart |
| Rule files point to ECC agents, skills and commands | None does; a test fails if one appears | They do not exist here |
| Requires `npm install` for the installer | Node standard library only | The plugin has no packages |

## Not included

ECC has packs for angular, arkts, cpp, csharp, dart, fsharp, golang, java, kotlin, nuxt, perl, php, ruby, rust, swift and web. None is here. Swift, Rust, C# and C++ appear in one or two older repositories of the owner; the rest in none. Each is one folder away.

## Adding a pack

1. Make `plugin/rules/<name>/`, with a lower-case name of letters, digits and dashes.
2. Add `pack.json`: `{ "summary": "...", "extends": [], "detect": { "files": [], "deps": [], "ext": [] } }`. `extends` names the other packs its files link to, besides `common`. `detect` is how `list` suggests the pack: a file or folder name, a `package.json` dependency, or a file extension. Add `"scope": "project"` when its `paths:` would also match another framework's files.
3. Add one to three `.md` files. Each starts with `paths:` front matter as a list of double-quoted globs, then a line that says which `common` file it extends. Keep each under 4 KB.
4. Run `node --test plugin/tests/rule-packs.test.mjs`. The command finds the folder by itself.

Text adapted from ECC is listed in `NOTICE`.
