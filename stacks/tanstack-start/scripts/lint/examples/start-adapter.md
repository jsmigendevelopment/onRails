# Worked example: `local/start-error-adapter` in `src/start.ts`

**Why:** A query error the server rendered is sent to the browser as a plain `Error` without its `code`. The view then picks another branch and React throws hydration error 418. `appErrorAdapter` in `createStart()`'s `serializationAdapters` keeps the `AppError` and its code intact (the stack skill, gotcha 18). Other adapters can sit beside it. They don't replace it.

- **Rule ID:** `local/start-error-adapter`, implemented in `eslint-rules.start-adapters.js` (registered in `eslint-rules.js`).
- **Applies to:** `src/start.ts` only (the `files: ['src/start.ts']` block in `eslint.config.js`).
- **Existing proof:** `scripts/lint/start-error-adapter.test.ts` lints a config with `appErrorAdapter` beside another adapter, one with the other adapter alone, and the shipped `src/start.ts`.
- **Replay this page:** `pnpm exec vitest run scripts/lint/lean-start-adapter.test.ts`, run in `stacks/tanstack-start`.

## Passes

The required adapter, with a second adapter beside it:

```ts passes
import { createStart } from '@tanstack/react-start'

import { appErrorAdapter } from '@/lib/app-error-adapter'
import { moneyAdapter } from '@/lib/money-adapter'

export const startInstance = createStart(() => ({
  serializationAdapters: [appErrorAdapter, moneyAdapter],
}))
```

## Fails

The same file with only `appErrorAdapter` taken out of the array. The second adapter stays. The rule reports once, at the array:

```ts fails
import { createStart } from '@tanstack/react-start'

import { appErrorAdapter } from '@/lib/app-error-adapter'
import { moneyAdapter } from '@/lib/money-adapter'

export const startInstance = createStart(() => ({
  serializationAdapters: [moneyAdapter],
}))
```

Fix: put `appErrorAdapter` back in the array. An array with a spread (`[...adapters]`) is not checked, because the spread may hold it.

## What the replay checks

1. The rule is on for `src/start.ts` in the installed config.
2. The passing snippet gets no `local/start-error-adapter` diagnostic. The failing one gets exactly one, at the array.
3. The two snippets differ only on the `serializationAdapters` line: `appErrorAdapter` is removed and `moneyAdapter` is kept.
4. Control: the shipped `src/start.ts` passes, and fails once `appErrorAdapter` is swapped for the second adapter.

Other rules also report on these short snippets (the unused import in the failing one, for example). The replay counts only `local/start-error-adapter`.
