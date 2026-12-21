# Answer an unsupported method with 405, not the HTML shell

Rule: `local/api-route-any` (`eslint-rules.js`), on for `src/routes/api/v1/**/*.{ts,tsx}` in
`eslint.config.js`. Page routes are left alone.

A server route with no handler for a method falls through to the app's HTML shell with 200 (stack
skill, Gotcha 33). A client that sends `PUT /api/v1/notes` would read a web page as success. So every
`/api/v1` route ends its handlers with `ANY: methodNotAllowed(...)`, which answers every other method
with 405, an `Allow` header and the error envelope:

```json
{ "ok": false, "error": { "code": "validation", "message": "Use GET or POST." } }
```

## Works

The versioned Notes route: the same path and supported verbs as `src/routes/api/v1/notes.ts`.

```ts working
import { createFileRoute } from '@tanstack/react-router'

import { methodNotAllowed } from '@/lib/http'
import { notesHttp } from '@/server/composition'

export const Route = createFileRoute('/api/v1/notes')({
  server: {
    handlers: {
      GET: ({ request }) => notesHttp().list(request),
      POST: ({ request }) => notesHttp().create(request),
      ANY: methodNotAllowed('GET', 'POST'),
    },
  },
})
```

## Breaks the rule

The same route with only the `ANY` fallback removed. `GET` and `POST` still work; every other method
now gets the HTML shell and 200.

```ts violating
import { createFileRoute } from '@tanstack/react-router'

import { methodNotAllowed } from '@/lib/http'
import { notesHttp } from '@/server/composition'

export const Route = createFileRoute('/api/v1/notes')({
  server: {
    handlers: {
      GET: ({ request }) => notesHttp().list(request),
      POST: ({ request }) => notesHttp().create(request),
    },
  },
})
```

Lint reports one `local/api-route-any` error on `handlers` (line 8, column 5 of the snippet):
"An API route without `ANY: methodNotAllowed(...)` answers other methods with the HTML shell and 200."

## Replay

From the pack root (`stacks/tanstack-start`):

```sh
pnpm exec vitest run scripts/lint/lean-method-fallback.test.ts
```

The test lints both snippets above with the installed pack config at `src/routes/api/v1/notes.ts`
and calls `methodNotAllowed('GET', 'POST')` for the 405. Existing proof of the same rule:
`scripts/lint/api-route-any.test.ts`; of the 405 response: `src/lib/http.test.ts`.
