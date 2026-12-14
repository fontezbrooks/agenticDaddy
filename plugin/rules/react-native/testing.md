---
paths:
  - "**/*.{test,spec}.{tsx,jsx}"
  - "**/jest.config.*"
  - "**/.maestro/**"
---
# React Native and Expo tests

> Extends [react/testing.md](../react/testing.md) and [common/testing.md](../common/testing.md).

- Jest with the `jest-expo` preset and `@testing-library/react-native`. Query by role, label or text; `testID` is the last resort.
- Read the installed `@testing-library/react-native` version first. From version 14, `render`, `renderHook`, `fireEvent`, `act`, `rerender` and `unmount` are asynchronous: `await` every one, in an `async` test. Before 14 they are synchronous.
- Act through `userEvent` where it covers the gesture, and `await` it.
- Mock Expo's native modules (camera, location, notifications, secure store) at the module boundary. Mock navigation so that a screen renders alone.
- A component that uses TanStack Query renders inside a `QueryClientProvider` with a new client per test, with retries off.
- End-to-end flows (Maestro or Detox) cover the critical paths only: sign-in, main navigation, the core transaction.
- Type errors fail the run: the project's type check is part of its test command or CI.
