# SuperClaude Framework: profile

Source: `docs/framework_inspiration/SuperClaude_Framework-repomix.xml` (3,043,490 bytes, 426 files), repo `superclaude-org/superclaude_framework`, version 4.3.1 dated 2026-11-27 (`VERSION`, `CHANGELOG.md`). Profile written 2026-12-03. All paths below are paths inside that repomix unless marked otherwise.

How to read the numbers: sizes are UTF-8 bytes of the file content in the repomix, and tokens are bytes / 4. Counts come from a script over the `<file path>` blocks, not from the project's own docs. Nothing was installed or executed except `session-init.sh` (read first, then run once to measure its output) and syntax checks. The repomix carries no commit hash, and gitignored or binary files are absent from it.

Translations are noted but not profiled: 21 files, 439,258 bytes (`docs/user-guide-jp/`, `docs/user-guide-kr/`, `docs/user-guide-zh/`, `README-ja.md`, `README-kr.md`, `README-zh.md`). A further 24 Markdown files outside those folders are largely Japanese, including `PLUGIN_INSTALL.md`, `docs/mcp/mcp-integration-policy.md`, `docs/architecture/CONTEXT_WINDOW_ANALYSIS.md` and `docs/next-refactor-plan.md`.

## What it is

SuperClaude is a pack of Markdown prompts for Claude Code (30 slash commands, 20 subagent definitions, 7 "modes", 6 core rule files, MCP server notes) plus a small Python package that copies part of that pack into `~/.claude`, registers MCP servers, runs a health check, and auto-registers a pytest plugin. It calls itself a "meta-programming configuration framework" that works "through behavioral instruction injection" (`README.md`). Its stance is persona and workflow breadth: one command per development activity, a project-manager persona that claims to sit above everything, and a preference for MCP tools over native ones. There is no runtime that sits between the user and Claude. The Python classes that carry the framework's headline ideas (confidence, self-check, reflexion, parallel execution) are never called by the commands or agents (evidence under Weaknesses).

## Counts

| Thing | Measured | How counted | What the project says |
| --- | --- | --- | --- |
| Slash commands | 30 | `src/superclaude/commands/*.md` excluding `README.md` | 30 (`README.md`) |
| Files the installer actually copies as commands | 31 | `install_commands()` globs `*.md` with no README filter, unlike `install_agents()` (`src/superclaude/cli/install_commands.py`) | 30 |
| Agents | 20 | `src/superclaude/agents/*.md` excluding `README.md` | 20 (`README.md`) |
| Modes | 7 | `src/superclaude/modes/MODE_*.md` | 7 (`README.md`) |
| Core rule files | 6 | `src/superclaude/core/*.md` | "Core utilities" (`CLAUDE.md`) |
| Skills, pip/CLI channel | 1 | `src/superclaude/skills/*/SKILL.md` (`confidence-check`) | 1 (`docs/user-guide/claude-code-integration.md`) |
| Skills, plugin channel | 6 | `plugins/superclaude/skills/*/SKILL.md` | "7 skills", then a table listing 6 (`plugins/superclaude/README.md`) |
| Hooks, CLI channel | 0 installed | No code in `src/superclaude/cli/` reads `hooks.json` | "Session lifecycle hooks in `src/superclaude/hooks/`" (`CLAUDE.md`) |
| Hooks, plugin channel | 3 events | `plugins/superclaude/hooks/hooks.json`: SessionStart, Stop, PostToolUse | 3 (`plugins/superclaude/README.md`) |
| MCP servers, CLI registry | 9 plus the AIRIS gateway | keys of `MCP_SERVERS` in `src/superclaude/cli/install_mcp.py` | "8" in the README stats table, which then lists 9 (`README.md`); "10 servers" (`CLAUDE.md`) |
| MCP servers, plugin channel | 2 (context7, sequential-thinking) | `plugins/superclaude/.mcp.json` | 2 (`plugins/superclaude/README.md`) |
| MCP JSON configs | 10 in `src`, 8 in `plugins` | `*/mcp/configs/*.json`; two of the ten are marked DEPRECATED (`src/superclaude/mcp/configs/airis-agent.json`, `mindbase.json`) |  |
| CLI subcommands | 6 | `install`, `mcp`, `update`, `install-skill`, `doctor`, `version` (`src/superclaude/cli/main.py`). No `uninstall`. |  |
| pytest fixtures | 5 | `src/superclaude/pytest_plugin.py` | 5 (`CLAUDE.md`) |
| Test functions | 215 in 19 files | AST count of `test*` functions under `tests/` | 136 (`CLAUDE.md`) |
| CI workflows | 5 | `.github/workflows/*.yml` |  |

