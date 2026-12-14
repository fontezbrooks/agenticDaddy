---
paths:
  - "**/*.{test,spec}.{ts,tsx,mts,js,jsx,mjs}"
  - "**/__tests__/**"
---
# TypeScript and JavaScript tests

> Extends [common/testing.md](../common/testing.md).

- Use the runner the project has (Vitest, Jest, `bun test`, `node --test`): read the `test` script in `package.json` before writing a test. A new project uses `bun test`, or Vitest when it builds with Vite.
- A test file goes where the project puts its tests: `foo.test.ts` beside `foo.ts`, or `__tests__/`.
- No `any` and no cast in a test to get past the types. A test that needs one shows an interface that is hard to use.
- `await` every asynchronous assertion (`await expect(promise).rejects.toThrow()`). A test that ends before its promise settles passes by accident.
- Time is faked (`vi.useFakeTimers()`, `jest.useFakeTimers()`), and real timers are restored after each test.
- The network is mocked where it leaves the process (MSW, or the fetch mock the project has), not by replacing the module under test.
- Mocks and module state are reset after each test, so that the order of tests does not matter.
- Assert the values that matter. No snapshot of a large object or of rendered output.
- A table of cases (`test.each`) for one behavior over several inputs, not a loop inside one test.
