# Worked example: `local/query-client-per-request` in `src/router.tsx`

**Why:** On the server, `getRouter()` runs once per request. A `QueryClient` made at module level is made once per Worker and shared by every request, so one user's cached data can end up in another user's HTML. Make it inside `getRouter()`, so each request gets a fresh one (the stack skill, gotcha 10).

- **Rule ID:** `local/query-client-per-request`, implemented in `eslint-rules.js` (`queryClientPerRequest`).
- **Applies to:** `src/router.tsx` only (the `files: ['src/router.tsx']` block in `eslint.config.js`).
- **Existing proof:** `scripts/lint/lint-rules.test.ts`, `AC-2592-1`, lints a router with the client at module level and one with it inside `getRouter()`.
- **Replay this page:** `pnpm exec vitest run scripts/lint/lean-router-client.test.ts`, run in `stacks/tanstack-start`.

## Passes

The client is made inside the factory, once per call:

```tsx passes
import { QueryClient } from '@tanstack/react-query'
import { createRouter } from '@tanstack/react-router'

import { routeTree } from './routeTree.gen'

export function getRouter() {
  const queryClient = new QueryClient()
  return createRouter({ routeTree, context: { queryClient } })
}
```

## Fails

The same file with only the client line moved out of the factory. The rule reports once, at `new QueryClient()` on line 6:

```tsx fails
import { QueryClient } from '@tanstack/react-query'
import { createRouter } from '@tanstack/react-router'

import { routeTree } from './routeTree.gen'

const queryClient = new QueryClient()
export function getRouter() {
  return createRouter({ routeTree, context: { queryClient } })
}
```

Fix: move the line back inside `getRouter()`.

## What the replay checks

1. The rule is on for `src/router.tsx` in the installed config.
2. The passing snippet gets no `local/query-client-per-request` diagnostic. The failing one gets exactly one, at `new QueryClient()`.
3. The two snippets differ only by where the client line sits.
4. Control: the shipped router passes. Moving its whole `new QueryClient({ ... })` out of `getRouter()` fails, at that line.

Other rules on this file (pending defaults, the SSR query setup, retry on mount, Zod's eval probe) also report on these short snippets. The replay counts only `local/query-client-per-request`.

## Missing proof

The rule checks that `new QueryClient` sits inside some function, not inside `getRouter()`. A client made by a helper or an IIFE that runs once at module level is still shared, and the rule does not report it. Neither this replay nor `AC-2592-1` covers that case.