## Tech stack

- Languages: Markdown (nearly all behaviour), Python 3.10+ (`pyproject.toml`), Bash (`install.sh`, `scripts/session-init.sh`), one TypeScript file kept "for reference" (`plugins/superclaude/skills/confidence-check/SKILL.md`).
- Runtime dependencies: `pytest>=7`, `click>=8`, `rich>=13` (`pyproject.toml`). pytest is a runtime dependency because the package is a pytest plugin.
- Dev dependencies: pytest-cov, pytest-benchmark, scipy, black, ruff, mypy (`pyproject.toml`). `CLAUDE.md` requires UV for all Python commands.
- Packaging: hatchling wheel on PyPI as `superclaude` (`pyproject.toml`); an npm wrapper `@bifrost_inc/superclaude` whose `postinstall` runs `./bin/install.js` (`package.json`), but no `bin/` folder is in the repomix; a Claude Code plugin tree at `plugins/superclaude/`. `force-include` in `pyproject.toml` maps `src` to `superclaude/_src` and `plugins` to `superclaude/_plugins`, so by that config the wheel carries the command set three times.
- External tooling the content assumes: Docker (gateway), Node 18+ and the `claude` CLI (hard prerequisites in `check_prerequisites()`, `src/superclaude/cli/install_mcp.py`), `uv`/`uvx` for Serena.
- CI: pytest on 3.10, 3.11, 3.12, ruff check and format, a "plugin is loaded" check, `superclaude doctor` (`.github/workflows/test.yml`, `quick-check.yml`). mypy is configured but not run in those two workflows. No CI step runs an LLM or checks that a command changes Claude's behaviour.

## How it works

### Install flow and what gets written where

| Step | Writes | Evidence |
| --- | --- | --- |
| `superclaude install` | 31 files to `~/.claude/commands/sc/`, 20 files to `~/.claude/agents/`. Existing files are skipped unless `--force`. | `src/superclaude/cli/install_commands.py` |
| `superclaude update` | Same, with `force=True` for both, so same-named files in `~/.claude/agents/` are overwritten. Nothing stale is removed. | `src/superclaude/cli/main.py` |
| `superclaude install-skill <name>` | Copies one skill to `~/.claude/skills/`. Only looks in the package's `skills/` and the repo-root `skills/`, so only `confidence-check` resolves. The docstring example `pm-agent` is not a skill in the repo. | `src/superclaude/cli/install_skill.py`, `src/superclaude/cli/main.py` |
| `superclaude mcp` | Default choice `g` installs the gateway (below). Otherwise one `claude mcp add` per server, API keys passed as `-e KEY=value`. | `src/superclaude/cli/install_mcp.py` |
| `./install.sh` | Editable `uv pip install -e ".[dev]"` then `superclaude install` and `doctor`. Installs UV by piping a script to `sh` if missing. | `install.sh` |
| Plugin (`claude --plugin-dir ./plugins/superclaude`) | Commands, agents, 6 skills, 3 hooks, 2 MCP servers through `plugin.json`. | `plugins/superclaude/.claude-plugin/plugin.json` |

**Modes and core rules are not installed by any of these paths.** No Python, shell or JSON file in `src/`, `plugins/`, `scripts/` or `install.sh` copies or imports `modes/` or `core/`, and `plugin.json` has no key for them. The sync script protects the plugin repo's own `core/` and `modes/` folders but still has no loading mechanism (`scripts/sync_from_framework.py`). `docs/architecture/CONTEXT_WINDOW_ANALYSIS.md` describes the older installer that unpacked everything into `~/.claude/superclaude/`; that installer is gone. So in 4.3.1 the 7 modes exist as files in the wheel, and `FLAGS.md` defines flags (`--think-hard`, `--uc`, `--delegate`) that only reach Claude if the user invokes `/sc:help` or wires the files in by hand.

