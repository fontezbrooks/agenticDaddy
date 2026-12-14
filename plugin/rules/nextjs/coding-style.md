---
paths:
  - "**/app/**/*.{ts,tsx,js,jsx}"
  - "**/pages/**/*.{ts,tsx,js,jsx}"
  - "**/components/**/*.{tsx,jsx}"
  - "**/{proxy,middleware,instrumentation}.{ts,js}"
  - "**/next.config.*"
---
# Next.js

> Extends [react/coding-style.md](../react/coding-style.md), [typescript/coding-style.md](../typescript/coding-style.md) and [common/coding-style.md](../common/coding-style.md).

- First read the `next` version in `package.json`, and whether the project uses the App Router (`app/`) or the Pages Router (`pages/`). Never mix their APIs, and never convert one to the other unasked.
- App Router: a component is a Server Component unless its file starts with `'use client'`. Add that line only for state, effects, refs, event handlers or browser APIs, and as far down the tree as it will go.
- A Client Component cannot import a Server Component. Pass it in as `children`.
- What a Server Component hands to a Client Component can be serialised: no functions other than Server Functions, no class instances.
- Fetch data in Server Components with `await`, starting independent requests together. Never fetch in an effect what the server can render.
- A module that touches the database or a secret starts with `import 'server-only'`.
- A Server Function (`'use server'`) is a public endpoint. Inside it: validate the arguments with a schema, check the session, check that this user may change this record, and return an error the form can show.
- After a change to data, revalidate what changed (`revalidatePath`, `revalidateTag`). Not the whole app.
- Next 15 and later: `params`, `searchParams`, `cookies()`, `headers()` and `draftMode()` are asynchronous. `await` them. Next 16 removed the synchronous form.
- Next 16: code that runs before a request lives in `proxy.ts` and exports `proxy`, on the Node.js runtime only. `middleware.ts` is the deprecated name: keep it on Next 15 or earlier, or where the edge runtime is needed. Never make that file the only access check: check again where the data is read.
- `next/link` for internal links, `next/image` with `sizes` for content images, `next/font` for fonts.
- A route segment that loads data has a `loading.tsx` or a `Suspense` boundary, and an `error.tsx`. A page people land on exports `metadata` or `generateMetadata`.
- Only `NEXT_PUBLIC_` variables reach the browser, and those are public. A secret never gets that prefix.
- A Route Handler (`route.ts`) validates its input and returns `Response.json` with the right status. A Server Component calls the function a Route Handler wraps, not the handler over HTTP.
- Before calling a change to routing, config or data fetching done, run the project's build script: boundary and type errors show there.
