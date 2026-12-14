---
name: rules
description: Use when a person types it to see, install or remove the coding-rule packs for their languages. Only a person starts it.
disable-model-invocation: true
allowed-tools: Bash(ad.mjs:*)
---

# /ad:rules

Show, install or remove coding-rule packs. Install or remove only what the request names.

Request: $ARGUMENTS

## Rules

1. **No request, or `list`:** run `ad.mjs rules list` and show what it prints. When it prints "This project shows", pass on that line and the command under it, and stop. A suggestion is not a request: install nothing.

2. **`install <pack>...`:** run `ad.mjs rules install <pack>...`. Add `--project` when the request says "here", "this project" or `--project`; otherwise the packs go to the person's user rules. Add `--dry-run` when the person asks to see first. `common` comes along with any pack, and so does a pack the named one extends (`nextjs` brings `react` and `typescript`).

3. **`uninstall <pack>...` or `uninstall --all`:** run it the same way. It removes only files the install wrote that still hold what was installed.

4. **"Kept" in the output:** the person edited that file, or put it there. Name it and leave it. Add `--force` only when the person asks for that, after seeing the name.

5. **Exit 1 is a refusal.** Pass on the line it printed, and stop. Never put it right by copying, moving or deleting files under a `rules/` folder yourself, and never touch `rules/ecc/` or any rule file outside `rules/agenticdaddy/`.

6. **After a change,** say that it takes effect in the next session, or after `/clear`.
