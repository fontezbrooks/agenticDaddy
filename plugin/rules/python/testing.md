---
paths:
  - "**/test_*.py"
  - "**/*_test.py"
  - "**/conftest.py"
---
# Python tests

> Extends [common/testing.md](../common/testing.md).

- pytest, with plain `assert`. A test name says the behavior: `test_returns_empty_list_when_nothing_matches`.
- Setup goes in fixtures: in `conftest.py` when shared, with the narrowest scope that works. `tmp_path` for files, `monkeypatch` for environment variables and attributes.
- `pytest.mark.parametrize` with ids for one behavior over several inputs.
- `pytest.raises(SpecificError, match="...")` for an expected error. Never a bare `pytest.raises(Exception)`.
- Hand a fake in as an argument where the code allows it. When patching, patch the name where it is looked up, not where it is defined.
- No network, no real clock and no `time.sleep` in a test.
- Async tests use the plugin the project has (`pytest-asyncio` or `anyio`). Never both.
- Run the one test file first, through the project's command (`uv run pytest path/to/test_file.py`), then the whole suite.
