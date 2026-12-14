# Security

- No secret in source, tests, logs, error messages or commits: no key, token, password or connection string. Read each from the environment or a secret manager, and fail at start when one is missing.
- A secret that was committed or printed has leaked. Say so, so it gets rotated: deleting the line is not enough.
- Queries take parameters. Never build SQL, a shell command, a file path or HTML by joining in text from outside.
- The server checks who the caller is and whether they may touch this record. A hidden button is not access control.
- Resolve a path that comes from outside, and check it is still under the allowed folder, before using it.
- Escape output for where it goes (HTML, shell, SQL, logs) with the framework's own escaping.
- An error returned to a caller holds no stack trace, query or internal path.
- A new endpoint that costs money or sends messages gets a rate limit.
- Commit the lockfile. Before adding a package, check that it is the real one (name, owner, downloads) and still maintained.
