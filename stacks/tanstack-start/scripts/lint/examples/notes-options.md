# Notes hooks: options in notes-queries.ts, hook calls in use-notes.ts

Rule: `local/query-options-only` (`eslint-rules.js`), switched on in `eslint.config.js` for
`src/modules/*/hooks/*-queries.ts`. Here: `src/modules/notes/hooks/notes-queries.ts`. It is off
for `src/modules/notes/hooks/use-notes.ts`.

Route loaders import `notes-queries.ts`, and loaders ship in the entry chunk. So that file holds
keys and query options only. The hooks components call live in `use-notes.ts`, which loads with
the notes pages.

## Passes

An options factory in `notes-queries.ts`:

```ts
import { queryOptions } from '@tanstack/react-query'

import { call } from '@/lib/api-call'

import { getNote } from '../server/notes.functions'

export const notesQueries = {
  detail: (id: string) =>
    queryOptions({
      queryKey: ['notes', 'detail', id] as const,
      queryFn: ({ signal }) => call(() => getNote({ data: { id }, signal })),
    }),
}
```

The hook that reads it, in `use-notes.ts`:

```ts
import { useQuery } from '@tanstack/react-query'

import { notesQueries } from './notes-queries'

export const useNote = (id: string) => useQuery(notesQueries.detail(id))
```

## Reported

Move that same hook line into `notes-queries.ts`, and import `useQuery` there:

```ts
import { queryOptions, useQuery } from '@tanstack/react-query'

import { call } from '@/lib/api-call'

import { getNote } from '../server/notes.functions'

export const notesQueries = {
  detail: (id: string) =>
    queryOptions({
      queryKey: ['notes', 'detail', id] as const,
      queryFn: ({ signal }) => call(() => getNote({ data: { id }, signal })),
    }),
}

export const useNote = (id: string) => useQuery(notesQueries.detail(id))
```

``local/query-options-only: `useQuery` is a component hook, and route loaders import this file: keep keys and queryOptions here and call useQuery from use-<module>.ts.``

An alias (`useSuspenseQuery as read`), a namespace call (`rq.useInfiniteQuery`) and
`useQueryClient()` get the same message, with that hook's name.

## Proof

- Replay both snippets: `pnpm vitest run scripts/lint/lean-notes-options.test.ts`, from
  `stacks/tanstack-start`.
- More cases: `AC-2634-1` in `scripts/lint/query-options-only.test.ts`.
- Gap: the rule only sees hooks imported from `@tanstack/react-query`. A module's own hook, such as
  `useNotesList` imported from `./use-notes`, called in `notes-queries.ts` is not reported.
- Gap: only files named `*-queries.ts` in a module's `hooks/` are checked. Another file a loader
  imports is not.
