---
paths:
  - "**/playwright.config.*"
  - "**/*.spec.{ts,js,mts,mjs}"
  - "**/e2e/**/*.{ts,js,mts,mjs}"
---
# Playwright tests

> Extends [common/testing.md](../common/testing.md).

- Locate as a person does: `getByRole` with a name, `getByLabel`, `getByText`; `getByTestId` is the last resort. No CSS or XPath tied to the layout, and no `nth()` where a better locator exists.
- Assert with the assertions that retry: `await expect(locator).toBeVisible()`, `toHaveText`, `toHaveURL`. Never `expect(await locator.isVisible()).toBe(true)`.
- Never `page.waitForTimeout`. Never `waitForLoadState('networkidle')` as a fix. Wait for what the person waits for.
- No `{ force: true }` and no `page.evaluate` click to get past an element that is covered or disabled. That is the bug.
- Every test stands alone: its own data, its own state, any order, in parallel. No test relies on the one before it.
- Sign in once in a setup project and reuse `storageState`. Not through the UI in every test.
- Create data through the API or a fixture, not through the UI. Remove what the test made.
- Mock only third parties the project does not control (`page.route`). Its own backend runs for real.
- Page objects and fixtures hold locators and actions; assertions stay in the test. Extend `test` with fixtures rather than stacking `beforeEach`.
- A test name says the behavior. `test.step` splits a long flow.
- No `test.only` in a commit. A `test.skip` or `test.fixme` carries the reason and a link to the issue.
- A flaky test has a race in it. Find it in the trace (`trace: 'on-first-retry'`). Never raise retries or timeouts to hide it.
- `baseURL` and `webServer` come from `playwright.config`. No host or credential written into a test: secrets come from the environment.
- Run the one spec first, through the project's package runner (`playwright test path/to/file.spec.ts`), then the suite.
