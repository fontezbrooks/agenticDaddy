# The expert panel

`/ad:panel` reviews one document before anyone builds on it: a spec, a design doc, a plan or a product note.

## What it is

- It has three modes, two rosters, twelve lenses and a change list.
- The buyer is the person who reviews a design before building it, and they pay for each run with their plan: 9 cents to 70 cents.
- The panel's user is the agent that writes the design doc, so the panel is tuned to what that agent finds useful.

## What it keeps

Before it prints, the panel hands its table and its change list to `ad.ts panel record`.
That command refuses a quote that is not on one line of the document, word for word.
Then it writes the run to one file, and each finding to the findings file of its own lens.
Later lines say what became of each finding: picked, passed on, applied, left or open.
When the same document is reviewed again, the panel is shown what each lens found before, as data.
Nothing here calls a model or costs anything.

## How the lenses are judged

- Picks feed the record, and the record feeds what the panel shows the next time it reviews that document.
- A finding whose change is not applied within a week counts as a wrong finding.
- Each lens is ranked by its pick rate, and the lens with the lowest rate is dropped.

## Against rivals

- A rival can copy the lenses, which are text, but not a year of this person's picks, which stay on their machine.
- The panel reaches people only through one plugin marketplace, which sets what may be charged.

## Cost

A run costs between 9 cents and 70 cents depending on the model, the size of the document and how many lenses fit it, the person can type a path or let it pick the newest design doc, and from now on the panel runs by itself after every design doc.