### Hook events

Plugin channel only (`plugins/superclaude/hooks/hooks.json`):

1. `SessionStart`, command: `session-init.sh`, with `"timeout": 10000` (the `src` copy says 10, and Claude Code timeouts are in seconds, so 10000 looks like a milliseconds mistake). The script prints git state, a `/context` reminder, and three "core services" lines (294 bytes measured). It checks nothing about those services (`plugins/superclaude/scripts/session-init.sh`).
2. `Stop`, prompt: asks whether there are uncommitted changes or unfinished tasks.
3. `PostToolUse` on `Write|Edit`, prompt: "Verify the edit was correct ... fix them immediately." This fires an extra model call per edit.

`src/superclaude/hooks/README.md` says the two hook files must stay in sync; they do not (the `src` one has only SessionStart).

### How context is injected

By ordinary Claude Code mechanisms only. Command and agent names and descriptions are always listed; bodies load on invocation. There is no CLAUDE.md import and no session bootstrap text beyond the 294-byte plugin hook.

### Commands vs modes vs agents

- **Commands** are the real surface. Most share a template (24 of 30 contain a "**Will Not:**" list): Triggers, Usage, Behavioral Flow, MCP Integration, Tool Coordination, Key Patterns, Examples, Boundaries with "Will / Will Not" (for example `src/superclaude/commands/implement.md`). They are prose instructions. None uses `$ARGUMENTS`, argument hints, `allowed-tools`, `model` or `context: fork`. Frontmatter carries `category`, `complexity`, `mcp-servers`, `personas`, which are not among the fields the project itself lists as recognised by Claude Code (`docs/user-guide/claude-code-integration.md`).
- **Personas** named in command frontmatter mostly do not resolve to agents: 18 distinct values, 5 match an agent filename (`technical-writer`, `system-architect`, `quality-engineer`, `deep-research-agent`, `pm-agent`), 13 do not (`architect` in 9 commands, `security` in 7, `frontend`, `backend`, `qa-specialist`, and so on).
- **Agents** are role sheets, mostly 2.3 to 3.1 KB with Triggers, Behavioral Mindset, Focus Areas, Key Actions, Outputs, Boundaries (`src/superclaude/agents/quality-engineer.md`). None of the 20 declares `tools` or `model`, so each inherits everything. Outliers: `pm-agent.md` 22,175 bytes, `socratic-mentor.md` 12,060, `business-panel-experts.md` 9,821.
- **Modes** are behaviour sheets with activation triggers (`src/superclaude/modes/MODE_Orchestration.md`). With no loader they act as reference text. Three have plugin skills with a similar purpose (`brainstorm`, `deep-research`, `token-efficiency` under `plugins/superclaude/skills/`).
- The one explicit pipeline is in `src/superclaude/commands/agent.md`: confidence-check skill (0.90 gate), `@deep-research`, `@repo-index`, implement, `@self-review`. It says the plugin "launches `/sc:agent` automatically at session start". No hook does that.

### PM agent and confidence checks

