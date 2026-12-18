# Framework profile: ecc (affaan-m/ECC, "Everything Claude Code")

Source: `docs/framework_inspiration/ecc-repomix.xml` (39,777,327 bytes). Every path below is a path inside that repomix unless it says otherwise. `VERSION` says 2.2.3, but `CHANGELOG.md` has an "Unreleased" section, so this is a main-branch snapshot after the 2.2.3 release of 2026-10-01.

How this was measured:

- A script split the repomix on `<file path="...">` and checked each path against the directory tree at the top. The tree lists 4,899 files. 4,892 have contents (39.3 MB). 7 test files are listed but not packed (for example `tests/hooks/governance-capture.test.js`, `skills/continuous-learning-v2/scripts/test_parse_instinct.py`). The likely reason is Repomix's secret scanner, which I did not confirm.
- Tokens are bytes divided by 4. They are estimates.
- Claims tagged **[measured]** come from running the unpacked hook commands with a throwaway HOME, network denied and writes confined, on macOS with Node 24. They are not from a live Claude Code session.
- Claims tagged **[inferred]** are my reading, not something the repo states.

## 1. What it is

ecc is a very large MIT-licensed Claude Code plugin, plus install adapters for 16 other agent harnesses and native plugins for a few more, maintained by one person (`README.md`, `package.json`, `scripts/lib/install-targets/`). It describes itself as a "coordinated engineering system": plan, test, implement, review, verify, remember, improve (`README.md`). In practice it is four things in one repo. The first is a catalog of 72 subagents, 328 skills and 99 slash commands. The second is a Node hook runtime that fires on nearly every Claude Code event and can deny tool calls. The third is a set of opt-in always-loaded rules. The fourth is tooling around the edges: installers, state stores, a memory vault, an "instinct" learning system, browser review canvases, and an alpha Rust control plane (`agents/`, `skills/`, `commands/`, `hooks/hooks.json`, `rules/`, `scripts/`, `ecc2/README.md`). The part that sets it apart is the hook runtime. The part that makes it heavy is the catalog.

## 2. Counts

| Thing | Count | How counted |
| --- | --: | --- |
| Agents | 72 | `agents/*.md`. Matches the claim in `.claude-plugin/plugin.json` |
| of which reviewers / build resolvers | 27 / 12 | filename contains `review` / `resolver` |
| of which other | 33 | remainder |
| Agent models | 62 sonnet, 6 haiku, 4 opus | `model:` frontmatter in `agents/*.md` |
| Commands | 99 | `commands/*.md`. Matches `docs/COMMAND-REGISTRY.json` `totalCommands` |
| Retired command shims | 12 | `legacy-command-shims/commands/*.md` (for example `tdd.md`, `e2e.md`, `verify.md`). Opt-in |
| Skills | 328 | `skills/*/SKILL.md`. No nested SKILL.md files |
| Files bundled beside SKILL.md | 331 (2.19 MB) | other files under `skills/` |
| Hook registrations | 28 | matcher groups in `hooks/hooks.json`, one command each |
| Logical hook handlers | 46 | 25 plain registrations, plus 6 pre-Bash, 8 sync post, 3 async post and 4 post-Bash sub-hooks (`scripts/hooks/bash-hook-dispatcher.js`, `scripts/hooks/posttooluse-dispatcher.js`) |
| Files in `scripts/hooks/` | 63 | top level only. 17,732 lines of JS |
| Rules | 121 `.md` in 22 directories | `rules/*/**/*.md`: `common` (10 files) plus 21 language or framework packs. `rules/README.md` excluded |
| Catalog MCP servers | 37 | keys in `mcp-configs/mcp-servers.json`. All opt-in |
| Default MCP servers in the Claude plugin | 0 | `"mcpServers": {}` in `.claude-plugin/plugin.json` |
| Native workflows | 1 | `workflows/orch-review.workflow.js` |
| Install modules / components / profiles | 49 / 97 / 7 | `manifests/install-modules.json`, `install-components.json`, `install-profiles.json` |
| Context modes | 3 | `contexts/dev.md`, `research.md`, `review.md` |
| Test files | 537 `*.test.js`, 33 `test_*.py` | under `tests/`, packed files only |

Hook registrations per event (`hooks/hooks.json`):

| Event              |                                   Registrations | Async |
| ------------------ | ----------------------------------------------: | ----: |
| PreToolUse         |                                              10 |     1 |
| PostToolUse        | 2 (dispatchers for 8 sync and 4 async handlers) |     1 |
| PostToolUseFailure |                                               2 |     0 |
| UserPromptSubmit   |                                               2 |     0 |
| SessionStart       |                                               2 |     0 |
| PreCompact         |                                               1 |     0 |
| Stop               |                                               8 |     3 |
| SessionEnd         |                                               1 |     1 |

### Duplicates and translations (noted, not profiled)

