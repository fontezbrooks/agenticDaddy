---
paths:
  - "**/*.vue"
---
# Vue security

> Extends [common/security.md](../common/security.md).

- `{{ }}` and attribute bindings are escaped. `v-html` is not: never use it on text from a user or an API unless an allowlist sanitiser (DOMPurify) cleaned it at that call site.
- Never compile a template from text that came from outside, and never let outside text choose the component in `:is`.
- A URL from outside bound to `:href` or `:src` is checked to be `http:`, `https:` or `mailto:`. A `javascript:` URL runs.
- `:style` takes an object of allowed properties, never a raw string from outside.
- Everything in `import.meta.env.VITE_*` ships to the browser. Keys and tokens stay on the server.
- A session token goes in an `httpOnly` cookie. Never in `localStorage`, and never in a persisted store.