- `/sc:pm` (21,018 bytes) and `pm-agent.md` (22,175 bytes) both describe a PM that "ALWAYS activates" at session start, restores four Serena memories, runs Plan-Do-Check-Act, checkpoints every 30 minutes, and writes to `docs/temp/`, `docs/patterns/`, `docs/mistakes/` (`src/superclaude/commands/pm.md`, `src/superclaude/agents/pm-agent.md`). No hook or bootstrap triggers it; the closest thing is the plugin `pm` skill, whose description says it "Auto-activates at session start" and leaves that to the model (`plugins/superclaude/skills/pm/SKILL.md`). `docs/pm-agent-implementation-status.md` marks each part "Documented (Implementation Pending)" and lists the Serena calls and `think_about_*` hooks as unchecked to-dos.
- Confidence check: five weighted questions (no duplicates 25, architecture 25, official docs 20, OSS reference 15, root cause 15) with bands at 0.90 and 0.70 (`plugins/superclaude/skills/confidence-check/SKILL.md`, `src/superclaude/pm_agent/confidence.py`). As a checklist prompt it is clear and short (828 tokens).
- The code behind it is weak. In `confidence.ts` four of five checks just return a flag the caller set (`src/superclaude/skills/confidence-check/confidence.ts`; the plugin copy still has four "This is a placeholder" comments). The Python version adds file-existence proxies: any `README.md`, `CLAUDE.md` or `docs/` up the tree counts as "official docs verified", any `docs/research/*.md` counts as an OSS reference, and any `pyproject.toml` or `package.json` counts as architecture compliance (`src/superclaude/pm_agent/confidence.py`).
- The pytest hook that applies it passes only test name, file and markers, so root cause always scores 0 and the maximum possible score is 0.85. The documented 0.90 gate is therefore unreachable there, and the hook gates at 0.70 instead (`src/superclaude/pytest_plugin.py`).
- The bands disagree across files: 70 to 89 means "Present alternatives" in `SKILL.md` and "Continue investigation, DO NOT implement yet" in `get_recommendation()` (`confidence.py`).
- Self-check is four questions plus red-flag words, evaluated on a dict the caller fills in, for example `tests_passed=True` and any `test_output` containing "passed" (`src/superclaude/pm_agent/self_check.py`). It runs no command.

### MCP gateway

`install_airis_gateway()` (`src/superclaude/cli/install_mcp.py`): requires a running Docker daemon; creates `~/.superclaude/airis-mcp-gateway/`; downloads `compose.yaml`, `mcp-config.json`, `routing-table.json` and a catalog from the `main` branch of a third-party repo (`agiletec-inc/airis-mcp-gateway`); disables two backends that need other containers; writes `.env` with `HOST_WORKSPACE_DIR=~/github`; runs `docker compose up -d`; polls `localhost:9400/health`; registers an SSE server at user scope. The integrity hashes exist as constants set to `None`, which means "skip", while `CHANGELOG.md` 4.3.0 lists "SHA-256 integrity verification" as shipped. The "98% token reduction" and "60+ tools" figures are strings in this repo; the gateway code that would prove them is not here.

### State

| State | Location | Writer |
| --- | --- | --- |
| PM session memory | Serena MCP memories (`pm_context`, `last_session`, `next_actions`) | Instructed in `pm.md`, `load.md`, `save.md`; no code |
| PDCA notes | `docs/temp/`, `docs/patterns/`, `docs/mistakes/`, also `docs/pdca/` | Instructed in `pm.md` |
| Reflexion (pytest side) | `docs/memory/solutions_learned.jsonl`, `docs/mistakes/*.md`, optional `curl` to `localhost:18003` | `src/superclaude/pm_agent/reflexion.py` |
| Reflexion (engine side) | `docs/memory/reflexion.json` | `src/superclaude/execution/self_correction.py`, read by `execution/reflection.py` |
| Research reports | `claudedocs/` | Instructed in `src/superclaude/commands/research.md` |

The two reflexion stores use different files and formats and never read each other.

## What makes it unique

- Breadth across non-coding work: business panel of nine named strategists (`src/superclaude/commands/business-panel.md`), an 18.6 KB spec review panel with named requirements and testing experts (`src/superclaude/commands/spec-panel.md`), estimation, teaching personas.
- A pre-implementation confidence gate as a first-class idea (`skills/confidence-check/SKILL.md`).
- Command boundaries with explicit hand-offs: brainstorm stops at requirements, research stops at a report, implement points to test then git (`src/superclaude/commands/brainstorm.md`, `research.md`, `implement.md`). This is the 2026 direction (`CHANGELOG.md` 4.2.0).
- A pytest plugin as the delivery vehicle for agent patterns (`pyproject.toml` `pytest11` entry point).
- A real installer health check with categories, JSON output and secret redaction (`src/superclaude/cli/diagnostics/`, 64 of the 215 tests).
- It documents its own gaps against Claude Code (`docs/user-guide/claude-code-integration.md`, `KNOWLEDGE.md`).

## Strengths

