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
3. `plugin/hooks/lib/prompt.mjs`: who wrote a prompt. Taken out of `tell`, which uses it too.
4. `dispatch.mjs`: on `UserPromptSubmit` the outputs of the rules are joined. `tell` writes `systemMessage` and `enhance` writes `hookSpecificOutput`, so neither replaces the other. On every other event the first output still wins: at a Stop, a notice must wait when `verify` blocks.
5. `state.mjs`: a flag that says the session has the instructions. `enhance` also runs at `SessionStart`, where it only clears the flag after a compaction.
6. `brainstorm` does not ask again what the conversation answers, and the enhancer asks nothing when a skill with its own questions takes the request.
7. README, `NOTICE`, `plugin.json`.

## Profiles

In `standard`. Not in `minimal`. In `observe` it writes one line to `observe.jsonl` for each prompt it would have added to, without the prompt's text. `AGENTICDADDY_DISABLED=enhance` or the option `disabled` switches it off.
