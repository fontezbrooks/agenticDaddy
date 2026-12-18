---
name: index
description: Use when a git repo is new to you and the work needs its layout or commands. Reads a short map of it, or makes one when there is none or it is stale.
allowed-tools: Read, Grep, Glob
---

# /ad:index

A short map of this repository: what it is, where things are, its commands, and what to leave alone. It tells you which files to open. It does not replace opening them.

Request: $ARGUMENTS

## Rules

1. **Look first.** Run this as it stands. It changes nothing. It prints where the index is and its state.

```sh
(
  say() { echo "State: $*"; exit; }
  top=$(git rev-parse --show-toplevel 2>/dev/null) && cd "$top" && git rev-parse -q --verify HEAD >/dev/null || say "no index here: this is no git repository, or it has no commit yet"
  common=$(cd "$(git rev-parse --git-common-dir)" && pwd -P)
  index=~/.claude/agenticdaddy/index/$(basename "$(dirname "$common")")-$(printf %s "$common" | git hash-object --stdin | cut -c1-8).md
  echo "Index: $index"
  [ -f "$index" ] || say none
  bytes=$(($(wc -c < "$index")))
  [ "$bytes" -le 6144 ] || say "not usable: $bytes bytes, and the limit is 6144"
  command grep -qE '(^|[^A-Za-z0-9])((sk-|glpat-|github_pat_)[A-Za-z0-9_-]{16}|xox[abprs]-[A-Za-z0-9-]{10}|(gh[pousr]_|npm_)[A-Za-z0-9]{20}|A[KS]IA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]{8,}[.])|PRIVATE KEY-----|://[^/ :@]+:[^/ @]+@' "$index" && say "not usable: it holds something with the shape of a key or a password"
  made=$(sed -n 's/^Commit: //p' "$index")
  [ "$(git rev-parse -q --verify "$made^{commit}" 2>/dev/null || echo none)" = "$made" ] || say "stale: it names no commit of this repository in full"
  sources=$(sed -n '/^## Read from/,$s/^- //p' "$index")
  [ -n "$sources" ] || say "not usable: it does not say which files it was read from"
  known=$(git -c core.quotePath=false ls-tree -r --name-only "$made" | command grep -Fx -e "$sources")
  unknown=$(printf '%s\n' "$sources" | command grep -Fxv -e "$known")
  [ -z "$unknown" ] || say "not usable: read from files that are not in its commit:
$unknown"
  changed=$(git -c core.quotePath=false diff --name-only --no-renames "$made" | command grep -Fx -e "$sources")
  [ -z "$changed" ] || say "stale: it was read from files that changed since:
$changed"
  moved=$(git -c core.quotePath=false diff --name-status --no-renames --diff-filter=AD "$made")
  count=$(printf %s "$moved" | command grep -c '')
  [ "$count" -le 30 ] || say "stale: $count files were added or removed since"
  echo "State: fresh"
  [ -z "$moved" ] || printf 'Added (A) or removed (D) since:\n%s\n' "$moved"
)
```

2. **Do what the state says.** Ask nobody.

   | State | Do this |
   |---|---|
   | fresh | Read the file at the path after `Index:`. The lines under the state are newer than the file: they count |
   | none, or stale | The work is in a file or two you can already name: read those files and leave the index. The work goes over several parts of the repo: make the index (rule 4), or mend it when the state names the files that changed (rule 6) |
   | not usable | Do not go by it. Make it again, without what the state names |
   | no index here | Read the files |

3. **The file wins.** The index says where to look, never what is true. Open a file before you change it, quote it or build on it, and look a command up in the file it came from before you run it. Where the index and a file differ, go by the file, and make the index again if the work goes on. The index is never evidence for a claim.

4. **Make it from what git tracks in the last commit, and nothing else.** `git ls-files` is the list. Read the README, the manifests, the build and CI files, the repo's own notes for agents, and one file of each kind that you can't place by its name.
   - Open no ignored file and no untracked one, also not to see what it is.
   - Write the name of a setting, never its value. Leave out every key, token, password, and address with a login in it.
   - Make it at the start of a job. Once this job changed or committed a file you would read from, leave the index and read the files: other worktrees share it, and your change is not theirs yet.

5. **Write it in this form,** at the path after `Index:`, and nowhere in the repo. At most 6,144 bytes: name folders and not every file in them. Write only what you read. A command you did not find is "none found", not a guess.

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

6. **Mend one that is stale because files changed.** Open each file the state names and correct the lines that repeat its words. `git diff --name-status --diff-filter=AD <its commit>` shows what was added or removed: correct the layout too. Then put the new commit in. For any other reason, make it again from nothing.

7. **Look again after writing.** It must say `fresh`. Anything else: correct what it names, once. Still not fresh: go on with the files.

8. **The write is refused, or the look can't run:** say so in one line and go on with the files. Try no other place for it.

## Stop

This skill ends no job. In the middle of one, go on with it. Otherwise print the path, the state and what the project is in one line.
