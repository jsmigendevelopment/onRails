# Parse a page's params: `local/params-need-parse`

**Rule:** `local/params-need-parse`, at `error` in `eslint.config.js`. The code is in `eslint-rules.params-parse.js`.
**Applies to:** a route file whose `createFileRoute` path has a named `$` segment and that renders a page (a server route with `server` and no `component` is left alone). Here: `src/routes/notes_.$noteId.tsx`.
**Why:** without `params.parse`, any string reaches the loader as `noteId`. A parser that returns false for a shape that can't match sends a bad URL to the app's 404 before the loader runs. `stringify` only builds links; it checks nothing on the way in.

## Works

The Notes detail page parses `$noteId` and keeps `stringify` for links.

```tsx works
import { createFileRoute } from '@tanstack/react-router'

import { parseNoteParams } from '@/modules/notes/search'
import { NoteView } from '@/modules/notes/ui/views/note-view'

export const Route = createFileRoute('/notes_/$noteId')({
  params: {
    parse: parseNoteParams,
    stringify: ({ noteId }) => ({ noteId }),
  },
  component: NoteView,
})
```

## Breaks

This is the same page with one line removed: `parse`. `stringify` stays.

```tsx breaks
import { createFileRoute } from '@tanstack/react-router'

import { parseNoteParams } from '@/modules/notes/search'
import { NoteView } from '@/modules/notes/ui/views/note-view'

export const Route = createFileRoute('/notes_/$noteId')({
  params: {
    stringify: ({ noteId }) => ({ noteId }),
  },
  component: NoteView,
})
```

The rule reports the `params` property (line 7), names `$noteId`, and gives `params: { parse: parseNoteParams }` as the fix. `stringify` alone doesn't count: the rule looks only for `parse`.

## Control: a static page

A page with no `$` segment has nothing to parse, so the rule stays quiet at `src/routes/notes.tsx`. This rules out a report caused by something other than the missing parser.

```tsx static
import { createFileRoute } from '@tanstack/react-router'

import { NotesView } from '@/modules/notes/ui/views/notes-view'

export const Route = createFileRoute('/notes')({
  component: NotesView,
})
```

## Evidence already in the pack

- Works: the shipped `src/routes/notes_.$noteId.tsx` (`parse: parseNoteParams`), passes as it ships.
- Breaks: `scripts/lint/params-need-parse.test.ts` reports a page with no params and a page whose params only stringify. It also passes the shipped static page and leaves a server route alone.

## Replay

From `stacks/tanstack-start` (needs `pnpm install --ignore-scripts` inside the kit repo):

```sh
pnpm exec vitest run scripts/lint/lean-page-params.test.ts
```

It lints the three snippets above with the installed pack config, each at the path named here. Only this rule's reports are counted.
