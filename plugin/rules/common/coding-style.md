# Coding style

For every language. A language pack in a sibling folder adds to these rules and wins where the two differ.

- Match the code around the change first: its naming, layout, error style and libraries. A convention the project already follows beats a rule here.
- A name says what the thing holds or does. A boolean reads as a claim (`isReady`, `hasAccess`). No abbreviation the project does not already use.
- A function does one thing. Past about 50 lines or 4 levels of nesting, split it or return early.
- A file stays focused. Past about 400 lines look for a seam; by 800, split. Group by feature, not by kind. Tests, generated and vendored files are exempt.
- Do not change an argument or shared state in place: return a new value. Mutate only what the function itself made, or where the language pack says mutation is the idiom.
- No abstraction before its second caller: no interface for one implementation, no option for a value that never varies, no code for a need nobody has yet.
- Give a number or string that carries meaning (a limit, a delay, a status) a named constant.
- Handle an error where something can be done about it. Otherwise let it rise, with context added. Never catch one and drop it: an empty catch carries a comment that says why.
- An error shown to a person says what to do next. The details go to the log, without secrets or personal data.
- Check data where it enters the system (user input, files, network replies, environment) against a schema or with explicit checks, and fail fast with a clear message. Past that edge, trust the types.
- A comment says why, not what. Delete commented-out code and leftover debug output before finishing.
- Add a dependency only when the standard library, or one already installed, cannot do the job in a few lines.
