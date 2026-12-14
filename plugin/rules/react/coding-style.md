---
paths:
  - "**/*.{tsx,jsx}"
---
# React

> Extends [typescript/coding-style.md](../typescript/coding-style.md) and [common/coding-style.md](../common/coding-style.md).

## Components

- Function components only. Props are a named `type`, destructured in the parameter list. No `React.FC`.
- One exported component per file, with the file named after it in PascalCase. A handler is `handleSave`; the prop that receives it is `onSave`.
- What can be computed from props or state is computed during render. Never copy a prop into state, or keep two states in step.
- State lives in the lowest component that needs it, and moves to the nearest shared parent when a second one does. Context is for values read widely and changed rarely (theme, user, locale). Data from a server belongs to the project's data layer (Server Components, TanStack Query, SWR), not to `useState`.
- A list `key` is a stable id from the data. Never the index, for a list that can reorder, grow or shrink.
- To reset a component when its subject changes, give it a `key`. Not an effect.
- Compose with `children` and props. No class components and no inheritance; the one exception is an error boundary, or use `react-error-boundary`.
- Every `Suspense` boundary has an error boundary above it.
- Use the real element: `button` for an action, `a` for navigation, a `label` tied to every input. No click handler on a `div`. Images have `alt`; an icon-only button has an accessible name.

## Hooks

- Hooks are called at the top level, in the same order on every render: never in a condition, in a loop or after an early return. Only `use` may be called conditionally.
- An effect keeps React in step with something outside it: a subscription, a timer, a browser API. It is not for derived data, not for reacting to an event (do that in the handler), and not for fetching when the project has a data layer.
- An effect that subscribes, listens, sets a timer or starts a request returns a cleanup, and ignores or aborts a reply that arrives after it.
- The dependency list holds every reactive value the effect reads. Never silence `react-hooks/exhaustive-deps`: restructure the effect.
- When the next state depends on the last, use the updater: `setCount((count) => count + 1)`.
- Never read or write `ref.current` during render.
- No `useMemo`, `useCallback` or `memo` by default. Add one when a profile shows the cost, or when the identity is a dependency. Where the project runs the React Compiler, leave them out.
- Extract a custom hook (`useThing`) when two components share stateful logic. Not to wrap a single call.

## Version

- Read the `react` version in `package.json` first. On React 19: `ref` is an ordinary prop (no `forwardRef` in new code), and forms submit through `action` with `useActionState` (not the deprecated `useFormState`) and `useOptimistic`. On React 18 keep `forwardRef`.
