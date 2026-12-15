# THE PROMPT ENHANCER

Written 2026-12-15. Branch `fontezbrooks/prompt-enhancer`, one pull request, on top of `feat/learning-review` (PR 13).

## What was asked

Fontez wants the prompt enhancer Lyra in the plugin, with changes: always Detail, Basic removed, one version for Claude and one for ChatGPT with only the Claude one in use, and a hook that sends what he types to it. Questions are still put to him when needed. Once he answers, the prompt is enhanced and Claude goes on normally.

## The mechanism

**The hook adds the enhancer's instructions as context, and the same Claude session does the enhancing.** Claude asks with its question tool when something is missing, writes the enhanced prompt in its reply, and goes on with the work.

Checked against the docs and the types of Claude Code 2.1.347 on 2026-12-15:

| Way | What the source says | Verdict |
|---|---|---|
| `UserPromptSubmit` hook, `additionalContext` | [Hooks reference](https://code.claude.com/docs/en/hooks#userpromptsubmit): the text is added "alongside the submitted prompt". "`UserPromptSubmit`: can't replace the prompt; it only injects `additionalContext` alongside it" | **Used** |
| The same hook, blocking the prompt and calling a second model | The same page: a block throws the prompt away, and the person has to send it again | No. It can't ask, does not know the conversation, costs a paid call and seconds on every prompt |
| A mod with `prompt.submit` | [Mods, events](https://code.claude.com/docs/en/plugins/mods/events#rewrite-or-add-to-a-prompt): `next({ ...e, text })` rewrites a typed prompt | No. Something still has to write the new text before the prompt enters the session, so it is the second model again. It can also add context, which the hook already does |

Two things in the docs shaped the text:

- "Write the text as factual statements rather than imperative system instructions." A text that reads like a command from outside can set off Claude's defences against prompt injection. So the file says what the person has turned on and what they want.
- The added text is saved in the transcript and replayed on a resume. So it is sent once a session. A compaction removes it, so it is sent again after one.

## When it runs

Every prompt a person types in a session they are in. Not for:

- a slash command
- a bot or headless session (`kind()`)
- an automation, a message from another agent, or a turn Claude Code started itself
- the plugin's own learning runs (they run with `AGENTICDADDY=off`)
- an answer of a few words that says yes, no, go on, thanks, or picks an option. Node sees those, and adds nothing.

`source` in the hook's input is used only to rule out `system`, `loop_wakeup`, `schedule_wakeup` and `poll_event`. It can't tell a person from a program: a prompt typed in the Orca app arrives as `sdk`, as `claude -p` does.

For everything else Claude decides. A prompt that is already clear, an answer, or a small follow-up gets the normal reply, and nothing about the enhancer is shown.

## What changes

1. `plugin/enhancer/claude.md` and `plugin/enhancer/chatgpt.md`, each complete by itself. A comment at the top holds the credit. The hook leaves it out.
2. `plugin/hooks/rules/enhance.mjs`, the rule.
   It also runs when a question is answered (`PostToolUse`, matcher `AskUserQuestion`) and at `Stop`. See Rulings.
3. `plugin/hooks/lib/prompt.mjs`: who wrote a prompt. Taken out of `tell`, which uses it too.
4. `dispatch.mjs`: on `UserPromptSubmit` the outputs of the rules are joined. `tell` writes `systemMessage` and `enhance` writes `hookSpecificOutput`, so neither replaces the other. On every other event the first output still wins: at a Stop, a notice must wait when `verify` blocks.
5. `state.mjs`: a flag that says the session has the instructions. `enhance` also runs at `SessionStart`, where it only clears the flag after a compaction.
6. `brainstorm` does not ask again what the conversation answers, and the enhancer asks nothing when a skill with its own questions takes the request.
7. README, `NOTICE`, `plugin.json`.

## Profiles

In `standard`. Not in `minimal`. In `observe` it writes one line to `observe.jsonl` for each prompt it would have added to, without the prompt's text. `AGENTICDADDY_DISABLED=enhance` or the option `disabled` switches it off.

## Rulings

Recorded on 2026-12-15, on Claude Code 2.1.347 and Node 24.16.

**What changed from the plan while building, and why.**

- **The enhanced prompt ends a message, and a `Stop` hook carries the turn on.** As first built, Claude was to write it and go straight on. Nobody could have read it: on Opus 5.5 and Sonnet 5.5, text of more than a sentence or two in front of a tool call comes back as a hidden thinking block with a one-line summary ([Claude's prompting guide](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-sonnet-5-5), "User-facing progress updates"). The last message of a turn is shown whole. So the enhanced prompt is that message, it ends with "Starting on it now.", and the rule answers the stop with one line. No approval, and no tool.
- **When a question is answered, the rule adds one line.** Without it Claude started on the work without the enhanced prompt, in 7 runs of 7. As `additionalContext` it helped on Opus, and not on Sonnet (0 of 3). As `decision: "block"`, which at `PostToolUse` stops nothing and puts the line beside the answers, it was followed in 12 runs of 13, and in all 11 since the last change to what it says. The terminal prints it under "hook reported a problem". That heading is Claude Code's.
- **`verify` knows when the enhancer carried the turn on.** Claude Code then sets `stop_hook_active`, which `verify` took for its own block, so it would have let every enhanced request end with unchecked edits.
- **`claude -p` in an Orca terminal is headless.** `kind()` took it for a person because the terminal belongs to Orca. This holds for every rule.
- **A message from another agent is known by any line, not the first.** Orca often puts a note in front of it. `tell` missed those and could use up a notice there. Both rules now share `lib/prompt.mjs`. `signals.mjs` has the same gap and is left as it is: it belongs to learning.
- **The notes Orca puts in front of a prompt are read in one pass.** A pattern did it first, and took minutes on a paste with many blocks.

**Who wrote a prompt,** checked on this Mac's Orca transcripts of the last 30 days: of 731 prompts 510 were automations and 164 from agents. Of the 57 left about 6 were written by Orca itself (a first run, the setup of an app).

**Cost.**

| | Tokens |
|---|---|
| The whole text, once a session and after a compaction | about 1,100 (3,500 characters) |
| A later prompt | about 70 |
| A slash command, "yes", "go on", an unattended session | 0 |
| A request that is enhanced | the enhanced prompt (200 to 350 out), one or two lines of about 70, and one more step |

Measured as the difference between the same two questions with the rule on and off, on Sonnet 5.5 (23,178 against 22,076 tokens, then 123 against 54 added).

**The live check.** Scratch repo `tax-service`, a copy of the plugin whose hooks set a temporary `HOME`, `--setting-sources ""`, a cap on every call. About $4.10 in all, most of it on finding the two faults above.

| Prompt | What Claude did |
|---|---|
| "Make the tax thing handle more places.", "we need discounts", "need a way to get the numbers out" | Read the repo, asked one to three questions in one call with a recommended answer, showed the enhanced prompt, did the work. Sonnet 5.5, Opus 5.5 and Haiku 5.5 |
| "make it safer", "the price stuff feels clunky, clean it up" | Mostly no question: the enhanced prompt with an "Assumed" line, then the work |
| A change named with its file, function and message | Normal reply, nothing shown |
| "what does total() do with an unknown region?" | Normal reply |
| "yes", "ok thanks" | The hook added nothing, normal reply |
| "also do the same for an empty string", "shorter" | Normal reply |
| `/ad:brainstorm …` and the answer to it | The hook added nothing to the command. The answer was followed, with no second question |
| `claude -p` with a vague request | The hook added nothing. No question |
| A vague request after `/compact` | The whole text went in again, then as above |
| A real terminal | The question dialog, the enhanced prompt, "Stop hook says: …", the work |

**Known limits.**

- Sonnet still writes "add a test" as a step now and then, though the text says a new test is a step only when it was asked for.
- A `claude -p` that an agent starts inside an Orca chat a person has open carries that chat's environment, and can't be told from it. It has no question tool, so it is not held up.
- Going back in a conversation (`Esc` twice) past the first prompt removes the instructions, and later prompts get one line that points at them. They return after a compaction or in a new session.
- Whether the Orca app draws the enhanced prompt and the two lines as the terminal does was not seen.
