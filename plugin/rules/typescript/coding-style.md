---
paths:
  - "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
---
# TypeScript and JavaScript

> Extends [common/coding-style.md](../common/coding-style.md).

- Keep `strict` on. Never loosen `tsconfig.json` to make an error go away. No `// @ts-ignore`: where there is no other way, `// @ts-expect-error` with the reason.
- No `any`. Outside data is `unknown` until narrowed; a type that depends on the caller is a generic. No `as` cast to silence an error, and no `!` on a value that can be missing.
- Exported functions and public methods declare their parameter and return types. Locals are inferred.
- `type` for unions, intersections and mapped types; `interface` for an object shape meant to be extended. A union of string literals, not an `enum`.
- States that exclude each other are a discriminated union. End the `switch` over it with a `never` check, so a new case fails to compile.
- Parse outside data (request bodies, API replies, `JSON.parse`, environment) with the schema library the project has (Zod, Valibot or another), and infer the type from the schema. Never declare a type and cast to it.
- Update without mutation: spread, `map`, `filter`, `toSorted`. Mark a parameter `Readonly<T>` or `readonly T[]` when the caller's value must not change.
- Every promise is awaited, returned or given a `.catch`. No floating promise, and no `async` function handed to a caller that ignores what it returns (`forEach`, an event handler) without its own error handling. Independent awaits run together with `Promise.all`.
- In `catch` the error is `unknown`: narrow with `instanceof Error` before reading `.message`. Rethrow with `{ cause }`.
- `===`, never `==`. `??` and `?.` instead of `||` and `&&` where `0`, `''` or `false` are valid values.
- ES modules with named exports, and `import type` for types. A default export only where the framework requires one.
- No `console.log` in shipped code: use the project's logger.
- In a plain `.js` file of a project that type-checks JavaScript, exported functions carry JSDoc types.
- Use the package manager the lockfile names. Never add a second lockfile. A new project uses bun, unless the person says npm.
- Before finishing, run the project's type check and lint (its `typecheck` and `lint` scripts, or `tsc --noEmit`) and fix what they report in the files you touched.
