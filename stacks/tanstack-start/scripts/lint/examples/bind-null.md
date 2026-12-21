# Bind `null`, not `undefined`, for an optional value

Rule: `local/d1-bind-no-undefined` (`eslint-rules.js`), on at error for every TypeScript file in
`eslint.config.js`, including `src/modules/notes/server/notes.repository.drizzle.ts`.

D1 throws `D1_TYPE_ERROR` when a prepared statement is bound to `undefined`. A missing optional
value binds `null`, which D1 stores as SQL `NULL` (stack skill, Gotcha 9). Only `.bind()` on a D1
statement is checked: `fn.bind(undefined)` is plain JavaScript and stays clear.

## Works

A Notes repository statement that clears an optional body with `null`:

```ts working
export async function clearBody(db: D1Database, run: () => void, id: string) {
  const statement = db.prepare('UPDATE notes SET body = ? WHERE id = ?')
  await statement.bind(null, id).run()
  run.bind(undefined)()
}
```

## Breaks the rule

The same statement with only the optional argument changed to `undefined`:

```ts violating
export async function clearBody(db: D1Database, run: () => void, id: string) {
  const statement = db.prepare('UPDATE notes SET body = ? WHERE id = ?')
  await statement.bind(undefined, id).run()
  run.bind(undefined)()
}
```

Lint reports one error on `undefined` in `statement.bind(undefined, id)` (line 3, column 24 of the
snippet): "D1 throws D1_TYPE_ERROR on an undefined bind. Bind null for a missing value." The
ordinary function bind on line 4 is not reported in either snippet.

## Replay

From the pack root (`stacks/tanstack-start`):

```sh
pnpm exec vitest run scripts/lint/lean-bind-null.test.ts
```

The test lints both snippets above with the installed pack config at
`src/modules/notes/server/notes.repository.drizzle.ts`. Existing proof of the same rule:
`scripts/lint/d1-binds.test.ts`. The shipped Notes repository uses Drizzle and has no raw
`.bind()` call, so it is no evidence for this rule either way.
