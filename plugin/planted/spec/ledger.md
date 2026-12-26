# The ledger and the proposal

Signals that already happen say whether an output was good. A script adds one line for each to the ledger, and a proposal describes one change that the ledger supports.

## The ledger

- One line of JSON for each signal, in `outcomes/<year>-<month>.jsonl`: a new file each month, so no file grows without limit.
- A line holds the time, the session, the project, the stage, the kind of event and the exit code. It never holds text a person typed or a model said.
- The writer of every line is `writeSignal`: each place that sees an event calls it, and nothing writes the file another way.
- A line written at midnight on the last day of a month goes into one of the two monthly files.
- The option `ledger_months` sets how many months one file covers. It is 1, and the code reads no other value.
- Ledger files older than a year are removed.
- `ad.ts score` only reads the ledger: it writes nothing and calls no model.

## The proposal

- One command writes it, as one file with front matter: the unit, the one target it would change, the text before and after, and the ledger lines it rests on.
- At most five proposals wait for the person at any time.
- A proposal not approved within 14 days lapses: the test moves the clock 15 days and sees its status `lapsed`.
- A proposal that lapses is removed from the list.
- Given a kept proposal whose after text is still in the target, when `revert` runs, then the target holds the before text, byte for byte.

## The gate

- The gate is tested by running it on one staged proposal and checking that it exits.
- Check: `node --test tests/ledger.test.ts` exits 0.

## Recommendation

We recommend that each proposal also stores the score of its unit, so that a reader never has to count the ledger again.