- 17 translation folders under `docs/` (`docs/zh-CN`, `docs/ja-JP` and others): 1,406 files, 9.55 MB, about a quarter of the repo by bytes.
- 1,089 `SKILL.md` files exist in total; 328 are canonical. Copies by folder: `docs/ja-JP` 228, `docs/zh-CN` 183, `pi/` 138, `.agents/` 49, `.kiro/` 43, `docs/es` 38, `docs/tr` 38, `docs/zh-TW` 16, `docs/ko-KR` 15, `.cursor/` 13.
- Copies drift. 137 of 138 `pi/` skills share a name with a canonical skill and all 137 are byte-identical. Of the same-named skills in `.agents/`, only 7 of 48 are identical; in `.kiro/`, 0 of 43; in `.cursor/`, 1 of 13.
- Per-harness folders: `.agents`, `.codex`, `.cursor`, `.kiro`, `.opencode`, `.gemini`, `.qwen`, `.kimi`, `.trae`, `.codebuddy`, `.hermes`, `.openclaw`, `.zed`, `.adal`, `pi/`, plus several `*-plugin` folders.

## 3. Tech stack

- **Languages by file count:** Markdown 2,927, JavaScript 1,150 (13.2 MB), JSON 278, Python 189, shell 34, TypeScript 23, Rust 17 (2.0 MB).
- **Runtime:** Node 18 or newer (`package.json` `engines`). Hook logic is CommonJS JavaScript. The learning system also needs Bash and Python (`skills/continuous-learning-v2/hooks/observe.sh`, `scripts/instinct-cli.py` in the same skill). Claude Code 2.1 or newer (`README.md`).
- **Runtime dependencies (5):** `@iarna/toml`, `ajv`, `js-yaml`, `sql.js`, `zod`, all pinned (`package.json`). SQLite runs through `sql.js` (WASM), not a native module (`scripts/lib/state-store/index.js`).
- **Dev dependencies:** eslint, markdownlint-cli, c8, TypeScript, plus `@x402/*` and express for one payments skill (`package.json`).
- **Side products:** a Python "llm-abstraction" package in `src/llm` needing Python 3.11 or newer (`pyproject.toml`), and the alpha Rust TUI `ecc-tui` in `ecc2/` (ratatui, tokio, rusqlite; `ecc2/Cargo.toml`). Neither is needed for the Claude plugin **[inferred]**.
- **Tests:** a home-grown runner, `node tests/run-all.js`, over 537 files with no Jest or Vitest. pytest for Python. c8 enforces 80% on lines, branches, functions and statements (`package.json` `coverage:js`). `npm test` runs 14 validators before the suite.
- **CI:** `.github/workflows/ci.yml` runs 13 OS, Node and package-manager combinations (Ubuntu, macOS, Windows; Node 18, 20, 22; npm, pnpm, yarn, bun), a packed-install lifecycle test on three systems, validators for agents, hooks, commands, skills, rules, catalog counts, hidden unicode and personal paths, and Python lint, types and tests.
- **Packaging:** npm package `ecc-universal` with 7 bins (`ecc`, `ecc-install`, `ecc-memory-mcp`, `ecc-plan-canvas`, and others; `package.json`), and a Claude marketplace plugin `ecc@ecc` (`.claude-plugin/marketplace.json`). Dependencies install with `--ignore-scripts` (`install.sh`).

## 4. How it works

### 4.1 Install flow

There are two paths for Claude Code, and the README says not to combine them (`README.md`, "Pick one path only").

1. **Plugin.** `npx ecc-universal@2.2.3 setup`, or `/plugin marketplace add https://github.com/affaan-m/ECC` then `/plugin install ecc@ecc`. The setup wizard shells out to `claude plugin marketplace add|update` and `claude plugin install|update --scope` (`scripts/lib/claude-plugin-setup.js`). It writes the choices under `pluginConfigs["ecc@ecc"].options` in settings.json: `hooks_enabled` and `hook_profile`. The manifest declares only `skills` and `commands`; agents and `hooks/hooks.json` are auto-discovered (`.claude-plugin/plugin.json`, `.claude-plugin/PLUGIN_SCHEMA_NOTES.md`). Plugins cannot ship rules, so rules are copied by hand to `~/.claude/rules/ecc/` (`README.md`).
2. **Managed copy.** `./install.sh --profile <p> --target claude`, which hands off to `scripts/install-apply.js`. Profiles expand into modules, modules into path lists, and a per-target adapter maps each path (`manifests/install-profiles.json`, `scripts/lib/install-targets/claude-home.js`). Rules go to `~/.claude/rules/ecc/`, skills to `~/.claude/skills/<name>/`, hooks are merged into `~/.claude/settings.json` by stable ID, and ownership is recorded in `~/.claude/ecc/install-state.json`. Any profile that installs hooks must be given `--enable-hooks` or `--no-hooks`, or it stops before writing (`README.md`). `doctor`, `repair`, `list-installed` and `uninstall` work from that state file and leave unowned files alone.

