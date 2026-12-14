---
paths:
  - "**/*.{tsx,jsx}"
---
# React security

> Extends [common/security.md](../common/security.md).

- `dangerouslySetInnerHTML` only with HTML that an allowlist sanitiser (DOMPurify) cleaned at that same call site. Never with raw text from a user or an API.
- A URL from outside that goes into `href` or `src` is checked to start with `http:`, `https:` or `mailto:`. A `javascript:` or `data:` URL runs code.
- Everything in the client bundle is public. An environment variable with a public prefix (`NEXT_PUBLIC_`, `VITE_`, `EXPO_PUBLIC_`) never holds a secret.
- Hiding a control is not access control: the server checks every request.
- A session token goes in an `httpOnly`, `Secure`, `SameSite` cookie. Never in `localStorage`.
- A `target="_blank"` link carries `rel="noopener noreferrer"`.
- Never spread an object from outside into props or state before its shape is validated.
