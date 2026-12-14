---
paths:
  - "**/*.{sh,bash,zsh}"
---
# Shell scripts

> Extends [common/coding-style.md](../common/coding-style.md). Mutation of local variables is the idiom here.

- The first line names the shell the script is written for (`#!/usr/bin/env bash`). No bash feature under `#!/bin/sh`.
- A bash script starts with `set -euo pipefail`. Where a command may fail on purpose, say so: test it in an `if`, or end it with `|| true`.
- Quote every expansion: `"$name"`, `"$@"`, `"$(command)"`. A list of arguments is an array, never one string split on spaces.
- `[[ ]]` for tests in bash, `$( )` not backticks, `printf` not `echo` for data.
- Never `eval` text from outside, and never build a command by joining strings.
- Before a destructive command on a variable path, prove the variable is set and is the folder meant: `rm -rf -- "${dir:?}"`.
- Temporary files come from `mktemp`, and a `trap ... EXIT` removes them.
- `cd` can fail: `cd "$dir" || exit 1`, or run that part in a subshell.
- Loop over files with a glob, or with `while IFS= read -r line`. Never over the output of `ls`.
- Variables inside a function are `local`. Constants are `readonly` and upper case; other names are lower case.
- An error goes to standard error and ends with a non-zero exit: `printf 'error: %s\n' "$reason" >&2; exit 1`.
- Check for a tool the script needs before using it (`command -v jq >/dev/null`), and name the missing one.
- A secret comes from the environment or a file, never from an argument (arguments show in `ps`), and is never printed. No `set -x` around it.
- A script that changes or deletes things prints what it will do, and has a dry run.
- macOS ships bash 3.2 and BSD tools: no associative arrays, no `readarray`, and `sed -i` needs `''`. A script that needs more checks the version at the top and says so.
- Check the syntax with `bash -n`, and run `shellcheck` on the file when it is installed. Fix what it reports.
