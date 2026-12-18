# Superpowers: profile

Source: `docs/framework_inspiration/superpowers-repomix.xml` (1,553,675 bytes, 232 files), repo `obra/superpowers`, version 7.0.2 dated 2026-11-03 (`.claude-plugin/plugin.json`, `RELEASE-NOTES.md`). Profile written 2026-12-03. All paths below are paths inside that repomix.

How to read the numbers: sizes are UTF-8 bytes of the file content in the repomix, and tokens are bytes / 4. Counts come from a script over the `<file path>` blocks. Nothing was installed, no test was run, no live session was driven. The repomix carries no commit hash. Two things the project relies on are outside it: the `evals/` harness (separate repo, gitignored) and the marketplace repos. No translated documentation was found.

## What it is

Superpowers is a zero-dependency plugin of 15 process skills plus one session-start hook. The hook injects one short skill that orders the agent to check for a matching skill before doing anything, and the other 14 then load on demand. Together they form a fixed path from idea to merged branch: brainstorm, design doc, plan file, isolated worktree, task-by-task execution with test-first rules and fresh-context review, verification, finish the branch. It supports 16 coding-agent harnesses from one set of skill files (`README.md`). Its distinguishing belief is that a skill is code that shapes agent behaviour, so changing one needs a failing test first (`AGENTS.md`, `skills/writing-skills/SKILL.md`).

## Counts

| Thing | Measured | How counted |
| --- | --- | --- |
| Skills | 15 | `skills/*/SKILL.md` |
| Slash commands | 0 | No `commands/` folder. Removed in v5.1.0 (`RELEASE-NOTES.md`). |
| Named agents | 0 | No `agents/` folder. The only one, `code-reviewer`, was removed in v5.1.0 (`RELEASE-NOTES.md`). Subagents are `general-purpose` with prompt templates. |
| Subagent prompt templates | 16 | implementer, task-reviewer, re-review (`skills/subagent-driven-development/`), code-reviewer (`skills/requesting-code-review/`), builder-check (`skills/brainstorming/`), 11 files in `skills/diagnosing-superpowers/prompts/` (one is shared preamble) |
| Modes | 0 |  |
| Hooks | 1 event | `hooks/hooks.json`: SessionStart, matcher `startup\|clear\|compact`. `hooks/hooks-cursor.json` is the Cursor equivalent. |
| MCP servers | 0 | No MCP config; "zero-dependency plugin by design" (`AGENTS.md`) |
| Helper scripts inside skills | 8 executables plus the brainstorm server | `sdd-workspace`, `sdd-repo`, `task-brief`, `review-package` (`skills/subagent-driven-development/scripts/`), `task-start`, `task-done` (`skills/executing-plans/scripts/`), `find-polluter.sh` (`skills/systematic-debugging/`), `render-graphs.js` (`skills/writing-skills/`); server in `skills/brainstorming/scripts/` (5 files) |
| Files under `skills/` | 79 files, 429,159 bytes |  |
| Harnesses in install docs | 16 | `###` headings between Installation and The Basic Workflow in `README.md` |
| Version-synced manifests | 12 | `.version-bump.json` |
| Test files | 78 files, 424,109 bytes in 20 folders | `tests/**` (includes prompts, helpers, fixtures) |
| Forcing devices | 4 skills with an "Iron Law"; 8 SKILL.md files with a "Common Rationalizations" heading; 103 table rows that open with a quoted phrase (mostly excuses to rebut) | grep over `skills/*/SKILL.md` |

Skill sizes (SKILL.md bytes): subagent-driven-development 19,739; executing-plans 18,363; writing-skills 16,737; brainstorming 15,189; writing-plans 10,334; test-driven-development 9,577; systematic-debugging 9,529; finishing-a-development-branch 7,780; diagnosing-superpowers 6,940; using-git-worktrees 6,812; receiving-code-review 6,202; dispatching-parallel-agents 6,077; verification-before-completion 3,645; using-superpowers 3,191; requesting-code-review 2,973. Total about 143,100 bytes, about 35,800 tokens, never all loaded at once.

## Tech stack