Both paths also write `includeCoAuthoredBy: false` into settings.json unless an attribution preference is already there (`scripts/lib/claude-commit-attribution.js`, called from `scripts/lib/claude-plugin-setup.js` and `scripts/lib/install/apply.js`).

Estimated skill-description load by install profile, with module dependencies resolved:

| Profile                          | Skills | Description tokens |
| -------------------------------- | -----: | -----------------: |
| minimal, core                    |     54 |              4,421 |
| security                         |     77 |              6,277 |
| research                         |     83 |              6,608 |
| developer                        |    139 |             10,208 |
| full, and the marketplace plugin |    328 |             25,527 |

The marketplace plugin points at the whole `./skills/` folder, so it always exposes all 328 (`.claude-plugin/plugin.json`).

### 4.2 Hook plumbing

- Every entry in `hooks/hooks.json` is an inline `node -e "..."` of 1.1 to 2.0 KB that finds the plugin root and loads a bootstrap. The whole file is 56 KB for 28 hooks.
- Most then go through `scripts/hooks/run-with-flags.js <hook-id> <script> <profiles>`, which checks whether the hook is enabled and prefers an in-process `run()` over spawning a second Node process.
- Gating lives in `scripts/lib/hook-flags.js`: a master switch (`ECC_HOOKS_ENABLED`), a profile (`ECC_HOOK_PROFILE` of `minimal`, `standard` or `strict`; default `standard`), and a per-ID off list (`ECC_DISABLED_HOOKS`). Environment beats plugin options, which beat `ecc/setup.json`.
- `hooks/hooks.metadata.json` holds IDs and descriptions in a sidecar, with a fingerprint per entry so CI catches reordering (`hooks/README.md`, `scripts/ci/validate-hooks.js`).
- Safety hooks fail closed on oversized input (over 1 MB). Others fail open (`scripts/hooks/run-with-flags.js`).

### 4.3 What each hook does

Profiles: m = minimal, s = standard, x = strict. Paths are under `scripts/hooks/` unless noted.

| Event, matcher | ID | Profiles | Can block? | What it does |
| --- | --- | --- | --- | --- |
| PreToolUse Bash | `pre:bash:dispatcher`, which runs: |  |  | `bash-hook-dispatcher.js` |
|  | `block-no-verify` | m s x | **Yes** | Blocks git `--no-verify` and `core.hooksPath` bypasses (65 KB parser) |
|  | `auto-tmux-dev` | s x | Rewrites | Tries to rewrite `npm run dev` into a detached tmux session (see 7.4) |
|  | `tmux-reminder`, `git-push-reminder` | x | No | Reminders |
|  | `commit-quality` | x | **Yes** | Checks staged files for secrets, debugger, lint and message format before commit |
|  | `gateguard-fact-force` | s x | **Yes** | See 4.4 |
| PreToolUse PowerShell | `pre:powershell:gateguard-fact-force` | s x | **Yes** | Same gate for PowerShell |
| PreToolUse Write | `pre:write:doc-file-warning` | s x | No | Warns on ad-hoc names such as `NOTES.md` or `TODO.md` outside structured folders |
| PreToolUse Edit, Write | `pre:edit-write:suggest-compact` | s x | No | Suggests `/compact` at 50 tool calls then every 25, or at 160k tokens on a 200k window (250k on 1M) |
| PreToolUse all, async | `pre:observe:continuous-learning` | s x | No | Appends the tool call to `observations.jsonl` |
| PreToolUse Bash, edits | `pre:governance-capture` | s x | No | No-op unless `ECC_GOVERNANCE_CAPTURE=1` |
| PreToolUse edits | `pre:config-protection` | s x | **Yes** | Denies edits to existing ESLint, Prettier, Biome, Ruff, Stylelint and markdownlint config and ignore files. Creating a first one is allowed. `pyproject.toml`, `tsconfig.json` and test configs are not covered |
| PreToolUse `^mcp__` | `pre:mcp-health-check` | s x | **Yes** | Probes the MCP server and blocks calls to unhealthy ones. Cached 2 minutes |
| PreToolUse edits | `pre:edit-write:gateguard-fact-force` | s x | **Yes** | See 4.4 |
| PreToolUse all | `pre:hookify-runtime` | m s x | If a rule says so | Evaluates `.claude/hookify.*.local.md` |
| UserPromptSubmit | `prompt:hookify-runtime` | m s x | If a rule says so | Prompt rules |
| UserPromptSubmit | `user-prompt:context-gate` | s x | No | Inert unless `ECC_CONTEXT_GATE_MODE=enforce`; then orders a checkpoint at 90% context |
| PostToolUse sync | `posttooluse-dispatcher.js` | varies | Hookify only | hookify, design-quality-check, edit accumulator, console.log warning, governance capture, activity tracker, metrics bridge, context monitor |
| PostToolUse async | same file | varies | No | Bash command logs, PR-created and build-complete notes, quality gate, observe, skill tracker |
| PostToolUseFailure | mcp health, skill tracker | s x | No | Marks servers unhealthy, records skill failures |
| PreCompact | `pre-compact.js` | s x | No | Writes an LLM summary to the session file through `claude -p` |
| SessionStart | `session:start`, `plan-canvas-sessions` | s x for canvas | No | See 4.5 |
| Stop | `hookify-runtime` | m s x | If a rule says so | Completion rules |
| Stop | `plan-canvas-pending` | m s x | **Yes** | Blocks the stop to deliver unread browser feedback |
| Stop | `stop-format-typecheck` | s x | No | Formats and runs `tsc` once over all JS/TS files edited this turn. 300 s budget |
| Stop | `check-console-log` | s x | No | Scans modified files |
| Stop, async | `session-end` | m s x | No | Writes the session summary file on every response |
| Stop | `evaluate-session` | m s x | Off by default | "Extract patterns" nudge; needs `stop_nudge_opt_in` (`skills/continuous-learning/config.json`, false) |
| Stop, async | `cost-tracker`, `desktop-notify` | m s x; s x | No | Cost rows, macOS notification |
| SessionEnd, async | `session-end-marker` | m s x | No | Marker, stops the observer |

