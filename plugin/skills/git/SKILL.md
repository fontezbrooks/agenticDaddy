---
name: git
description: Use when a person types it to commit the work of this session. Only a person starts it. It pushes or opens a PR only when the request says so.
disable-model-invocation: true
allowed-tools: Bash(ad.mjs:*), Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git commit:*)
---

# /ad:git

Commit what this session changed, and nothing else. One commit, no push and no PR unless the request says so.

Request: $ARGUMENTS

What this session changed, read from its state and from git just now:

!`ad.mjs changed`

## Rules

1. **The default is one commit.** The words `commit` and `--smart-commit` after the command are habits: ignore them. Do not push and do not open a PR unless the request says so. A path in the request names a file to commit.

2. **Stage only with `ad.mjs changed --stage`,** plus the paths that belong in the commit by rules 3 and 4: `ad.mjs changed --stage <path> <path>`. It stages "Changed this session" and the named paths, and prints what it staged and what it left out. Never `git add -A`, `git add .`, `git add -u` or `git commit -a`. If it exits 1, nothing was staged: read why.

3. **"Also changed in this worktree".** Stage one of these by name only when a command this session ran made or changed it: a lockfile after an install, a generated file, a file moved with `git mv`. Name each one in the reply, with the command that made it. Leave every other file out, and list it.

4. **"Design docs written this session"** are left out, unless the person named the doc in the request.

5. **"Already staged before this command" is printed:** a commit would take what is staged there too, also in a file marked "also changed this session". An entry that a command of this session staged, such as a `git mv`, or that you staged in this turn, is no reason to stop: say so and go on. For any other entry:
   - A person is here: show them, and ask whether they belong in this commit. Wait.
   - Nobody is here: run `ad.mjs note "stopped: files were already staged"` and end.

6. **"Unverified" is printed:** say so first.
   - A person is here: ask whether to run `/ad:verify` first. Wait.
   - Nobody is here: run the verify skill, and go on only if it passes.

7. **"Changed: none" is printed, and nothing is left to stage by rules 3 and 4:** this session's edit tools changed nothing that git still reports. Say so, show what `git status` reports, and ask which files to commit. Nobody here: run `ad.mjs note "stopped: nothing from this session to commit"` and end. A session that began after a `/clear` does not know what was edited before it. When the request names a path, or rule 3 names a file, this rule does not stop the commit: stage those with `ad.mjs changed --stage <path>` and go on.

8. **The message.** Read `git diff --cached`, and write a conventional message from it: `<type>: <description>`, with a body only when the why is not obvious from the diff. Types: feat, fix, refactor, docs, test, chore, perf, ci. No attribution of any kind: no `Co-Authored-By`, no "Generated with" line. Run `git commit -m` with the message, and nothing else on the command line.

9. **Never `--no-verify`.** If a commit hook fails, fix the cause or report it. Never `--amend`, and never a force push, unless the request says so in those words.

10. **A push or a PR, when the request asks for one.** The PR body has a summary and the check evidence: the "Checks this session" lines above, each command with its exit code. No attribution.

## Stop

The commit's short hash, its subject and its files. Then every file left out, with why. Last line: "Next: /ad:save." That command arrives in a later version of this plugin. Until then the line is: "Committed."

If nothing was committed, the last line says why.
