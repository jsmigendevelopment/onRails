# Link to a selected record

A lean worked example of one check. The full table is the stack skill's `references/code-rules.md`.

- **Rule ID:** `no-restricted-syntax`, the `routing` selectors in `eslint-rules.js`, turned on for `src/**/*.{ts,tsx}` in `eslint.config.js`.
- **Applies at:** `src/modules/notes/ui/components/note-item.tsx`, the Notes row that links to one note.
- **Why:** the router checks `to` against the route tree and `params` against the route. A path built from a string skips both, so a renamed route breaks at runtime, not in typecheck.

## Working change

A typed `Link` names the route pattern and hands the id over as `params`. A link to another site stays a plain `<a href>`.

<!-- replay: working -->

```tsx
import { Link } from '@tanstack/react-router'

export function NoteLink({ note }: { note: { id: string; title: string } }) {
  return (
    <p>
      <Link to="/notes/$noteId" params={{ noteId: note.id }}>
        {note.title}
      </Link>
      <a href="https://example.com/help">Help</a>
    </p>
  )
}
```

## Minimal edit that violates it

Only the `Link` element changes: the destination is built from a string, so `params` is gone.

<!-- replay: violating -->

```tsx
import { Link } from '@tanstack/react-router'

export function NoteLink({ note }: { note: { id: string; title: string } }) {
  return (
    <p>
      <Link to={`/notes/${note.id}`}>{note.title}</Link>
      <a href="https://example.com/help">Help</a>
    </p>
  )
}
```

Lint reports it at the template, line 6:

```text
no-restricted-syntax: A path built from a string: pass `to="/notes/$noteId"` with `params={{ noteId }}` instead.
```

The external `<a href="https://...">` is not reported in either snippet.

## Replay it

From `stacks/tanstack-start`:

```sh
pnpm exec vitest run scripts/lint/lean-page-navigation.test.ts
```

It lints both snippets above, straight from this file, at the path above with the pack's own `eslint.config.js`.

## Evidence that already exists

- **Positive:** `note-item.tsx` and `src/modules/notes/ui/sections/recent-notes-section.tsx` ship `<Link to="/notes/$noteId" params={{ noteId: note.id }}>` and pass lint.
- **Negative:** `scripts/lint/lint-rules.test.ts`, "lint: links and navigation stay type-safe", refuses a raw internal `<a href>`, a template or `+` in `to`, and `navigate('/notes')`. Its probes sit at `src/components/lint-probe.tsx`, not in a Notes file.

## Not proved

- The selectors read syntax only. A path built earlier and passed by name (`` const to = `/notes/${id}` ``, then `<Link to={to}>`) is not reported. Review catches that one.
- An `<a href>` joined with `+` (`href={'/notes/' + id}`) is not reported. Only a string or a template that starts with `/` is.