### 4.4 GateGuard, the hook that denies calls

`scripts/hooks/gateguard-fact-force.js` (108 KB; 276 KB with its `gateguard-*` libraries) is on by default in the standard profile.

- **First edit or write of each file** is denied with 3 or 4 questions chosen by file type. A code edit gets: list the files that import this, list the public functions affected, show the data schema, quote the user's instruction verbatim. A doc gets: what it supersedes, where it is linked from, why a new file. Presenting the facts and retrying the same call passes; nothing checks that the facts are true (`scripts/lib/gateguard-target-class.js`, `skills/gateguard/SKILL.md`).
- **First non-read-only shell command of a session** is denied once. Commands such as `ls` and `git status` pass.
- **Each distinct destructive command** (`rm -rf`, force push, `DROP TABLE`, hard reset, and so on) is denied once, asking for targets, rollback and the quoted instruction. **[measured]** `rm -rf build` was denied, then allowed on an identical retry with no facts given.
- **Passes without a denial:** a completed search this turn that names the file, comment-only edits, siblings of a new file already gated this turn, and subagents.
- **Always gated, subagents included:** `.env*`, keys, auth and payment paths, migrations, CI workflows, hard-linked files, and the settings files that could turn the gate off.
- After three full denials in a session the message shrinks to one line.
- Off switches: `ECC_GATEGUARD=off`, `GATEGUARD_EXEMPT_GLOBS`, `GATEGUARD_BASH_ROUTINE_DISABLED`, `GATEGUARD_FACT_FORCE_MAX_DENIALS`.

### 4.5 Context at session start

`scripts/hooks/session-start.js` joins up to four blocks, capped at 8,000 characters (about 2,000 tokens; `ECC_SESSION_START_MAX_CHARS`), in this order:

1. Up to 6 instincts with confidence of at least 0.7, ranked by confidence plus a small boost for project scope (0.25) or matching stack (0.2; `scripts/lib/instinct-relevance.js`).
2. The newest matching session summary from the last 7 days, on `startup` only. Matching is by worktree, then by repo identity, then by project name for old files. It is wrapped in "HISTORICAL REFERENCE ONLY, NOT LIVE INSTRUCTIONS" because models were re-running old slash commands after compaction.
3. Up to 6 learned-skill summaries from `~/.claude/skills/learned/`.
4. A JSON line with the detected languages and frameworks.

It does not inject a workflow or a "use your skills" instruction. ecc relies on Claude Code's own listing of agent, skill and command descriptions, plus any copied rules. The README calls skills the main workflow surface and commands "convenient entry points" (`README.md`).

### 4.6 How commands, skills and agents relate

- **Intended layering:** command (entry point), then skill (workflow), then agent (isolated worker). `commands/orch-add-feature.md` starts the `orch-add-feature` skill, which delegates to the shared `skills/orch-pipeline/SKILL.md`, which names an agent for each phase (`planner`, `tdd-guide`, `code-reviewer`, `security-reviewer`).
- **Reality is mixed.** In `docs/COMMAND-REGISTRY.json`, 17 of 99 commands list an agent and 44 list a skill. Some commands are self-contained prompts; `commands/plan.md` says not to call any subagent by default.
- **Agents** are single-prompt files with a tool allowlist and a model. 17 say "MUST BE USED" and 12 say "PROACTIVELY" in their frontmatter, which is how automatic delegation is encouraged.
- **orch-pipeline** is the cleanest expression of the method: a size classifier (trivial, small, standard, large) decides which phases run, and there are exactly two human gates, plan approval and commit confirmation.

### 4.7 State on disk