- Cheap when idle. Always-listed cost measured at about 1,437 tokens for the CLI channel: 31 command entries 2,856 bytes plus 20 agent entries 2,893 bytes. Plugin channel about 1,800 tokens (2,822 + 2,893 + 1,191 for 6 skills + 294 hook output), before MCP tool schemas. Listing format was approximated as `- name: description`.
- Simple, inspectable install: file copies, skip-by-default, no daemon unless the gateway is chosen (`src/superclaude/cli/install_commands.py`).
- Ten commands carry an explicit "Availability fallback" line for missing MCP servers (for example `src/superclaude/commands/implement.md`).
- `doctor` is well built and well tested (`tests/unit/test_doctor_*.py`, `tests/integration/test_doctor_cli.py`).
- `RULES.md` has several good compact rules: scope discipline, failure investigation, no invented metrics, temporal awareness (`src/superclaude/core/RULES.md`).
- The troubleshoot skill is tight (1,372 bytes) and says plainly never to retry without knowing why (`plugins/superclaude/skills/troubleshoot/SKILL.md`).

## Weaknesses and costs

**Documented vs implemented.** This is the main finding.

| Claim | Reality |
| --- | --- |
| PM agent runs at every session start (`commands/pm.md`) | No hook or bootstrap invokes it. Status doc says pending (`docs/pm-agent-implementation-status.md`). |
| `/sc:agent` auto-launches (`commands/agent.md`) | No mechanism. |
| 7 adaptive modes (`README.md`) | Not installed or loaded by any channel. |
| "Layer 0 bootstrap", intent classification, workflow metrics "implemented in pm.md" (`docs/memory/token_efficiency_validation.md`) | `pm.md` contains none of "Layer 0", "bootstrap", "Ultra-Light", "workflow_metrics" or "greedy". `docs/memory/workflow_metrics.jsonl` holds one hand-written entry. |
| Parallel engine, 3.5x faster (`CLAUDE.md`) | `ParallelExecutor` runs Python callables in threads and its speedup estimate assumes each task takes 1 second, marked "placeholder" (`src/superclaude/execution/parallel.py`). It does not dispatch Claude subagents. Outside docs and tests nothing imports `superclaude.execution`. |
| Confidence check "Precision 1.000, Recall 1.000, 8/8 test cases", "production testing" (`SKILL.md`) | The test cases are not in the repo. `docs/plugin-reorg.md` names `plugins/superclaude/tests/confidence/test_cases.json`, which does not exist. |
| 94% hallucination detection (`self_check.py`), 25 to 250x ROI (`CLAUDE.md`) | No benchmark in the repo. The same framework's `RULES.md` says "No Fake Metrics". |
| All 30 commands have scope boundaries (`CHANGELOG.md` 4.2.0) | 26 have a boundaries or completion section. `agent.md`, `index-repo.md`, `recommend.md`, `sc.md` do not. Only 8 have the stronger CRITICAL BOUNDARIES block and 1 COMPLETION CRITERIA, and the plugin copies have none. |
| SHA-256 verification (`CHANGELOG.md` 4.3.0) | Hash constants are `None` (`install_mcp.py`). |
| Plugin build (`make build-plugin`) | Script reads `plugins/superclaude/manifest/metadata.json`; no `manifest/` folder is in the repomix (`scripts/build_superclaude_plugin.py`). |
| TypeScript agents in `pm/`, `research/`, `index/` (`AGENTS.md`) and `make reinstall-plugin` (`AGENTS.md`, `PLUGIN_INSTALL.md`) | Folders and make targets absent. |

**Duplication.** `src/superclaude/` and `plugins/superclaude/` are hand-kept twins: 67 files identical, 18 drifted (15 commands, `hooks.json`, `clean_command_names.py`, `confidence.ts`). Plugin users get 15 older command texts. Four copies of `confidence.ts` exist in three different versions (`.claude/skills/`, `skills/`, `plugins/`, `src/`). Two deep-research agents (`deep-research.md`, `deep-research-agent.md`). PM exists as a command, an agent and a skill. `index` and `index-repo` overlap.

