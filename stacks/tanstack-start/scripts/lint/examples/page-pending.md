# What stays visible while a browser-only page starts

**Rule:** `local/ssr-needs-pending-component`, set to `error` for `src/routes/**` in `eslint.config.js`. The rule itself is in `eslint-rules.js`.

**Why:** a route with `ssr: false` or `ssr: 'data-only'` has no server render of its own. The server renders the route's pending component in its place, so the page needs one. Without it, the first paint is blank until the browser takes over.

**Replayed at:** `src/routes/notes.board.tsx`, a Notes board drawn on a canvas.

## Works

The comment above `ssr:` gives the reason (`local/ssr-needs-reason`). The pending component is a skeleton in the board's shape.

```tsx works
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/notes/board')({
  // ssr: the board draws notes on a canvas, which needs window.
  ssr: false,
  pendingComponent: BoardSkeleton,
  component: NotesBoard,
})

function BoardSkeleton() {
  return <div aria-busy="true" className="h-96 rounded-lg bg-muted" />
}

function NotesBoard() {
  return <canvas aria-label="Notes board" />
}
```

## Breaks

This is the same file with only the `pendingComponent:` line removed. The SSR reason stays the same, so `local/ssr-needs-reason` stays quiet. `local/ssr-needs-pending-component` reports once, at `ssr:` (line 5).

```tsx breaks
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/notes/board')({
  // ssr: the board draws notes on a canvas, which needs window.
  ssr: false,
  component: NotesBoard,
})

function BoardSkeleton() {
  return <div aria-busy="true" className="h-96 rounded-lg bg-muted" />
}

function NotesBoard() {
  return <canvas aria-label="Notes board" />
}
```

## Existing proof

- `scripts/lint/lint-rules.test.ts`, `AC-2633-1`: probes `ssr: false` and `'data-only'` with and without `pendingComponent`. It also checks that a function value or a spread is not reported.
- Missing: no starter route sets `ssr: false` or `'data-only'`. So the lint probes above are the only proof. No real page shows the rule.
- The rule reads only a literal `ssr` value in the options object passed to `createFileRoute(...)`. A value from a variable, a function or a spread is not checked.

## Replay

From the pack folder, run this one command. It lints both snippets above, exactly as written here, through the installed config:

```sh
pnpm vitest run scripts/lint/lean-page-pending.test.ts
```