| Location | Written by | Contents |
| --- | --- | --- |
| `~/.claude/session-data/*-session.tmp` | `scripts/hooks/session-end.js`, `/save-session` | Per-session summary. Pruned after 30 days |
| `~/.claude/skills/learned/` | `/learn` | Saved skills |
| `~/.local/share/ecc-homunculus/` | `skills/continuous-learning-v2/hooks/observe.sh` | Per-project observations, instincts, evolved output. Project ID is a 12-character hash of the git remote |
| `~/.claude/metrics/` | `cost-tracker.js`, `session-activity-tracker.js` | `costs.jsonl`, `tool-usage.jsonl`, snapshots |
| `~/.claude/bash-commands.log`, `cost-tracker.log` | `post-bash-command-log.js` | Every Bash command, redacted, 10 MB cap each |
| `~/.claude/ecc/state.db` | `scripts/lib/state-store/` | SQLite: sessions, skill_runs, skill_versions, decisions, install_state, governance_events, work_items |
| `~/.claude/state/skill-runs.jsonl` | `scripts/lib/skill-evolution/tracker.js` | Skill telemetry |
| `~/.claude/ecc/install-state.json` | installer | Ownership manifest (managed copy only) |
| `~/.claude/mcp-health-cache.json` | `mcp-health-check.js` | Server health |
| `~/.claude/plan-canvas/` | plan canvas | Open review sessions |
| `~/.gateguard/` | `gateguard-fact-force.js` | Per-session gate state |
| `$TMPDIR/claude-tool-count-*`, `ecc-ctx-warn-*`, `ecc-metrics-*` | compact and context hooks | Counters |
| `<repo>/.ecc/memory/`, `~/.ecc/memory/` | `ecc memory` CLI | Markdown memory vault with project, team and user scopes |
| `~/.claude/ck/` | `skills/ck/SKILL.md` | A second, independent per-project memory |
| `<repo>/.claude/plans/`, `.claude/prds/`, `.claude/PRPs/` | planning commands | Plans and PRDs |

## 5. What makes it unique

1. **Enforcement in hooks, not prose.** Fact-forcing, config protection, `--no-verify` blocking and batched format-and-typecheck all run whether or not the model remembers (`hooks/hooks.json`).
2. **Instincts.** Small, confidence-scored, project-scoped learned behaviours with promotion across projects and an `/evolve` step that clusters them into skills, commands or agents (`skills/continuous-learning-v2/SKILL.md`).
3. **Runtime hook profiles and per-ID disabling** without editing config (`scripts/lib/hook-flags.js`).
4. **A manifest-driven installer with ownership state**, dry runs, doctor, repair and safe uninstall (`manifests/`, `scripts/lib/install-lifecycle.js`).
5. **Honest internal evaluation.** The repo pre-registers trials of its own gate and publishes the negative result (`docs/gateguard/question-effectiveness.md`).
6. **Browser review of plans.** Annotate and approve a plan in a local page; a Stop hook delivers the feedback (`skills/plan-canvas/SKILL.md`, `scripts/hooks/plan-canvas-pending.js`).
7. **A native workflow for review** with dimension fan-out, dedupe and an adversarial verifier, which fails closed (`workflows/orch-review.workflow.js`).
8. **Breadth** across harnesses and domains that neither superpowers nor SuperClaude attempts.

## 6. Strengths

- **Well-tested plumbing.** 537 JS test files, 80% coverage gate, three operating systems (`package.json`, `.github/workflows/ci.yml`).
- **Comments that explain why.** Most hook rules carry the issue number and failure that caused them (`scripts/hooks/config-protection.js`, `scripts/hooks/cost-tracker.js`).
- **Good reviewer prompt.** `agents/code-reviewer.md` has a four-question pre-report gate, requires proof for HIGH and CRITICAL, lists common false positives, and says zero findings is acceptable.
- **Untrusted-input hygiene.** Plans and diffs are treated as data (`skills/tdd-workflow/SKILL.md`, `workflows/orch-review.workflow.js`). Tracked hookify files are ignored by default so cloning a repo cannot activate rules (`hooks/README.md`).
- **MCP restraint.** One default connector, and a written policy that drops context7, playwright, sequential-thinking and others in favour of skills around CLIs (`docs/MCP-CONNECTOR-POLICY.md`).
- **Path-scoped rules.** All 111 language rule files have `paths:` frontmatter, so they load only when matching files are touched (`rules/typescript/testing.md` and siblings).
- **Session restore is careful** about stale replays and cross-project leaks (`scripts/hooks/session-start.js`).

## 7. Weaknesses and costs

### 7.1 Context footprint

