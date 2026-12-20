# Render a missing record: `local/not-found-needs-component`

**Rule:** `local/not-found-needs-component`, at `error` in `eslint.config.js`. The code is in `eslint-rules.not-found.js`.
**Applies to:** a route file whose `createFileRoute` path has a `$` param and whose `loader` throws the router's own `notFound()` (imported from `@tanstack/react-router`). Here: `src/routes/notes_.$noteId.tsx`.
**Why:** a valid id with no record ends up on the app's generic 404 unless the route gives it a designed `notFoundComponent`.

## Works

The loader keeps its missing-record branch, and the route names the component that shows it.

```tsx works
import { createFileRoute, notFound } from '@tanstack/react-router'

import { NoteNotFound } from '@/modules/notes/ui/components/note-not-found'

export const Route = createFileRoute('/notes_/$noteId')({
  loader: ({ params }) => {
    if (params.noteId === 'gone') throw notFound()
  },
  notFoundComponent: NoteNotFound,
})
```

## Breaks

This is the same route with one line removed: `notFoundComponent`. The `throw notFound()` branch is unchanged.

```tsx breaks
import { createFileRoute, notFound } from '@tanstack/react-router'

import { NoteNotFound } from '@/modules/notes/ui/components/note-not-found'

export const Route = createFileRoute('/notes_/$noteId')({
  loader: ({ params }) => {
    if (params.noteId === 'gone') throw notFound()
  },
})
```

The rule reports the `throw notFound()` line (line 7) and names `notFoundComponent` as the fix.

The rule stays quiet when:

- the path has no `$` param, such as a static page like `src/routes/index.tsx`;
- the `notFound` is a local function, not the router's import.

## Evidence already in the pack

- Works: the shipped `src/routes/notes_.$noteId.tsx` (`notFoundComponent: NoteNotFound`), passes as it ships.
- Breaks: `scripts/lint/not-found-component.test.ts` removes that line from the shipped route and gets one report on the throw. It also covers a local `notFound` and a static route.

## Replay

From `stacks/tanstack-start` (needs `pnpm install --ignore-scripts` inside the kit repo):

```sh
pnpm exec vitest run scripts/lint/lean-page-missing.test.ts
```

It lints both snippets above with the installed pack config. Only this rule's reports are counted. The trimmed snippets skip `params.parse`, which `local/params-need-parse` checks separately.
