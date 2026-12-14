---
paths:
  - "**/*.{test,spec}.{tsx,jsx}"
---
# React component tests

> Extends [typescript/testing.md](../typescript/testing.md) and [common/testing.md](../common/testing.md).

- Component tests use Testing Library with the project's runner, and test what a person sees and does.
- Query by role and accessible name first (`getByRole('button', { name: 'Save' })`), then by label, then by text. `data-testid` is the last resort. Never `container.querySelector`.
- `getBy` for what must be there, `queryBy` to assert that something is not, `findBy` for what appears later.
- Act through `userEvent.setup()` and `await` each call. Not `fireEvent`.
- Wait with `findBy` or `waitFor`, with one assertion inside `waitFor`. No `setTimeout`.
- Mock the network with MSW, not the data hook. Render through one shared helper that wraps the providers.
- Never assert on state, on props handed to a child, on render counts or on which hooks ran. Do not mock React, and do not mock child components by default.
- An `act()` warning points at a real fault in the test. Fix it.
- No snapshot of a rendered component.
- A hook with logic of its own is tested with `renderHook`, with `act` around each state change.
