---
name: index
description: Use when a git repo is new to you and the work needs its layout or commands. Reads a short map of it, or makes one when there is none or it is stale.
allowed-tools: Read, Grep, Glob, Bash(ad.ts index:*), Bash(git ls-files:*), Bash(git rev-parse:*), Bash(git diff:*)
---

# /ad:index

A short map of this repository: what it is, where things are, its commands, and what to leave alone. It tells you which files to open. It does not replace opening them.

Request: $ARGUMENTS

## Rules

1. **Look first.** Run this line as it stands. It changes nothing. It prints where the index is and its state.

```sh
ad.ts index
```

2. **Do what the state says.** Ask nobody.

   | State | Do this |
   |---|---|
   | fresh | Read the file at the path after `Index:`. The lines under the state are newer than the file: they count |
   | none, or stale | The work is in a file or two you can already name: read those files and leave the index. The work goes over several parts of the repo: make the index (rule 4), or mend it when the state names the files that changed (rule 6) |
   | not usable | Do not go by it. Make it again, without what the state names |
   | due, not on this branch | A merge this branch does not hold yet marked the index due. Read the files, and leave the index and its mark: a session on a branch with the merge makes it |
   | no index here | Read the files |

   With `first-run` in the request (agenticDaddy's first prompt in this repository asks for it), none means make the index (rule 4) and stale means mend it (rule 6) or make it, whatever the size of the work: the "a file or two" case does not apply.

3. **The file wins.** The index says where to look, never what is true. Open a file before you change it, quote it or build on it, and look a command up in the file it came from before you run it. Where the index and a file differ, go by the file, and make the index again if the work goes on. The index is never evidence for a claim.

4. **Make it from what git tracks in the last commit, and nothing else.** `git ls-files` is the list. Read the README, the manifests, the build and CI files, the repo's own notes for agents, and one file of each kind that you can't place by its name.
   - Open no ignored file and no untracked one, also not to see what it is.
   - Write the name of a setting, never its value. Leave out every key, token, password, and address with a login in it.
   - Make it at the start of a job. Once this job changed or committed a file you would read from, leave the index and read the files: other worktrees share it, and your change is not theirs yet.

5. **Save it with `ad.ts index save`, in this form.** Send the whole map on standard input, between `ad.ts index save <<'MAP'` and a last line `MAP`. It writes the file at the path after `Index:`, outside the repo, masks what has the shape of a key, and looks again. Write the file no other way. At most 6,144 bytes: name folders and not every file in them. Write only what you read. A command you did not find is "none found", not a guess.

```markdown
# <name of the project>: index
Commit: <the whole output of git rev-parse HEAD>

<One to three sentences: what it is, for whom, in which language.>

## Layout
- `<folder>/`: <what is in it>

## Where things are
- <entry points, routes, settings, tests, docs, and what else there is>: `<path>`

## Commands
- <install, test, run, build, lint>: `<command>` (<folder it runs in, if not the root>; from `<file>`)

## Leave alone
- `<path>`: <generated, vendored, a lockfile, or a rule of the repo, and how it is made>

## Read from
- <path of one file, from the root, with no quotes and nothing after it>
```

   Under "Read from" goes every file whose words a line above repeats: a command, a version, a rule of the repo. A file a line only points to does not go there. When a file under "Read from" changes, the index is stale, so a long list with busy files in it is stale every day.

6. **Mend one that is stale because files changed.** Open each file the state names and correct the lines that repeat its words. `git diff --name-status --diff-filter=AD <its commit>` shows what was added or removed: correct the layout too. Then put the new commit in and save the whole map again. For any other reason, make it again from nothing.

7. **Read the look that the save prints.** It must say `fresh`. Anything else: correct what it names and save once more. Still not fresh: go on with the files.

8. **The save refuses:** it says why and writes nothing. Correct that, once. Refused again, or the look can't run: say so in one line and go on with the files. Try no other place for it.

## Stop

This skill ends no job. In the middle of one, go on with it. With `first-run`, the job is the request it came with: say in one line that the index was made and where it is, then do that request. Otherwise print the path, the state and what the project is in one line.
