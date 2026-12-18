# Memory files in a repo

`/ad:save` writes a handoff, and `ad.mjs remember` keeps a note. Both are Markdown files in Serena's memory folders, so Serena's own tools read them too.

In a repo that has a `.serena/` folder they are files inside the repo: `.serena/memories/ad/handoff/<branch>.md` and `.serena/memories/ad/notes/<name>.md`. They show in `git status` as untracked files. The plugin adds no ignore line for them: saving a memory writes nothing inside the `.git` folder. `/ad:git` never stages a memory file.

To hide them, add this line to the repo's `.gitignore`, or to `.git/info/exclude` to keep the line out of the repo:

```
.serena/memories/ad/
```

A repo with no `.serena/` folder gets none. Its memories go to `~/.serena/memories/global/ad/projects/<project>/`.

**One handoff for each branch.** Worktrees of one repo share their memories, so each branch has a handoff of its own. A session start prints the one for the branch you are on, and names the newest five of the others. `ad.mjs memory load ad/handoff/<branch>` prints one of those. On a detached HEAD the handoff belongs to the worktree. Handoffs of merged branches stay until you delete the file.