- Languages: Markdown for behaviour; Bash for the hook and helpers; Node.js (CommonJS, built-in modules only) for the optional brainstorm server (`skills/brainstorming/scripts/server.cjs`); JS/TS adapters for OpenCode and Pi (`.opencode/plugins/superpowers.js`, `.pi/extensions/superpowers.ts`); Python for the Hermes adapter (`.hermes-plugin/__init__.py`) and one token-analysis script (`tests/claude-code/analyze-token-usage.py`).
- Runtime dependencies: none declared (`package.json`). git and bash are assumed; on Windows a polyglot wrapper finds Git Bash and exits quietly if none exists (`hooks/run-hook.cmd`).
- Test tooling: Bash scripts, node test files, a little pytest (`tests/hermes/`). The only npm test dependency is `ws`, in `tests/brainstorm-server/package.json`. The root `package.json` has no scripts, so the `npm test` mentioned in `README.md` applies to that subfolder only.
- Packaging: Claude Code plugin and marketplace manifests (`.claude-plugin/`), plus per-harness manifest folders. Two scripts build the Codex package and mirror (`scripts/package-codex-plugin.sh`, `scripts/sync-to-codex-plugin.sh`). `scripts/bump-version.sh` keeps 12 version fields in step.
- CI: there is no `.github/workflows/` in the repomix. `.pre-commit-config.yaml` only lints `evals/`.

## How it works

### Install flow and what gets written where

