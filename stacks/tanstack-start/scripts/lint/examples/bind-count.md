# Keep a D1 statement to 100 bindings: `local/d1-bind-limit`

**Rule:** `local/d1-bind-limit`, at `error` in `eslint.config.js` for `src/**/*.{ts,tsx}`. The code is in
`eslint-rules.js`.
**Applies to:** one D1 `prepare(...).bind(...)` call. It counts the arguments written out in `bind`. A
spread is left to the caller to chunk, and a `bind` that is not on `prepare()` is left alone. Here:
`src/modules/notes/server/notes.repository.drizzle.ts`.
**Why:** a D1 statement takes at most 100 bound parameters (stack skill, Gotcha 9). The 101st fails at
run time, so bulk writes are chunked into several statements and batched.

Both snippets bind `BINDINGS`. The replay expands it to the explicit list `ids[0], ids[1], … ids[99]`:
100 arguments. It checks that count before linting, so a list that came out short cannot hide the
boundary.

## Works

One statement deletes 100 notes by id, with 100 bindings.

```ts works
export function deleteHundred(db: D1Database, ids: string[]) {
  const marks = ids.map(() => '?').join(', ')
  return db.prepare(`DELETE FROM notes WHERE id IN (${marks})`).bind(BINDINGS)
}
```

## Breaks

The same statement with one more binding: 101.

```ts breaks
export function deleteHundred(db: D1Database, ids: string[]) {
  const marks = ids.map(() => '?').join(', ')
  return db.prepare(`DELETE FROM notes WHERE id IN (${marks})`).bind(BINDINGS, ids[100])
}
```

The rule reports `bind` (line 3, column 65): "This bind passes 101 parameters; D1 takes at most 100 per
statement."

## Evidence already in the pack

- Works and breaks: `scripts/lint/d1-bind-limit.test.ts` binds 100 and 101 numbers in one file and
  gets one report, on the 101. It also leaves a spread and a plain `fn.bind` alone.
- Missing: no shipped file calls `prepare().bind()`. The Notes repository uses Drizzle, so the pack has
  no shipped statement to point at.

## Replay

From `stacks/tanstack-start` (needs `pnpm install --ignore-scripts` inside the kit repo):

```sh
pnpm exec vitest run scripts/lint/lean-bind-count.test.ts
```

It lints both snippets above with the installed pack config at the path named above. No database is
called. Only this rule's reports are counted.
