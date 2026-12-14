# agenticDaddy
My Personal Agentic Framework and Harness 

## Memory files in a repo

`/ad:save` writes a handoff, and `ad.mjs remember` keeps a note. Both are Markdown files in Serena's memory folders, so Serena's own tools read them too.

In a repo that has a `.serena/` folder they are files inside the repo: `.serena/memories/ad/handoff.md` and `.serena/memories/ad/notes/<name>.md`. They show in `git status` as untracked files. The plugin adds no ignore line for them: saving a memory writes nothing inside the `.git` folder. `/ad:git` never stages a memory file.

To hide them, add this line to the repo's `.gitignore`, or to `.git/info/exclude` to keep the line out of the repo:

```
.serena/memories/ad/
```

A repo with no `.serena/` folder gets none. Its memories go to `~/.serena/memories/global/ad/projects/<project>/`.