`/plugin install superpowers@claude-plugins-official` (or the project's own marketplace). Nothing is copied into `~/.claude/commands`, `agents` or `CLAUDE.md`; the plugin folder is the install (`README.md`, `.claude-plugin/plugin.json`). At run time it writes:

| Path | Content | Evidence |
| --- | --- | --- |
| `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` (committed) | Design docs | `skills/brainstorming/SKILL.md` |
| `docs/superpowers/plans/YYYY-MM-DD-<feature>.md` | Plans | `skills/writing-plans/SKILL.md` |
| `.superpowers/sdd/<plan>/` (self-ignoring `.gitignore`) | Ledger `progress.md`, task briefs, reports, test logs, review diffs | `skills/subagent-driven-development/scripts/sdd-workspace` |
| `.superpowers/brainstorm/` or `/tmp/brainstorm-*` | Visual companion sessions | `skills/brainstorming/scripts/start-server.sh` |
| `.worktrees/` (added to `.gitignore` and committed if needed) | Fallback git worktrees | `skills/using-git-worktrees/SKILL.md` |
| `~/.superpowers/diagnosing-superpowers/<session>/` | Diagnosis cases | `skills/diagnosing-superpowers/SKILL.md` |

Spec and plan locations can be overridden by user preference, per those skills.

### Session start and skill triggering

1. `hooks/hooks.json` fires on startup, `/clear` and after compaction (`async: false`). Resume is not in the matcher.
2. `hooks/session-start` reads `skills/using-superpowers/SKILL.md` using Bash builtins only (no child processes, so it survives a broken PATH), JSON-escapes it, wraps it in `<EXTREMELY_IMPORTANT>`, and emits `hookSpecificOutput.additionalContext` for Claude Code. Other harnesses get their own field names.
3. The injected text says: if there is "even a 1% chance a skill might apply" the agent "ABSOLUTELY MUST" invoke it, before any response, including clarifying questions or reading files. It lists 12 rationalizations with rebuttals, orders process skills before implementation skills, and puts user instructions above skills (`skills/using-superpowers/SKILL.md`).
4. Selection among the other skills uses Claude Code's native skill listing. Descriptions state when to use, not what the skill does. The stated reason is a finding: a description that summarised the workflow ("code review between tasks") made the agent follow the summary and do one review where the skill required two (`skills/writing-skills/references/discovery.md`).
5. Subagents are told to ignore the bootstrap through a `<SUBAGENT-STOP>` block (`skills/using-superpowers/SKILL.md`).

The project's acceptance test for any harness: in a clean session, "Let's make a react todo list" must trigger brainstorming before any code (`AGENTS.md`). The porting guide calls session-start injection "the one non-negotiable capability" (`docs/porting-to-a-new-harness.md`), yet Codex no longer uses it because "Codex reliably triggers skills on its own" (`RELEASE-NOTES.md` v6.1.0) and Antigravity relies on the description alone (`RELEASE-NOTES.md` v7.0.0). So the bootstrap's necessity depends on the harness and model.

### How process is enforced

Enforcement is mostly persuasion in prompts, plus a few scripts that check facts. There is no PreToolUse hook that blocks anything.

| Stage | Rule | Mechanism |
| --- | --- | --- |
| Brainstorm | Nothing is built until the design doc is approved. Small, fully specified requests skip straight to doing. One question at a time, only if the answer changes what is built; lay out two or three approaches; size the work; write a short or full doc; a fresh "builder" subagent lists what it would still have to ask. | `<HARD-GATE>` text (`skills/brainstorming/SKILL.md`, `builder-check-prompt.md`) |
| Plan | Records decisions, not code: files, signatures, test assertions, exact spec values, `Expected:` output per command, Global Constraints, Review Focus (five untested failure modes), per-task Interfaces. Self-review includes a proportion check. User reviews the plan, then picks an executor. | `skills/writing-plans/SKILL.md` |
| Isolate | Detect existing worktree, ask consent, prefer native tool, then git; baseline tests must pass. | `skills/using-git-worktrees/SKILL.md` |
| Execute A: subagent-driven | Fresh implementer per task, then one task reviewer giving two verdicts (spec compliance, quality). Fix loop capped at 5 rounds: rounds 1 to 3 resume the implementer, 4 to 5 a fresh stronger model, then the controller rules. Whole-branch review once on the strongest model, one fix wave. Never parallel implementers. | `skills/subagent-driven-development/SKILL.md`, `references/fix-loop.md`, `references/final-review.md` |
| Execute B: native (inline) | The session does every task itself with the same ledger; one fresh reviewer at the end. Cheapest. | `skills/executing-plans/SKILL.md` |
| TDD | "NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST"; code written first is deleted. The project's whole suite defines green. | `skills/test-driven-development/SKILL.md`, `writing-good-tests.md` |
| Debug | "NO FIXES WITHOUT ROOT CAUSE INVESTIGATION FIRST", four phases; after three failed fixes, question the architecture with the user. | `skills/systematic-debugging/SKILL.md` |
| Verify | Identify the command, run it fresh, read it, then claim. | `skills/verification-before-completion/SKILL.md` |
| Finish | Full suite, then a fixed 3-option menu. Deletion needs the typed word `discard`. | `skills/finishing-a-development-branch/SKILL.md` |

Hard checks in scripts: `task-done` runs the test command itself and writes the ledger line only on exit 0 (`skills/executing-plans/scripts/task-done`). `review-package` refuses an empty or non-descendant commit range with exit 3 (`skills/subagent-driven-development/scripts/review-package`). `sdd-workspace` stops two plans sharing a directory.

"Rulings, not stalls": once running, the agent decides ambiguities itself, logs each as `Ruling: what, why, cost if wrong`, and reports the full list at the end. Only four things stop it: destructive operations, security-sensitive actions, side effects outside the worktree, or a plan too broken to guess (`skills/subagent-driven-development/SKILL.md`).

### How skills, subagents and state relate

Skills call skills by name (`superpowers:writing-plans` and so on), with "REQUIRED SUB-SKILL" marks. Subagents get a self-contained prompt template and file paths, never session history, and must not spawn their own reviewers (`implementer-prompt.md`, `task-reviewer-prompt.md`). The reviewer is told not to trust the implementer's report, and the controller is told not to pre-judge findings. State that must survive compaction lives on disk: the plan's checkboxes, the ledger, git commits. "After compaction, trust the ledger and `git log` over your own recollection." There is no long-term memory or learning system.

### How skills are tested

- Method: RED, run a pressure scenario on a subagent without the skill and record its excuses word for word; GREEN, write the smallest skill that answers them; REFACTOR, add counters for new excuses. Good scenarios combine three or more pressures (time, sunk cost, authority, exhaustion) and force an A/B/C choice (`skills/writing-skills/SKILL.md`, `references/testing-skills-with-subagents.md`; example `tests/systematic-debugging/pressure-scenarios/test-pressure-1.md`).
- Wording micro-tests: one fresh sample per call, always a no-guidance control, five or more reps, read every match by hand, treat variance as a metric (`skills/writing-skills/SKILL.md`).
- A guide matching guidance form to failure type: prohibitions plus a rationalization table for skipped rules, a positive recipe for wrong-shaped output, a required slot for omissions, an observable condition for conditional behaviour. It reports that prohibitions made shaping failures worse than no guidance (`skills/writing-skills/SKILL.md`).
- In-repo tests: mostly plugin plumbing (hook output, manifests, server, SDD scripts). A few drive real `claude -p` sessions with `--dangerously-skip-permissions` and grep stream-json for a Skill call and for tools used before it (`tests/explicit-skill-requests/run-test.sh`). Some are description-recall only, by their own note (`tests/claude-code/test-subagent-driven-development.sh`).
- Static guards: every SKILL.md must stay under 20,000 bytes because Claude Code truncates re-attached skills at 20,000 characters after compaction (`tests/skill-size/test-skill-size.sh`); no pressure prompts may ship inside a skill folder (`tests/skill-layout/test-no-dev-files-in-skills.sh`).
- Behaviour evals: "Quorum" scenarios drive real CLIs and grade transcripts; 3 to 30+ minutes each, in a separate repo, not safe for public CI (`docs/testing.md`).

## What makes it unique

- Triggering is designed and tested as its own problem: bootstrap, description rules, acceptance test.
- Rationalization tables built from observed agent excuses, with a cited persuasion study as rationale (`skills/writing-skills/references/persuasion-principles.md`).
- Skills under TDD, and release notes that publish counts, including its own regressions: 7.0.1 asked a bare question in 8 of 8 runs; filler questions fell from 41 to 23; the old `executing-plans` "measured the same as running with no plugin at all" (`RELEASE-NOTES.md` v7.0.2, v6.4.1).
- Negative results kept in the repo: cheap reviewers caught 0 of 10 planted defects cleanly and argued for them; a Sonnet controller shipped the defect in 4 of 5 runs (`docs/superpowers/specs/2026-06-10-strict-cost-sdd-design.md`).
- Context economy as process: hand artifacts over as files, cap reports, choose a model per role, ledger for compaction (`skills/subagent-driven-development/SKILL.md`).
- A skill that diagnoses the framework's own failures from transcripts, with `path:line` evidence and scrubbing (`skills/diagnosing-superpowers/SKILL.md`).

## Strengths

- Small always-loaded cost: bootstrap 3,417 bytes plus 15 skill listing entries 2,891 bytes, total 6,308 bytes, about 1,577 tokens (listing format approximated as `- name: description`). It was deliberately compressed in v6.1.0 (`RELEASE-NOTES.md`).
- No dependencies, services, API keys or MCP servers.
- The two executors share one plan format and ledger, so a plan can switch executor mid-run (`skills/executing-plans/SKILL.md`).
- Review design is strong: scoped task review, scoped re-review, round cap, recorded adjudication, "Declined to judge" list, severity graded by effect on a user rather than by the spec's silence (`skills/requesting-code-review/code-reviewer.md`).
- `writing-good-tests.md` is directly useful to a QA engineer: name the break each test catches, no mirror assertions, no change detectors.
- Destructive actions are guarded in text: typed `discard`, no `--force`, provenance-based worktree cleanup (`skills/finishing-a-development-branch/SKILL.md`).
- User instructions explicitly outrank skills (`skills/using-superpowers/SKILL.md`).

## Weaknesses and costs

- **Ceremony.** The 1% rule, "BEFORE any response", and a design-doc gate apply to everyday requests. The maintainers acknowledge it: "the new default questions got annoying fast" (`RELEASE-NOTES.md` v7.0.1), and brainstorming was rebuilt or retuned in three consecutive releases (v7.0.0, v7.0.1, v7.0.2). It is the least settled skill.
- **Loaded cost per feature.** SKILL.md bodies for brainstorm, plan, worktree, SDD, finish: 59,859 bytes, about 15,000 tokens. With pre-flight and final-review references and the implementer, task-reviewer and code-review files: 88,721 bytes, about 22,200 tokens. The native path (brainstorm, plan, worktree, executing-plans, TDD, verification, code-reviewer, finish) is 78,156 bytes, about 19,500 tokens. Some of that lands in subagents, not the main session. Subagent-driven runs were measured at about $13 on one reference project in June 2026, with the controller half of it (`docs/superpowers/specs/2026-06-10-strict-cost-sdd-design.md`); later releases claim reductions (`RELEASE-NOTES.md` v6.0.0, v6.4.1).
- **Two skills sit at the truncation limit.** subagent-driven-development is 19,739 bytes and executing-plans 18,363 against the 20,000 cut. Losing the tail once cost a user 18 fix rounds (`RELEASE-NOTES.md` v7.0.1).
- **Enforcement is prompt-only.** Nothing stops an agent editing code before a test exists or before approval; the project's own measurement showed doc-skipping in 3 of 24 runs after a fix (24 of 24 before), and 4 builds before approval in an earlier version (`RELEASE-NOTES.md` v7.0.1, v7.0.2).
- **Autonomy trade-off.** "Do not pause" and rulings-not-stalls mean the agent decides ambiguities alone for long stretches. The ruling list is the only control.
- **Evidence mostly outside the repo.** The evals, scenario definitions and raw runs live elsewhere or with the maintainer (`docs/testing.md`, `AGENTS.md`). In-repo numbers are reports. No CI config is visible, and `run-skill-tests.sh` runs 4 scripts by default plus 1 integration test, leaving `test-worktree-native-preference.sh` to be run by hand (`tests/claude-code/run-skill-tests.sh`).
- **Stale README text.** `README.md` still says plans have "complete code" and 2 to 5 minute tasks (changed in v6.4.2) and that SDD does "two-stage review" (one reviewer since v6.0.0). It also refers to the "drill" harness, since renamed Quorum (`docs/testing.md`).
- **Breaks its own description rules.** brainstorming's description does not start with "Use when"; verification-before-completion's summarises its workflow (compare `skills/writing-skills/references/discovery.md`).
- **Multi-harness weight.** 8 hidden plugin folders, 7 tool-reference files and a 52,649-byte porting guide serve harnesses a Claude-Code-only user does not need. `skills/writing-skills/references/anthropic-best-practices.md` is a 46,196-byte copy of vendor guidance.
- **Hardcoded assumptions.** Project setup detection runs `npm install`, `poetry install` and similar unprompted (`skills/using-git-worktrees/SKILL.md`). Plans assume commits per step.
- **Telemetry, opt-out.** The optional visual companion loads a logo from the vendor's site that carries the version number; three environment variables disable it (`README.md`, `skills/brainstorming/scripts/server.cjs`).
- **Scope gaps.** No security review, performance, docs, research, release, memory or language-specific content. Domain skills are refused by policy (`AGENTS.md`).
- **Contribution is closed to agents.** A stated 94% PR rejection rate and human-written summaries (`AGENTS.md`). Forking is the realistic way to change it.

## Parts worth taking

| Part | Evidence | Note |
| --- | --- | --- |
| Session-start bootstrap with a fork-free hook | `hooks/session-start`, `hooks/hooks.json` | Small, robust, includes compact |
| "When to use" descriptions, no workflow summary | `skills/writing-skills/references/discovery.md` | Testable rule for every skill |
| verification-before-completion | `skills/verification-before-completion/SKILL.md` | 3.6 KB, self-contained |
| `task-done` style scripts: a script runs the test and writes the record | `skills/executing-plans/scripts/task-done` | The strongest enforcement in the repo |
| Plan format: Interfaces, Global Constraints, Review Focus, Expected lines | `skills/writing-plans/SKILL.md` | Review Focus suits QA work |
| Plan-scoped ledger, trusted over memory after compaction | `skills/subagent-driven-development/scripts/sdd-workspace`, `SKILL.md` |  |
| Fix loop with cap, escalation, recorded rulings | `skills/subagent-driven-development/references/fix-loop.md` |  |
| Reviewer prompts (distrust the report, read-only, declined-to-judge) | `skills/subagent-driven-development/task-reviewer-prompt.md`, `skills/requesting-code-review/code-reviewer.md` |  |
| Good-test rules | `skills/test-driven-development/writing-good-tests.md` |  |
| Four-phase debugging with the three-fix stop, plus condition-based waiting and test-polluter finder | `skills/systematic-debugging/` | Flaky-test tools included |
| Skill testing: pressure scenarios, control arm, 5+ reps, form-to-failure table | `skills/writing-skills/` | Applies to anything the owner writes |
| SKILL.md size guard | `tests/skill-size/test-skill-size.sh` | One small script |
| Trigger test via `claude -p` and stream-json | `tests/explicit-skill-requests/run-test.sh` | Cheap regression check |
| Explicit model per dispatch | `skills/subagent-driven-development/SKILL.md` (Model Selection) |  |

## Parts worth leaving

| Part | Evidence | Why |
| --- | --- | --- |
| 1% rule wording at full strength | `skills/using-superpowers/SKILL.md` | Conflicts with quick tasks; would compete with other frameworks' skills for priority |
| Design doc for every non-trivial change | `skills/brainstorming/SKILL.md` | Heavy for a solo developer; needs a size threshold the owner picks |
| Per-task subagent reviews as default | `skills/subagent-driven-development/` | The native executor is far cheaper; keep SDD for risky plans |
| Non-Claude harness adapters and references | `.codex-plugin/`, `.opencode/`, `.pi/`, `.hermes-plugin/`, `skills/using-superpowers/references/` (keep `claude-code-tools.md`) | Single-harness user |
| Visual companion server | `skills/brainstorming/scripts/`, `visual-companion.md` | 50 KB of code plus telemetry; optional |
| Vendored Anthropic guidance | `skills/writing-skills/references/anthropic-best-practices.md` | 46 KB, goes stale; link instead |
| "Your human partner" voice, performative-language bans | `skills/receiving-code-review/SKILL.md` and others | Style choice; keep the verify-before-implementing rule |
| Code-first means delete it, with no exception but asking | `skills/test-driven-development/SKILL.md` | Poor fit for test automation, where the test is the product |
| Upstream contributor rules | `AGENTS.md`, `.github/PULL_REQUEST_TEMPLATE.md` | Not relevant to a private framework |

## Overlaps with SuperClaude

SuperClaude paths refer to `SuperClaude_Framework-repomix.xml`.

| Concern | superpowers | SuperClaude | Difference |
| --- | --- | --- | --- |
| Discovery | `skills/brainstorming/` | `src/superclaude/commands/brainstorm.md` | Auto-triggered with approval gate vs user-invoked prompt |
| Planning | `skills/writing-plans/` | `src/superclaude/commands/workflow.md` | Machine-read plan vs free-form |
| Debugging | `skills/systematic-debugging/` | `src/superclaude/commands/troubleshoot.md`, plugin skill `troubleshoot` | Same root-cause rule |
| Evidence before claims | `skills/verification-before-completion/`, `task-done` | `src/superclaude/pm_agent/self_check.py`, `agents/self-review.md` | Runs the command vs scores a dict |
| Pre-work gate | Approved design doc | Confidence check score | Human approval vs self-score |
| Subagents | General-purpose plus templates | 20 named personas |  |
| Session start | Skill bootstrap | Status lines in the plugin |  |
| State | Ledger, plan, git | Serena memories, `docs/memory` |  |
| Only here | TDD, review loops, worktrees, finishing, skill testing, transcript diagnosis |  |  |

## License

MIT, "Copyright (c) 2025 Jesse Vincent" (`LICENSE`). Reuse needs the notice kept. `anthropic-best-practices.md` is vendor text with no separate license in the repo; check before copying it.

## Open questions

1. How much of the effect comes from the bootstrap versus skill descriptions on current Claude models? The repo has evidence that Codex and Antigravity do without it, none shown for Claude Code 2026 models.
2. What do a brainstorm-to-merge run and a native run cost today? The only itemised dollar figures are from June 2026.
3. Can the published eval numbers be reproduced from `superpowers-evals`? Not in this repomix.
4. Why is `resume` absent from the hook matcher? Probably because context is already present; not stated.
5. How does the 1% rule behave when hundreds of other skills are installed (for example ecc's)? Not tested here.
6. Is the plugin already installed on the owner's machine, and at which version? Not checked.
