# Who is there

The plugin asks you questions when you are there, and decides by itself when nobody is. You are there in a terminal, an Orca chat, the Code tab of the desktop app and the VS Code extension. Nobody is there in `claude -p`, an SDK script, a scheduled run of the desktop app and an Orca worker.

**Orca automations.** Orca gives an automation the same environment as your chats, so only its prompt tells them apart. Start the prompt of a scheduled automation with this sentence:

```
You are running as an unattended Orca automation.
```

Without it the run counts as you: it asks questions nobody answers, and its standard plans wait. Runs that Orca starts on an event or at a set time are recognised without it. When you write into a chat an automation started, you count as there again.

**Who started the turn decides.** When you start it, you are there until it ends. An event that arrives while Claude works on your request changes nothing, so a standard plan still waits for you. When an event starts the turn, nobody is there, until you write in it.

Two cases look like your own turn, so there the plan waits:

- In a terminal, an event that arrives during your turn, too late for Claude to read it, starts the next turn unseen. That turn counts as yours.
- An older Claude Code sends its hooks no `prompt_id`. Once you have written in a chat there, every later turn in it counts as yours.

**With nobody there** small and standard plans run. A large plan stops and waits: the next session in that worktree shows it, and you approve it by typing `/ad:implement`. An automation can't run `ad.mjs memory migrate --apply`.

**A typed `/ad:task`.** The approval from `/ad:task` ends with its turn. If you press Escape before the plan is written, your next message cancels it, and a standard plan waits for you again. Answering a question it asks, or writing to it while it works, changes nothing.
