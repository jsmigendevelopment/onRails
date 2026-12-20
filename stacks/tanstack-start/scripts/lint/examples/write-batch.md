# Group related writes with `db.batch`, not a transaction

Rule: `local/d1-no-transaction` (`eslint-rules.js`), on for
`src/modules/*/server/*.repository.drizzle.ts` in `eslint.config.js`. The memory fake is left alone.

D1 has no interactive transactions: `db.transaction()` fails on `BEGIN` at run time. Two writes that
must land together go in one `db.batch([...])`, which D1 runs as one atomic unit (stack skill,
Gotcha 1).

## Works

A Notes repository method that renames a note and stamps a second one, in one batch:

```ts working
import { and, eq } from 'drizzle-orm'

import type { Db } from '@/db/client'

import { notes } from './notes.table'

export async function renamePair(db: Db, ownerId: string, a: string, b: string, at: Date) {
  const mine = (id: string) => and(eq(notes.id, id), eq(notes.ownerId, ownerId))
  await db.batch([
    db.update(notes).set({ title: 'Renamed', updatedAt: at }).where(mine(a)),
    db.update(notes).set({ updatedAt: at }).where(mine(b)),
  ])
}
```

## Breaks the rule

The same method with the batch changed to an interactive transaction:

```ts violating
import { and, eq } from 'drizzle-orm'

import type { Db } from '@/db/client'

import { notes } from './notes.table'

export async function renamePair(db: Db, ownerId: string, a: string, b: string, at: Date) {
  const mine = (id: string) => and(eq(notes.id, id), eq(notes.ownerId, ownerId))
  await db.transaction(async (tx) => {
    await tx.update(notes).set({ title: 'Renamed', updatedAt: at }).where(mine(a))
    await tx.update(notes).set({ updatedAt: at }).where(mine(b))
  })
}
```

Lint reports one error on `transaction` in `db.transaction(` (line 9, column 12 of the snippet):
"D1 has no interactive transactions: `.transaction()` fails on BEGIN."

## Replay

From the pack root (`stacks/tanstack-start`):

```sh
pnpm exec vitest run scripts/lint/lean-write-batch.test.ts
```

The test lints both snippets above with the installed pack config at
`src/modules/notes/server/notes.repository.drizzle.ts`. Existing proof of the same rule:
`scripts/lint/d1-no-transaction.test.ts`.
