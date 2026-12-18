# Before you build: five questions

Answer these once per job, from the request and the repository, before the job has a size or a plan. Change nothing yet.

Write one line per question: its number, then "yes", "no" or "not known", then what you read that says so: words of the request, a `file:line`, or a command and what it printed. A "yes" with nothing read behind it is a "not known". Do not add the answers up, and do not put a number on how sure you are.

1. **Is it clear what must be true when the job is done?** From: the words of the request. "No" when two people could read them and build different things.
2. **Is it still missing here?** From: a search for it in the code, the docs and the open branches and pull requests, also under another name.
3. **Do you know where it belongs?** From: the files it goes in, and the nearest thing here that was built the same way, both opened. `/ad:index` helps when the repo is new to you.
4. **Is what the request says about this repo true?** From: each path, name, version and cause it states, looked up. The cause of a fault counts as true only when you saw it happen.
5. **Do you know how each thing from outside behaves?** From: for every library, API or tool the job leans on, the version used here and its own docs or code, and for a login or service, that it is there. "Yes, it needs none" is an answer.

Five times "yes": go on.

## When an answer is "no" or "not known"

Look once more, in the one place most likely to hold the answer. Still open:

- **A person is here:** put all that is open in one question, with the option you recommend for each. Ask only what changes what gets built, and take the safe option for the rest.
- **Nobody is here:** ask nothing. Take the safe option and go on.

   | Question | The safe option |
   |---|---|
   | 1 | Build only what every reading has in common. They have nothing in common: the smallest reading that the words of the request still hold |
   | 2 | Use or extend what is there. All of it is there: change nothing, and say where it is. It is in an open branch or pull request: leave that alone, and do only what it does not do |
   | 3 | Put it beside the nearest thing of its kind, in the same form. Add no new folder, package or pattern |
   | 4 | Go by the files, not by the request. The cause of a fault is open: find it first, the way `/ad:troubleshoot` does, and fix nothing on a guess |
   | 5 | Use only what already works in this repo or what you saw work in a scratch folder. Leave the rest out |

**No safe option is left** when anything you build would be your own invention. Then build nothing. Nobody here: run `ad.mjs note "stopped: <what is not known>"` and end the run.

## In the report

One line for each answer that was not "yes": what was open, what you took, and what is different if that was wrong. Log the same with `ad.mjs note --ruling`, once this job's own plan is written, or right away when it needs no plan. Before that, the ruling would go into an older plan that is still open.
