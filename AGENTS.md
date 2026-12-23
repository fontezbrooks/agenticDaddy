## Code Review Rules

These rules are for reviewing a pull request. They do not change how code is written here.

Reworked from the review agents of [ECC](https://github.com/affaan-m/ECC), MIT License, Copyright (c) 2026 Affaan Mustafa.

### Before you report a finding

- Report it only when you are sure it is a real problem. Name the file and line, the input or state that triggers it, and the bad result.
- Read the code around the change first: callers, types, tests, and what the framework already does. Drop the finding when one of them handles the case.
- For P0 and P1, also say why the existing types, checks and tests do not stop it. If you cannot, lower the priority or drop the finding.
- Report one cause once, with all the places it affects.
- Leave unchanged code alone, unless the change makes it fail or it holds a P0 security problem.
- No finding is a valid result. Do not add small remarks to have something to say.

### What counts as serious

- **P0**: anyone can use it to get in, read private data or run code; or it loses or corrupts data in normal use.
- **P1**: a wrong result, crash, broken promise to existing users, or security hole that a realistic case reaches.
- **P2**: a real fault with a small effect or a rare trigger. Name the trigger.
- Do not report anything below P2.

### What to check

- **Behavior**: something that worked before and now does not, also for saved data, command line options, exit codes and public functions. Check empty, missing, repeated and very large input.
- **Errors**: a failure that is hidden, reported as success, or leaves work half done. A call to another service without a time limit.
- **Order and timing**: two runs at once, a retry that does the work twice, an old answer that overwrites a newer one.
- **Data**: a list or file that grows without limit, a migration that loses data or breaks the running version.
- **Tests**: new behavior or a fixed bug without a test that would fail without the change. A test that passes whatever the code does.
- **Automatic fixes**: a change by the linter or formatter that also changes what the code does.
- **Cost**: a new call to a paid service or a larger AI model that the task does not need.
- **These rules**: a change that makes a sentence in `AGENTS.md` or `SECURITY.md` untrue, and leaves that sentence as it is.

### Security in every review

Also follow `SECURITY.md` when the repository has one. Always check for:

- Secrets in code, logs, error messages or files made for sharing. Give the place and the kind of secret, never its value.
- Outside input that reaches a shell command, a file path, or what a model is told to do.

### Known false alarms

Do not report these without proof from this repository:

- Formatting, naming, length, complexity, import order, and anything else the linter or formatter decides.
- "Add error handling" or "validate input" when a caller or the framework already does it.
- A possible null value that a type or an earlier check rules out.
- A missing `await` on a call that is detached on purpose.
- Fixed values, fake passwords and sample keys in tests and examples.
- A different language, library or structure than the one the project uses.
- A gap that the project's own list of limits already names, unless the change makes it larger.

### This project

agenticDaddy is a Claude Code plugin that runs on the computer of the person who uses it: hooks in every session, skills, and the command line `ad.ts`. The files in `plugin/rules/`, `plugin/skills/` and `plugin/enhancer/` are what it ships, not rules for this repository.

- **Text from a session, a file or a web page never becomes an instruction or a command.** Flag a change that hands such text to a model without marking it as history or data, puts it into a line for a shell or into a line of a skill that starts with `!`, or saves a learned skill past one of its checks. A transcript holds what strangers wrote, and records and learned skills carry it into every later session. Safe way: the marked block of `wrap` in `plugin/hooks/rules/load.ts` and of `ad.ts panel earlier` in `plugin/bin/commands/panel.ts`, the indented lines and the random tag of the learning digest, `saveLearned` and `addToLearned` in `plugin/hooks/lib/learned.ts`, `ad.ts proposal keep`, which writes a target only after the gate in `plugin/bin/commands/proposal-gate.ts` passed and the person typed `/ad:proposal keep <id>`, and a list of arguments for a command. What was kept on purpose, with `/ad:save` or `ad.ts remember`, is printed as it is.
- **A fault in a hook never breaks or holds up a session.** Flag a hook that, when it fails itself, blocks, exits with another code than 0 or prints half an answer, and one that waits for a model or the network. It runs in every session, and nobody may be there to help. `plugin/hooks/dispatch.ts` catches what a rule throws and prints nothing. The one exception is meant: `guard` refuses a command that it can't read. In the profile `observe`, `guard`, `verify` and `enhance` only write down what they would have done, and so does `ad.ts fresh`, which moves no branch there. A hook at `PreCompact` prints nothing at all, because its output would change the summary. When `node` itself can't run a hook, each command in `plugin/hooks/hooks.json` still exits 0: it ends in `|| true`, and the one at `SessionStart` in a line that says the hooks need Node 22.18 or newer. Safe way: a test that sends broken input through `dispatch`, and the test in `hooks-config.test.ts` that runs each command with a `node` that exits 1.
- **A command is judged by what the shell does with it.** Flag an ordinary spelling by which `guard` lets a forbidden command through, or by which a check counts as passed that failed or may not have run: `git -C`, a `cd` before it, `||`, `;`, a pipe, `&`, `!`, another name for the same option. Then work is lost, or unfinished work is called done. Safe way: `parts` and `words` in `plugin/hooks/lib/shell.ts`, and a test for a spelling that must count and for one that must not. `ad.ts done` ticks a task only when its check exits 0, and `ad.ts red` refuses a run in which the test did not load.
- **A test never touches what belongs to the person who starts it.** Flag a test that reads or writes their real `~/.claude` or `~/.serena`, starts the real `claude` or `gh`, or can use their sign-in to GitHub. It would cost money, or act in their name. Safe way: `env`, `dispatch` and `ad` in `plugin/tests/helpers.ts`, with a temporary `HOME` and a stand-in for `claude`. Only the paid tests in `plugin/tests/live/` start the real `claude`, by hand. They keep a stand-in for `gh`, made-up tokens and a `git` that refuses `https` and `ssh`.

# Ultracite Code Standards

This project uses **Ultracite**, a zero-config preset that enforces strict code quality standards through automated formatting and linting.

## Quick Reference

- **Format code**: `bunx ultracite fix`
- **Check for issues**: `bunx ultracite check`
- **Diagnose setup**: `bunx ultracite doctor`

Oxlint + Oxfmt (the underlying engine) provides robust linting and formatting. Most issues are automatically fixable.

---

## Core Principles

Write code that is **accessible, performant, type-safe, and maintainable**. Focus on clarity and explicit intent over brevity.

### Type Safety & Explicitness

- Use explicit types for function parameters and return values when they enhance clarity
- Prefer `unknown` over `any` when the type is genuinely unknown
- Use const assertions (`as const`) for immutable values and literal types
- Leverage TypeScript's type narrowing instead of type assertions
- Use meaningful variable names instead of magic numbers - extract constants with descriptive names

### Modern JavaScript/TypeScript

- Write functions as arrow functions assigned to `const`, and define them above where they're used
- Prefer `for...of` loops over `.forEach()` and indexed `for` loops
- Use optional chaining (`?.`) and nullish coalescing (`??`) for safer property access
- Prefer template literals over string concatenation
- Use destructuring for object and array assignments
- Use `const` by default, `let` only when reassignment is needed, never `var`

### Async & Promises

- Always `await` promises in async functions - don't forget to use the return value
- Use `async/await` syntax instead of promise chains for better readability
- Handle errors appropriately in async code with try-catch blocks
- Don't use async functions as Promise executors

### React & JSX

- Use function components over class components
- Call hooks at the top level only, never conditionally
- When a hook dependency rule fires, first check whether the effect is needed, and whether adding the dependency changes when it runs
- Use the `key` prop for elements in iterables (prefer unique IDs over array indices)
- Nest children between opening and closing tags instead of passing as props
- Don't define components inside other components
- In JSX, work out a multi-way condition in a variable or helper above the `return`, not in a chain of ternaries

### Accessibility

- Use semantic HTML first; add ARIA only when no native element fits
- Provide meaningful alt text for images
- Use proper heading hierarchy
- Add labels for form inputs
- Make anything clickable a `<button>` or a link, so it works from the keyboard; don't add key handlers to a `<div>`
- Use semantic elements (`<button>`, `<nav>`, etc.) instead of divs with roles

### Error Handling & Debugging

- Remove `console.log`, `debugger`, and `alert` statements from production code
- Throw `Error` objects with descriptive messages, not strings or other values
- Use `try-catch` blocks meaningfully - don't catch errors just to rethrow them
- Prefer early returns over nested conditionals for error cases

### Code Organization

- Keep functions focused and under reasonable cognitive complexity limits
- Extract complex conditions into well-named boolean variables
- Use early returns to reduce nesting, and put braces around every `if` body, including a one-line guard
- Use a single ternary for a choice between two values. For three or more outcomes, use early returns or a lookup; never nest ternaries
- Group related code together and separate concerns
- Avoid import cycles; move shared code into a module both sides import
- Don't leave TODO or FIXME comments in new code. For an existing one, do the task, delete it if it's done, or leave it; never reword it to get past the linter

### Security

- Add `rel="noopener noreferrer"` when using `target="_blank"` on links
- Avoid `dangerouslySetInnerHTML` unless absolutely necessary
- Don't use `eval()` or assign directly to `document.cookie`
- Validate and sanitize user input

### Performance

- Avoid spread syntax in accumulators within loops
- Use top-level regex literals instead of creating them in loops, unless the regex has the `g` or `y` flag (a shared one keeps its position between calls)
- Avoid barrel files (index files that only re-export other modules) inside an app; a package's entry point is fine
- Use proper image components (e.g., Next.js `<Image>`) over `<img>` tags

### Framework-Specific Guidance

**Next.js:**

- Use Next.js `<Image>` component for images
- Use `next/head` or App Router metadata API for head elements
- Use Server Components for async data fetching instead of async Client Components

**React 19+:**

- Use ref as a prop instead of `React.forwardRef`

**Solid/Svelte/Vue/Qwik:**

- Use `class` and `for` attributes (not `className` or `htmlFor`)

---

## Testing

- Write assertions inside `it()` or `test()` blocks
- Avoid done callbacks in async tests - use async/await instead
- Don't use `.only` or `.skip` in committed code
- Keep test suites reasonably flat - avoid excessive `describe` nesting

## When Oxlint + Oxfmt Can't Help

Oxlint + Oxfmt will catch most mechanical issues automatically. Focus your attention on:

1. **Business logic correctness** - Oxlint + Oxfmt can't validate your algorithms
2. **Meaningful naming** - Use descriptive names for functions, variables, and types
3. **Architecture decisions** - Component structure, data flow, and API design
4. **Edge cases** - Handle boundary conditions and error states
5. **User experience** - Accessibility, performance, and usability considerations
6. **Documentation** - Add comments for complex logic, but prefer self-documenting code

---

Most formatting and common issues are automatically fixed by Oxlint + Oxfmt. Run `bunx ultracite fix` before committing to ensure compliance.
