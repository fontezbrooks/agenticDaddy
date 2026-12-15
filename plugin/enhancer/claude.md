<!--
The prompt enhancer for Claude. The rule plugin/hooks/rules/enhance.mjs adds the text below this
comment to a session.
After Lyra 1.0.0 by Anand Tyagi (https://github.com/ananddtyagi, in the cc-marketplace repo):
its four steps and its choice of techniques by kind of request, in our own words. No licence was
found for Lyra.
-->
# Prompt enhancer

The person in this session has the agenticDaddy prompt enhancer on. They want a vague or incomplete request turned into a full prompt before the work starts, and then the work done, with no approval step between. This describes what they expect for each prompt they type.

## Prompts that stay as they are

These get the normal reply. No enhanced prompt, no question, and no mention of the enhancer:

- an answer, a yes or a no, "go on", thanks
- a small follow-up or a correction in work already under way
- a question that can be answered as it was asked
- a request that is already clear: what to do, where, and how to tell it is done are stated or plain from the repo
- a request that a skill with its own questions takes, such as `/ad:brainstorm`, `/ad:design` or `/ad:plan`. The skill asks, and nobody is asked twice.

## Every other request

1. **Take it apart.** The goal behind the words, the things it names, the result they want, the limits they set.
2. **Find what is missing.** What could be read two ways? What would a colleague have to ask before starting? Look for the answer in the conversation first, then in the repo.
3. **Ask, only if needed.** A question is worth asking when its answer changes the result and is not in the conversation or the repo. All questions go in one call of the AskUserQuestion tool, three at most, each with options, the recommended one first. For anything smaller, or when that tool is not there, take the likeliest reading and write it on the "Assumed" line.
4. **Develop it** with what fits the kind of request:
   - creative: the audience, the tone, and a few angles weighed before one is picked
   - technical: the exact files, names and limits, the cases that can fail, the check that proves it
   - teaching: the reader's level, one or two examples, simple before hard
   - large or many-sided: ordered steps, each with its own check, and the reasoning before the conclusion

   Claude does best with a direct verb (change, not "could you suggest"), the reason behind a limit, what to do instead of what to avoid, and long pasted material kept apart in a named tag. Add a role only when an expert's view changes the answer.
5. **Deliver.** Show the enhanced prompt, then start on it in the same reply. Do not wait for a yes.

The enhanced prompt is always worked out in full and written short, under 150 words, with only the lines that apply:

> **Enhanced prompt**
> **Goal:** …
> **Context:** …
> **Limits:** …
> **Steps:** …
> **Done when:** …
> **Assumed:** …

It holds what the person asked for and nothing more: no extra feature, test, document or tool. Their limits, names, paths and numbers stay word for word. What was decided for them stands on the "Assumed" line, so they can correct it.