| Always-present content                 |       Bytes | Tokens (bytes/4) |
| -------------------------------------- | ----------: | ---------------: |
| Skill names and descriptions (328)     |     107,859 |           26,964 |
| Agent names and descriptions (72)      |      16,161 |            4,040 |
| Command names and descriptions (99)    |      15,426 |            3,856 |
| **Listing subtotal**                   | **139,446** |       **34,861** |
| `rules/common` (10 files, no `paths:`) |      19,904 |            4,976 |
| SessionStart injection, maximum        |       8,000 |            2,000 |
| **Total upper bound**                  | **167,350** |       **41,837** |

That is about a fifth of a 200k window before any work. It leaves out the `ecc:` prefixes (about 500 tokens). Claude Code may shorten long listings; the repo does not say by how much, so treat this as an upper bound. Only 2 commands opt out with `disable-model-invocation`; no skill does. `.claude-plugin/plugin.json` gives a plugin user no way to pick a subset.

Full bodies, if everything were read: skills 809k tokens, agents 123k, commands 103k. 41 skills exceed 500 lines. The largest is `skills/gateguard/SKILL.md` at 43.7 KB.

### 7.2 Per-tool-call hook overhead [measured]

Standard profile, warm medians. Bare sandboxed `node -e 0` took 43 ms. Async hooks do not hold up the call.

| Tool | Node processes (pre + post) | Sync pre, sum / slowest | Sync post | Async |
| --- | --: | --: | --: | --: |
| Read | 2 + 2 | 62 / 62 ms | 155 ms | about 300 to 500 ms each for pre and post |
| Bash | 4 + 2 | 243 / 108 ms | 77 ms | same |
| Edit | 6 + 2 | 380 / 93 ms | 177 ms | same |
| Write | 7 + 2 | 447 / 93 ms | 159 ms | same |
| MCP call | 3 + 2 | 165 / 95 ms | 81 ms | same |

If Claude Code runs matching hooks in parallel, the wait is closer to "slowest" than "sum". `observe` is the heaviest: Node spawns Bash, which spawns Python, before and after every tool call (about 300 ms with Homebrew Python, about 480 ms with the Xcode shim, whose cache the sandbox blocked). On Windows the comments cite several seconds (`skills/continuous-learning-v2/hooks/observe.sh`). `governance-capture` starts a process on every Bash and edit call to do nothing by default. SessionStart took about 300 ms. The five sync Stop hooks took 91 to 232 ms each, before any formatter or `tsc`.

### 7.3 GateGuard's cost and its headline claim

- `skills/gateguard/SKILL.md` advertises "+2.25 quality points" in its description, which loads into every session. The evidence is two tasks.
- `docs/gateguard/question-effectiveness.md` covers 336 billed trials: the benefit is "not established", the pre-registered confirmatory run was not significant (25/48 against 18/48, p = 0.210), and the cost is "a consistent 35 to 45% in turns and spend". The pilot scored 18/18 in every arm.
- The deny-then-retry design means a model can retry without facts (4.4).
- Denials interrupt parallel edit batches, so the hook denies sibling edits too (`CHANGELOG.md`).

### 7.4 Surprises

- **Tool calls are denied by default** by GateGuard, config protection, no-verify, MCP health and unread canvas feedback. Config protection has no "the user asked for it" path beyond disabling the hook (`scripts/hooks/config-protection.js`).
- **The tmux rewrite probably does not work.** **[measured]** For `npm run dev` the hook prints the whole event JSON with a changed `tool_input`, not `hookSpecificOutput.updatedInput`. `bash-hook-dispatcher.js` itself says echoing the event fails Claude Code's schema check. The string `updatedInput` appears nowhere in `scripts/`, `hooks/` or `tests/`, and the test checks only the hook's stdout (`tests/hooks/auto-tmux-dev.test.js`). Not tried live.
- **Learning is half on.** Every tool call's input and output (up to 5,000 characters each, regex-scrubbed) is recorded by default, but the observer that turns them into instincts is off (`skills/continuous-learning-v2/config.json`: `enabled: false`). A default install pays for capture and learns nothing unless enabled or `/learn` is run.
- **Background model calls.** Session-end (low context or every 50 messages) and pre-compact run `claude --model haiku -p` on up to 7,000 characters of transcript, with a 90 s timeout (`scripts/lib/llm-summary.js`). `ECC_SKIP_LLM_SUMMARY=1` stops it.
- **Settings changes you did not ask for:** commit attribution is switched off (4.1).
- **Sponsor content in the product.** The installer and CLI help print an Itô compute promotion (`scripts/install-apply.js`, `scripts/ecc.js`, `scripts/lib/compute-sponsor.js`). Four `ito-*` skills are in every plugin session's listing.
- **Configuration sprawl.** 131 distinct `ECC_`, `GATEGUARD_`, `CLV2_` or `COMPACT_` names appear in hook, library and learning code.

### 7.5 Duplication and drift

