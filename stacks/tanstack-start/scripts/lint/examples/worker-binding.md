# Read a Worker binding inside the handler, not at module scope

Rule: `local/worker-env-in-handler` (`eslint-rules.js`), on as an error for `src/**/*.{ts,tsx}` in
`eslint.config.js`. Importing `env` from `cloudflare:workers` is fine; reading it at module scope is not.

Module code runs once per isolate, before any request, and the client bundle evaluates it too. A
binding is read per request, inside a handler or `createServerOnlyFn` (stack skill, Gotcha 2). The
pack's own composition root, `src/server/composition.ts`, reads `env.DB` inside `notesApi()`.

## Works

A Worker handler that opens the Notes database from the `DB` binding on each request:

```ts working
import { env } from 'cloudflare:workers'

import { createDb } from '@/db/client'

export default {
  async fetch() {
    const db = createDb(env.DB)
    return Response.json({ ok: Boolean(db) })
  },
}
```

## Breaks the rule

The same read moved out of the handler to module scope:

```ts violating
import { env } from 'cloudflare:workers'

import { createDb } from '@/db/client'

const db = createDb(env.DB)

export default {
  async fetch() {
    return Response.json({ ok: Boolean(db) })
  },
}
```

Lint reports one error on `env` in `createDb(env.DB)` (line 5, column 21 of the snippet): "A binding
read at module scope. Read `env` inside a handler or createServerOnlyFn (stack skill, Gotcha 2)."

## Replay

From the pack root (`stacks/tanstack-start`):

```sh
pnpm exec vitest run scripts/lint/lean-worker-binding.test.ts
```

The test lints both snippets above with the installed pack config at `src/server/notes-worker.ts`.
Existing proof of the same rule: `scripts/lint/worker-env.test.ts` (AC-2589-1 and the allowed and
reported read shapes).
