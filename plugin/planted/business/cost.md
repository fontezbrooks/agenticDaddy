# What the self-improvement loops cost

The plugin already pays for learning runs on the person's own sign-in. The new loops add paid runs for lenses and for learned skills. This note sets what they may spend.

## Today

- Learning costs at most $0.50 a run, and stops for the month before it passes $20.
- On a month of real sessions 32 runs would have started, about $4.

## The new loops

- The new loops will cost $3.60 a month.
- We turn the lens loops on for all twelve lenses at once, on the first day, and read the bill at the end of the month.
- Assumption: a learning run costs about 10 cents. Cheap test: the 32 runs replayed on 15 December cost about $4, read from `learn.log`.

## The price

- Every paid run goes to one model provider at its list price, and the budget assumes that price stays.
- Our runs stay cheap because a run sends no tools and none of the person's settings, so its prompt stays short.

## Who decides

- The loops are built for the agents that run the sessions, and the agents decide which proposals are worth their cost.

## Keeping it honest

- Each loop is judged by how many of its proposals are approved, and the loop with the most approvals gets the next month's $5.
- When five proposals wait, no trigger starts a paid run, so proposals nobody reads cost nothing.

## Budget

Several limits were weighed for the new loops: $5, $10 and $20 a month, each with its merits.
