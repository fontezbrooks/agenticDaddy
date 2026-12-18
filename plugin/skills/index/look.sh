#!/bin/sh
# The look of /ad:index. Run from a folder of the repository: it prints where the index is and its state.
# It changes nothing. SKILL.md runs it with sh, so it needs no executable bit.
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
