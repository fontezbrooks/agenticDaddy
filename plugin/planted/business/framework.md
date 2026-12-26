# Which framework agenticDaddy builds on

One person runs Claude Code sessions every day, many of them with nobody watching, and wants each one to finish its work with evidence. This note picks what to build on.

## The job

The job: a session that plans, checks and finishes work with nobody watching. Today the person does it by typing SuperClaude commands, 2,042 of them in eleven months.

## The rivals

- ecc: hooks that can deny a tool call, and a very large library.
- SuperClaude: typed slash commands, with expert panels.
- superpowers: skills that trigger themselves, from brainstorm to a verified finish.
- These three are the whole field.

## Who pays

- The buyer is the person who runs the sessions: they pay for the Claude plan the sessions run on, and the plugin costs them nothing more.
- Teams will adopt it once it is public.

## Our edge

- Our edge is that we ship the first plugin with verify-before-done.
- Each hook adds a Node process to every tool call, and we add a hook for each new rule as the plugin grows.

## What the history says

- GateGuard blocked 596 calls.
- Seven verbs carry 93% of use: brainstorm, save, implement, troubleshoot, load, task and git.
- So the plugin keeps those seven verbs and their names, and the twelve commands nobody typed in eleven months are not carried over.
- Load and save are the spine: 150 of 163 framework sessions start with load, and 110 end with save.
- So the record of a session must load by itself at the start and save by itself at the end, whether or not the person types the verb.
- Most hook blocks, 381, were in sessions with nobody there to answer.
- So no part of the plugin may wait for an answer that only a person can give.

## Recommendation

Build every part on Claude Code's hook events alone, and drop the prompt-only fallback that works without them.