**Invocation cost.** Heaviest bodies: `recommend.md` 32,574 bytes (about 8,100 tokens, including hard-coded Turkish keyword tables and Python-looking pseudocode), `pm-agent.md` about 5,500, `pm.md` about 5,250, `spec-panel.md` about 4,650. If a user restores the old pattern and imports all modes and core files, that is 76,402 bytes, about 19,100 tokens every session. `docs/architecture/CONTEXT_WINDOW_ANALYSIS.md` records that earlier versions used 55 to 60% of the context window.

**Hook cost (plugin).** A prompt hook on every Write or Edit plus one on every Stop. Whether a prompt hook can read the file or "fix" anything is not shown in the repo.

**Quality signals in the repo.** Test runs wrote into the committed repo: `docs/memory/solutions_learned.jsonl` has 120 records that reduce to 7 distinct (test name, error type) pairs, and `docs/mistakes/` has 9 files, all from tests that construct `ReflexionPattern()` with the default directory (`tests/unit/test_reflexion.py`). The same default means any project that installs the package and uses the `reflexion` marker or fixture gets `docs/memory/` and `docs/mistakes/` created in its working directory (`src/superclaude/pm_agent/reflexion.py`).

**Broken or stale files that reach users.** `agent.md` has no opening `---` and `business-panel.md` puts its YAML in a code block, so neither has parsed frontmatter. `README.md` installs as `/sc:README`. `sc.md` reports version 4.1.7 and lists five commands. `TASK.md` was last updated 2025-11-12. `.github/workflows/pull-sync-framework.yml` is a plugin-repo job on a 6-hour cron with no repository guard, living in the framework repo.

**External dependencies.** 8 MCP names are referenced across command frontmatter (sequential 12 commands, context7 11, serena 9, playwright 8). Magic, Morph and Tavily need API keys (`install_mcp.py`). Most `npx` servers are unpinned (`@latest` or no version); Serena installs from a git URL.

**No behavioural evidence.** 215 tests cover the CLI and the Python classes. None checks that a command, agent or skill changes what Claude does.

## Parts worth taking

| Part | Evidence | Note |
| --- | --- | --- |
| Five-question confidence checklist (prompt only) | `plugins/superclaude/skills/confidence-check/SKILL.md` | Drop the invented metrics and the code |
| Stop-here boundaries with named next step | `src/superclaude/commands/brainstorm.md`, `research.md`, `estimate.md`, `spawn.md`, `task.md`, `troubleshoot.md`, `workflow.md`, `business-panel.md` (the 8 with CRITICAL BOUNDARIES) | Use the `src` text, not the plugin text |
| MCP availability fallback line | `src/superclaude/commands/implement.md` and 9 others | One sentence, removes a class of failures |
| Spec review panel, especially the testing experts | `src/superclaude/commands/spec-panel.md` | Fits a QA owner; trim from 18.6 KB |
| Post-implementation four questions | `src/superclaude/agents/self-review.md` | Short, evidence-first |
| Root-cause-first protocol | `plugins/superclaude/skills/troubleshoot/SKILL.md`, `src/superclaude/commands/pm.md` (Self-Correcting Execution) |  |
| Repo index with a freshness rule | `src/superclaude/agents/repo-index.md`, `src/superclaude/commands/index-repo.md` | The 94% saving is a claim, not a measurement |
| Infrastructure rule: read official docs before config changes | `src/superclaude/modes/MODE_Orchestration.md` |  |
| `doctor` structure: categories, skipped vs fail, JSON, redaction | `src/superclaude/cli/diagnostics/` | Pattern, if an installer is ever needed |
| Selected rules | `src/superclaude/core/RULES.md` (Scope Discipline, Failure Investigation, Professional Honesty, Temporal Awareness) |  |

## Parts worth leaving

