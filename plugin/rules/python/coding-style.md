---
paths:
  - "**/*.{py,pyi}"
---
# Python

> Extends [common/coding-style.md](../common/coding-style.md).

- Use the tools `pyproject.toml` already configures: its formatter and linter (ruff, or black with isort), its type checker (mypy or pyright) and its package manager (uv, poetry or pip). Never add a second. A new project uses uv and ruff.
- Run commands in the project's environment (`uv run`, `poetry run`, or its virtual environment). Never install into the system Python.
- Every function signature has type hints, in current syntax: `list[str]`, `X | None`. `Any` is not a type for outside data: parse it.
- Parse outside data at the edge into a typed model (Pydantic where the project has it, else a dataclass with explicit checks). Pass models around, not raw dicts.
- A value object is a `@dataclass(frozen=True)` or a frozen model. No mutable default argument (`def f(items=[])`): default to `None` and create the value inside.
- Catch the specific exception. No bare `except:` and no `except Exception: pass`. Re-raise with `raise NewError(...) from error`.
- Files, locks and connections open in a `with` block. Paths are `pathlib.Path`.
- f-strings for text. Never for SQL or a shell command: pass parameters to the driver, and give `subprocess` a list, without `shell=True`.
- `logging`, not `print`, in library and service code. Pass values as arguments (`logger.info("saved %s", name)`), and never log a secret.
- No wildcard import. Imports sit at the top: standard library, third party, local. A module does no work at import time beyond definitions.
- `async` code never calls blocking I/O on the event loop: no `requests`, `time.sleep` or synchronous database driver inside a coroutine.
- Never `eval`, `exec`, `pickle.load` or `yaml.load` without `SafeLoader` on data from outside.
- Before finishing, run the project's linter and type checker on the files you touched.
