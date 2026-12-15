# Rosters

The lenses `/ad:panel` picks from: four or five of one roster. A name credits the person whose work the question comes from. The wording is ours, and none of them has seen the document.

Adapted from SuperClaude, `commands/spec-panel.md`, `commands/business-panel.md` and `agents/business-panel-experts.md` (MIT, see `NOTICE`).

## spec

| Lens | The question | Look for |
|---|---|---|
| Requirements (Wiegers' question) | Is each requirement one that can be measured? | Words with no number or test behind them ("fast", "gracefully", "small"), two rules that contradict each other, a rule with no owner |
| Examples (Adzic's question) | Is there a Given/When/Then, a real case with its result? | A rule two readers would apply differently, an edge with no worked case |
| Testing (Crispin's question) | How would QA show that this works? | A "done when" nobody can run, a promise with no check, a check that passes when the thing is broken |
| Architecture (Fowler's question) | What does this tie together that will need to change apart? | One fact kept in two places, a part that knows another's insides, a boundary with no contract |
| Failure (Nygard's question) | What happens when this part fails, is slow or runs twice? | A step with no failure path, a failure nobody is told about, no way back |
| Simplicity (Beck's question) | What can be deleted with nothing lost? | A setting for a value that never changes, a part built for later, two ways to do one thing |

## business

| Lens | The question | Look for |
|---|---|---|
| Disruption (Christensen's question) | What job is the customer hiring this for, and what do they use today? | A feature list with no job, a rival left out because it is cheap or is "doing nothing" |
| Competition (Porter's question) | What stops a rival from copying this and taking the margin? | An advantage that is only being first, one supplier or channel that sets the price |
| Customer (Drucker's question) | Who is the customer, and what do they value enough to pay for? | "Everyone", a user who is not the buyer, a claim with no customer behind it |
| Risk (Taleb's question) | What is the loss if the main assumption is wrong? | One bet that can end the whole, a forecast with no range, no cheap test first |
| Systems (Meadows' question) | Which loop does this feed, and what does it push back on? | A target that will be gamed, growth that loads a part that can't grow, a delay read as a failure |
| Plain message (Doumont's question) | What is the one thing the reader must take away? | The decision buried or missing, a number with no meaning given, words only the author knows |