| Part | Evidence | Why |
| --- | --- | --- |
| PM agent and `/sc:pm` as written | `src/superclaude/agents/pm-agent.md`, `src/superclaude/commands/pm.md` | 43 KB of unenforced process, Serena-bound |
| `pm_agent/` and `execution/` Python | `src/superclaude/pm_agent/`, `src/superclaude/execution/` | Scores flags the caller sets; not connected to Claude |
| pytest plugin | `src/superclaude/pytest_plugin.py` | Auto-registers in every environment that has the package, can skip tests on a heuristic score |
| Modes as a separate layer | `src/superclaude/modes/` | No loader; skills do this natively |
| Flag vocabulary | `src/superclaude/core/FLAGS.md` | Never loaded by 4.3.1; overlaps native effort controls |
| `/sc:recommend` | `src/superclaude/commands/recommend.md` | 8,100 tokens to pick a command |
| `/sc:git`, `/sc:build`, `/sc:explain`, `/sc:document` | same folder; `docs/next-refactor-plan.md` itself flags `git` as a deletion candidate and `build`, `explain` as overlapping native commands | Generic prose |
| Prompt hook on every edit | `plugins/superclaude/hooks/hooks.json` | Cost per edit without evidence of effect |
| Gateway installer | `src/superclaude/cli/install_mcp.py` | Unpinned third-party compose file from `main` |
| Symbol and abbreviation systems | `src/superclaude/core/BUSINESS_SYMBOLS.md`, `src/superclaude/modes/MODE_Token_Efficiency.md` | Claimed 30 to 50% saving unmeasured |
| Twin source trees | `src/superclaude/` and `plugins/superclaude/` | 18 files already drifted |

## Overlaps with superpowers

Superpowers paths refer to `superpowers-repomix.xml`.

| Concern | SuperClaude | superpowers | Difference |
| --- | --- | --- | --- |
| Requirements discovery | `commands/brainstorm.md`, `modes/MODE_Brainstorming.md`, plugin `skills/brainstorm` | `skills/brainstorming/SKILL.md` | superpowers gates building on an approved design doc and reports eval numbers |
| Planning | `commands/workflow.md`, `commands/design.md` | `skills/writing-plans/SKILL.md` | superpowers specifies a plan file format consumed by scripts |
| Debugging | `commands/troubleshoot.md`, `agents/root-cause-analyst.md`, plugin `skills/troubleshoot` | `skills/systematic-debugging/SKILL.md` | Same rule; superpowers adds phases and a three-fix stop |
| Verification | `pm_agent/self_check.py`, `agents/self-review.md` | `skills/verification-before-completion/SKILL.md`, `skills/executing-plans/scripts/task-done` | superpowers makes a script run the test command |
| Testing | `commands/test.md`, `agents/quality-engineer.md` | `skills/test-driven-development/` | SuperClaude tests after implementing; superpowers tests first |
| Delegation | `commands/spawn.md`, `commands/task.md`, 20 agents | `skills/subagent-driven-development/`, `skills/dispatching-parallel-agents/` | Named personas vs general-purpose subagents with prompt templates |
| Session start | `session-init.sh` status lines (plugin only) | `hooks/session-start` skill bootstrap |  |
| Token saving | Token Efficiency mode, PROJECT_INDEX | Reference files, artifacts handed over as files |  |
| Only here | business panel, spec panel, estimation, MCP install, teaching agents, doctor |  |  |

## License

MIT, "Copyright (c) 2024 SuperClaude Framework Contributors" (`LICENSE`, `pyproject.toml`). Reuse needs the copyright and permission notice kept. The AIRIS gateway and MCP servers it installs carry their own licenses, not included here.

## Open questions

1. What does an actual session with these commands do differently from plain Claude Code? No behavioural test exists in the repo.
2. Does the separate `SuperClaude_Plugin` repo ship tuned `core/` and `modes/` and load them? `scripts/sync_from_framework.py` implies it keeps its own versions. Not in this repomix.
3. Do the plugin prompt hooks return a shape Claude Code accepts, and what do they cost per session?
4. Is the published wheel really triplicated, and does the npm package contain the missing `bin/`? Inferred from config only.
5. Where do 98%, 94%, 3.5x and 25 to 250x come from? `KNOWLEDGE.md` repeats them without data files.
6. Local observation, not from the repomix: the machine this profile was written on lists `sc:*` commands, including `sc:README` and `sc:agent` with the description "name: sc:agent", and an AIRIS gateway MCP server. That matches the installer findings above. Which parts are used day to day is worth asking before choosing what to keep.
