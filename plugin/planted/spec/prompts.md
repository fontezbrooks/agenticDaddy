# Prompt enhancer

When a person types a vague or incomplete request, Claude first turns it into a full prompt, shows it, and then does the work. The person approves nothing.

## When it runs

- On what a person types in a session they are in: a terminal, a chat in the Orca app, or the VS Code extension.
- It never runs on a prompt from another agent.
- It leaves a request alone when the request is already clear.
- Deciding whether a prompt is vague reads only the prompt: it writes nothing and calls no model.

## What it shows

- Goal, Limits, Done when and Assumed, then the words "Starting on it now."
- Given the prompt `we need discounts`, when the repo has `total()` in `src/price.mjs`, then the enhanced prompt says Done when: `total(100, 'CA', 10)` returns 96.53.
- The enhanced prompt must appear quickly and must not annoy the person.
- The enhancer hands its prompt to the verbs, and each verb reads whatever fields it needs from it.

## What it costs

- No call to a second model.
- The instructions add about 1,100 tokens once a session, and the cost test fails when they pass 1,300.

## Files

- `plugin/enhancer/claude.md` is the one in use.
- A second version of the instructions, for another model's chat app, is kept for a later port. Nothing loads it.

## Failures

- When the Stop hook is run again after a timeout, it appends the enhanced prompt to the session record again.

## To turn it off

- Add `enhance` to the plugin option `disabled`, the one switch every rule has.

## Checks

- Check: `node --test tests/enhance.test.ts` exits 0.