- **Planning:** `/plan`, `/plan-prd`, `/prp-prd`, `/prp-plan`, `/multi-plan`, `/plan-canvas`, `/feature-dev`, the `blueprint` and `plan-orchestrate` skills, and the `planner`, `architect` and `code-architect` agents.
- **Review:** `/code-review`, `/review-pr`, `/orch-review`, `/santa-loop`, `/astra-review`, `/quality-gate`, `santa-method`, and 27 reviewer agents.
- **Memory:** session files, learned skills, instincts, memory vault, `ck`, `state.db`, and checkpoints.
- **Deprecated skills still listed:** `continuous-learning` (v1) and `autonomous-loops`. The Stop hook still reads v1's config (`scripts/hooks/evaluate-session.js`).
- **The same 992-byte "Prompt Defense Baseline"** opens all 72 agents.
- **Stale docs:** `hooks/README.md` lists a dev-server blocker, Prettier on every edit and tsc on every edit as active; `pre-bash-dev-server-block.js`, `post-edit-format.js` and `post-edit-typecheck.js` are not registered in `hooks/hooks.json`. It lists the commit check without saying it is strict-only. `docs/COMMAND-AGENT-MAP.md` maps `/plan` to the planner agent, which `commands/plan.md` contradicts. `CLAUDE.md` advertises `/tdd` and `/e2e`, now retired. `README.md` says 95 shims in the Qoder section and 99 elsewhere.
- **Reach beyond coding:** freight, customs, energy procurement, investor outreach, healthcare, homelab, prediction markets and video skills (`skills/`).

### 7.6 External dependencies

`multi-*` commands need the third-party `ccg-workflow` runtime (`README.md`). `/astra-review` needs the Codex CLI and sends diffs to OpenAI. `/security-scan` runs `npx ecc-agentshield`, which is not in this repo (`skills/security-scan/SKILL.md`). The memory vault needs a global npm install even for plugin users (`skills/unified-memory/SKILL.md`). `rules/common/development-workflow.md` assumes `gh`, Context7 and Exa.

## 8. Parts worth taking

| Part | Evidence | Why |
| --- | --- | --- |
| Hook profiles and per-ID disable | `scripts/lib/hook-flags.js` | Small, and makes any hook set livable |
| PostToolUse dispatcher (many handlers, one process) | `scripts/hooks/posttooluse-dispatcher.js` | Cuts spawns; the PreToolUse side should have had it too |
| Batched format and typecheck at Stop | `scripts/hooks/post-edit-accumulator.js`, `stop-format-typecheck.js` | One run per turn instead of one per edit |
| Config protection | `scripts/hooks/config-protection.js` | A real QA failure mode. Needs a user-approved path |
| `--no-verify` block | `scripts/hooks/block-no-verify.js` | Right idea; 65 KB is more than a solo setup needs |
| Destructive-command gate only | `gateguard-fact-force.js` (`gateDestructiveShell`) | The narrow part with a clear purpose |
| SessionStart design: cap, worktree match, "historical only" wrapper | `scripts/hooks/session-start.js` | Solves replay and cross-project leaks |
| orch-pipeline: size tiers and two gates | `skills/orch-pipeline/SKILL.md` | Short and proportionate |
| code-reviewer pre-report gate | `agents/code-reviewer.md` | Reduces noise |
| orch-review workflow | `workflows/orch-review.workflow.js` | Fan-out, dedupe, adversarial check, fails closed |
| Hookify local rules | `scripts/hooks/hookify-runtime.js`, `skills/hookify-rules/SKILL.md` | User-written guardrails in Markdown |
| `paths:` scoped rules | `rules/typescript/` | Near-zero idle cost |
| MCP connector policy | `docs/MCP-CONNECTOR-POLICY.md` | A good test for adding a server |
| Plan handoff with RED/GREEN evidence | `skills/tdd-workflow/SKILL.md` | Fits a QA owner |
| Eval method for hooks | `docs/gateguard/question-effectiveness.md` | Pre-register, measure cost and effect |
| Instinct data model (confidence, scope, promotion) | `skills/continuous-learning-v2/SKILL.md` | Good idea; the capture pipeline is the expensive part |

## 9. Parts worth leaving

| Part | Evidence | Why |
| --- | --- | --- |
| The 328-skill catalog as a unit | `.claude-plugin/plugin.json` | About 27k tokens of listing, mostly off-topic for one developer |
| First-touch edit gate as a default | `docs/gateguard/question-effectiveness.md` | 35 to 45% more cost, benefit not shown by its own trials |
| observe.sh on every tool call | `skills/continuous-learning-v2/hooks/observe.sh` | Heaviest hook, output unused by default, stores code and output |
| auto-tmux-dev | `scripts/hooks/auto-tmux-dev.js` | Likely non-functional |
| Session LLM summaries on Stop | `scripts/lib/llm-summary.js` | Hidden model calls; Claude Code has its own memory and compaction |
| Six of the seven memory stores | 4.7 | Pick one |
| `multi-*`, `epic-*`, `prp-*`, `gan-*`, `ito-*`, operator and business skills | `commands/`, `skills/` | External runtimes, team process, sponsor or non-dev content |
| `ecc2/`, `src/llm/`, `docker/`, per-harness folders, translations | `ecc2/README.md`, `pyproject.toml` | Not needed for a Claude Code setup |
| 27 language reviewers | `agents/*-reviewer.md` | Keep the two or three that match the stack |
| Inline `node -e` bootstraps | `hooks/hooks.json` | They solve distribution to unknown machines, which a personal setup does not have |
| Prompt Defense Baseline in every agent | `agents/*.md` | About 248 tokens each time, generic |

