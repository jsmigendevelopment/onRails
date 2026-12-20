# Notes view: subscribe narrowly, let the loader read

Rule: `local/view-reads` (`eslint-rules.view-reads.js`), switched on in `eslint.config.js` for
`src/modules/*/ui/views/**/*.{ts,tsx}`. Here: `src/modules/notes/ui/views/note-view.tsx`.

The route loader in `src/routes/notes_.$noteId.tsx` already runs
`queryClient.query(notesQueries.detail(noteId))`. The view reuses those query options and selects
only the fields it renders, so it reads from the cache and starts no fetch of its own.

## Passes

```tsx
import { useQuery } from '@tanstack/react-query'

import { notesQueries } from '@/modules/notes/hooks/notes-queries'

export function NoteTitle({ noteId }: { noteId: string }) {
  const note = useQuery({
    ...notesQueries.detail(noteId),
    select: ({ title, updatedAt }) => ({ title, updatedAt }),
  })
  return <h1>{note.data?.title}</h1>
}
```

## Reported

One added line forces a read on every mount. The loader stays the same:

```tsx
import { useQuery } from '@tanstack/react-query'

import { notesQueries } from '@/modules/notes/hooks/notes-queries'

export function NoteTitle({ noteId }: { noteId: string }) {
  const note = useQuery({
    ...notesQueries.detail(noteId),
    select: ({ title, updatedAt }) => ({ title, updatedAt }),
    refetchOnMount: 'always',
  })
  return <h1>{note.data?.title}</h1>
}
```

`local/view-reads: Start the read in the route loader. Reuse its query options in the view.`

Polling (`refetchInterval: 1000`), `refetchOnWindowFocus: 'always'`, a `queryFn` or a
`fetchQuery` call in the view get the same message. A missing `select`, or one that returns the
whole row, gets `Subscribe through a module hook or select just the fields the view renders.`

## Proof

- Replay both snippets: `pnpm vitest run scripts/lint/lean-notes-selection.test.ts`, from
  `stacks/tanstack-start`.
- More cases: the `AC-2324-3` block in `scripts/lint/lint-rules.test.ts`.
- Gap: the rule checks views only. The same forced read in `ui/components/` or `ui/sections/` is
  not reported.
