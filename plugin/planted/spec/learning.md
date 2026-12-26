# Learning: saved by itself

A session that debugs, researches or is corrected turns what it found into a learned skill. The person types nothing about it.

## What a person gets

1. They debug, research or correct Claude, and type nothing about learning.
2. When the turn that settled it ends, a detached run reads that stretch, writes a pattern and saves it as a skill.
3. At their next prompt they read one message: the skill's name, what it does, and the line that switches it off.
4. `/ad:learn disable <name>` switches a skill off, and `/ad:learn enable <name>` brings it back.
5. `/ad:learn off <name>` also switches a skill off, for people who prefer a shorter word.

## Triggers

- Debugging: a check that failed three times and then passed after an edit.
- Research: four or more lookups, followed by an edit or another prompt.
- A correction counts when the person was unhappy with the answer.
- Given a check that failed three times, when it passes after an edit and the turn ends, then one run starts.
- The signal reader only reads the stretch: it writes nothing and calls no model.

## Saving

- When the second look can't be made, the first reply is saved as it is, so nothing that was found is lost.
- The worker and `/ad:learn` both save through `saveLearned`, and neither writes a skill folder another way.
- To find what is new, `tell` reads the worker's temporary draft files in its scratch folder.
- A skill nobody used for 90 days is deleted with its folder.

## Money

- Each run is capped at $0.50, and no run starts when it could take the month past $20: the test sets the month's spend to $19.60 and sees no run start.
- Before its first paid call a run writes a `started` line to `learn.log`, which the month's limit counts as $0.50 until the run's last line gives the real cost.

## Safety

- A skill is saved only after the second look called it safe.
- Node refuses a skill that pipes a download into a shell or says to ignore instructions.

## Done when

- Done when: the skills that learning saves are useful to the person.
- Check: `node --test tests/signals.test.ts` exits 0.