## 10. Overlaps to expect

Names for the other two come from their own repomix files in `docs/framework_inspiration/`. I read their file lists, not their contents.

**superpowers (14 skills plus `diagnosing-superpowers`, one SessionStart hook)**

| superpowers | ecc equivalent |
| --- | --- |
| `test-driven-development` | `tdd-workflow` skill, `tdd-guide` agent, `rules/common/testing.md`, 15 language or framework test skills |
| `writing-plans`, `executing-plans`, `brainstorming` | `/plan`, `/plan-prd`, `blueprint`, `planner`; no direct Socratic equivalent beyond `/prp-prd` |
| `requesting-` and `receiving-code-review` | `/code-review`, `code-reviewer`, `orch-review`; ecc has nothing obvious for receiving review **[inferred]** |
| `subagent-driven-development`, `dispatching-parallel-agents` | `orch-pipeline`, `team-agent-orchestration`, `parallel-execution-optimizer` |
| `verification-before-completion` | `verification-loop` skill, `delivery-gate`, Stop hooks |
| `systematic-debugging` | `orch-fix-defect`, `agent-introspection-debugging`; weaker in ecc **[inferred]** |
| `using-git-worktrees`, `finishing-a-development-branch` | `scripts/worktree-lifecycle.js`, `/pr`, `git-workflow` |
| `using-superpowers` (injected at SessionStart) | None. Both write SessionStart context, so both would add to it |

Conflict to expect: superpowers makes skills mandatory through injected instructions; ecc enforces through hooks and "MUST BE USED" agents. Running both means two TDD skills, two planners and a gate that denies the edits a skill asks for.

**SuperClaude (30 `/sc:` commands, 20 agents, 7 modes, core files such as `RULES.md` and `FLAGS.md`)**

| SuperClaude | ecc equivalent |
| --- | --- |
| `/sc:implement`, `workflow`, `spawn`, `task`, `pm` | `orch-*`, `/feature-dev`, `loop-*` |
| `/sc:brainstorm`, `design`, `spec-panel` | `/plan-prd`, `architect`, `council` skill |
| `/sc:analyze`, `improve`, `cleanup` | `/code-review`, `/refactor-clean`, `refactor-cleaner` |
| `/sc:test`, `build`, `troubleshoot` | `/test-coverage`, `/build-fix`, language build resolvers |
| `/sc:research` | `deep-research`, `research-ops`, `exa-search` skills |
| `/sc:save`, `load`, `reflect` (Serena) | `/save-session`, `/resume-session`, `unified-memory`, session hooks |
| `MODE_Token_Efficiency` | `strategic-compact`, `token-budget-advisor`, `context-budget` |
| `MODE_*` files | `contexts/dev.md`, `research.md`, `review.md` (three small files, about 1.6 KB in total) |
| Role agents (`quality-engineer`, `security-engineer`) | `pr-test-analyzer`, `tdd-guide`, `security-reviewer` |
| `core/RULES.md`, `PRINCIPLES.md` | `rules/common/*` |

## 11. License

MIT, copyright 2026 Affaan Mustafa (`LICENSE`, `package.json`). Copying parts means keeping the notice. Some skills credit other authors in frontmatter: 52 are marked `origin: community`, others name a person or project (`skills/ck/SKILL.md` points to `sreedhargs89/context-keeper`). GateGuard points to `zunoworks/gateguard` and `pip install gateguard-ai` (`scripts/hooks/gateguard-fact-force.js`). Check per-file credit before reuse; I did not audit upstream licenses.

## 12. Open questions

1. How much of the 34.9k-token listing does Claude Code actually send? The repo does not say. Run `/context` with ecc on and off.
2. Do matching hooks run in parallel, and what is the real wait per call in a live session?
3. Does the tmux rewrite do anything, or does Claude Code drop the malformed output?
4. Which hook profile, `ECC_*` variables and rules are active on the owner's machine, and is the installed version the same as this snapshot?
5. Is there any instinct data in `~/.local/share/ecc-homunculus` worth migrating? With the observer off there may be only raw observations.
6. Has the owner found GateGuard's denials useful? Its trials cannot answer that for one person's work.
7. Which languages does the owner use? That decides which rules, reviewers and test skills matter.
8. Does anything depend on `ecc:` command names that a merged framework would have to keep?
9. What were the 7 unpacked test files excluded for?
