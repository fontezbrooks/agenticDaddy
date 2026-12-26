# Security Policy

## Report a vulnerability

This repository is private, so only people with access to it can read its issues. Open an issue here. Say which version or commit you used, how to repeat the problem, and what an attacker gains. Leave out working secrets and session records.

There are no releases. Fixes are made on `main` only.

## Security rules

These must stay true after every change. People and automatic reviews check against them.

### Input

- Everything from outside is untrusted: the transcript of a session with what its tools returned, web pages, the files of the repository a session works in, and the replies of a learning run.
- Commands get their arguments as a list, not as one line for a shell. In the plugin's scripts two lines go to `sh`: the `Check` of an approved plan, after the rules of `guard`, and the plugin's own hook command in `ad.ts doctor`.
- A session id, a memory key, a proposal id and target, and the name of a learned skill or a rule pack are checked before they become part of a path.
- The text of a proposal is data. Only a command the person typed, `/ad:proposal keep <id>`, writes it to its target. A revert puts back the bytes the target held before: the person types `/ad:proposal revert <id>`, or the lens loop reverts a kept lesson whose probation failed, and only while the target still holds what the proposal wrote.

### Data

- Secrets stay out of the code, the history, logs and error messages. A secret that got out is replaced, not only deleted.
- The plugin's scripts open no network connection of their own. Only a learning run and the runs of the lens loop send text: to Claude, with `claude -p` on the sign-in of the person. A learning run sends text of a session, masked first. A lens run sends a planted document that ships with the plugin, and a lens draft the quotes, reasons and fixes of that lens's findings on documents a panel reviewed, masked and marked as data.

### Files

- The plugin writes its own files in `~/.claude/agenticdaddy/`, memories whose name starts with `ad/`, learned skills in folders named `learned-*`, and rule packs in `rules/agenticdaddy/`.
- Outside those places it changes no skill, memory or rule of the person. A rule file in `rules/agenticdaddy/` that a person edited or made is replaced or removed only with `--force`.
- Installing or removing rule packs never follows a link inside `rules/agenticdaddy/`, and with `--project` never leaves the repository.

### Build and dependencies

- Lock files are committed, and a new dependency comes from a known source. The plugin itself has no dependencies: those in `package.json` are for formatting and linting.
- Workflows have the fewest rights they need and do not run code from a stranger's pull request with access to secrets. Actions are pinned to a commit.

## What counts as a finding

A finding names the place in the code, who can attack, what they send, what they gain, and why the existing checks do not stop it. A secret is reported by place and kind, never by its value.

| Severity | Meaning |
| --- | --- |
| Critical | Text from someone else, such as a web page or a file in a repository, runs a command on the user's computer through the plugin. A working secret is in the repository. |
| High | Such text becomes an instruction or a skill for later sessions. A secret of a form that `mask.ts` knows lands in a record, a memory, a skill or a learning run. |
| Medium | A real weakness that needs unusual conditions or has a small effect. |

Finding nothing is a valid result.

## Not a finding

- Keys, tokens and passwords in `plugin/tests/`. They are made up and open nothing.
- A way around `guard` that only somebody who hides a command on purpose would take, such as a variable, an alias or a script. `guard` is there for a careless model, not for an attacker. An ordinary spelling that gets through is a finding.
- The `Check` of an approved plan runs a command. That is its purpose.
- A missing limit or extra layer without a way to use it in an attack.
- An old dependency whose weak part this project does not use.
- A gap that **Limits** in `README.md`, a file in `docs/` or a comment beside the code already names, unless the change makes it larger.

## This project

Worth protecting are the person's computer, their sign-in to Claude and GitHub, the secrets in their sessions, and what later sessions are told. An attacker can be anyone whose text a session reads: the author of a web page, of a file in a repository, of a package or of a comment on a pull request.

- **Text from a session, a file or a web page never becomes an instruction or a command.** The plugin carries text from one session into the next, so one planted sentence could steer all of them. Safe way: a model gets it marked as history or as data, as in `wrap` (`plugin/hooks/rules/load.ts`), which takes the block's own tag out of the text, `HISTORY` (`plugin/bin/commands/search.ts`), the block of `ad.ts panel earlier` (`plugin/bin/commands/panel.ts`), which does the same with quotes from a reviewed document, and the digest for learning. A line in a skill that starts with `!` runs when the skill loads, so it holds only a fixed command, never `$ARGUMENTS`.
- **A learned skill is never saved past a check.** No person reads it before later sessions follow it. `plugin/hooks/lib/learned.ts`, with the checks in `learned-checks.ts`, refuses a command that runs when the skill loads, a download piped into a shell, a delete of the home folder, a switch that turns permission checks off and an order to ignore instructions. A learning run is `claude -p` with no tools, no MCP servers and none of the person's settings. It saves nothing without a second look that calls the draft safe, and never writes into a repository. Safe way: every skill goes through `saveLearned` or `addToLearned`; with the skill loop on, a new version goes through the same checks in `learned-draft.ts`, the gate in `plugin/bin/commands/proposal-gate.ts` and a typed `/ad:proposal keep`.
- **A secret of a form that `mask.ts` knows never gets into a session record, a note, a handoff, a learned skill or a learning run.** Safe way: `mask` the whole text first and cut it after that, because a cut can take away the part that the secret is known by. A test looks for the value in the whole output.
- **The command of a check is kept and shown only after `maskCommand`.** It goes into the session's state, the record, `observe.jsonl`, the ledger in `outcomes/` and the digest for learning. `maskCommand` in `mask.ts` is `mask` and the places where a command holds a secret: `NAME=value`, `--token value`, `-u user:password`, a header. It goes by the name, so it does not know a secret that has none, as in `mysql -p...`, and it leaves a number of up to five digits. Safe way: `recordCheck` in `plugin/hooks/lib/checks.ts`. The file of a plan keeps its `Check` as it was written, because `ad.ts done` runs it from there.
- **A test never uses the GitHub sign-in of the person who starts it.** `node --test`, and `bun run test` with it, starts neither the real `claude` nor the real `gh`, and gives the plugin a temporary home. The paid tests in `plugin/tests/live/` are started by hand and use the sign-in to Claude only. What stays open there is at the top of `plugin/tests/live/session.ts`.

---

Parts of these rules are reworked from [ECC](https://github.com/affaan-m/ECC), MIT License, Copyright (c) 2026 Affaan Mustafa.
