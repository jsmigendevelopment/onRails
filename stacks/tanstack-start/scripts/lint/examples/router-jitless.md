# Worked example: `local/zod-jitless` in `src/router.tsx`

**Why:** Zod probes for eval with `Function('')` on its first parse. Under the CSP that logs a violation in every browser. The router turns the probe off at module level, before `getRouter()` runs (the stack skill, gotcha 19). `z.config()` does the same but pulls all of Zod into the entry chunk, so the rule does not accept it.

- **Rule ID:** `local/zod-jitless`, implemented in `eslint-rules.zod-jitless.js`.
- **Applies to:** `src/router.tsx` only (the `files: ['src/router.tsx']` block in `eslint.config.js`).
- **Existing proof:** `scripts/lint/zod-jitless.test.ts` lints the shipped router with the line, without it, and with it set to `false`.
- **Replay this page:** `pnpm exec vitest run scripts/lint/lean-router-jitless.test.ts`, run in `stacks/tanstack-start`.

## Passes

The pack router's setting, kept above `getRouter()`:

```tsx passes
import { createRouter } from '@tanstack/react-router'

import { routeTree } from './routeTree.gen'

;((globalThis as { __zod_globalConfig?: { jitless?: boolean } }).__zod_globalConfig ??= {}).jitless = true

export function getRouter() {
  return createRouter({ routeTree })
}
```

## Fails

The same file with only the setting removed. The rule reports once, at `getRouter`:

```tsx fails
import { createRouter } from '@tanstack/react-router'

import { routeTree } from './routeTree.gen'

export function getRouter() {
  return createRouter({ routeTree })
}
```

Fix: put the line back at module level. Setting `jitless` to `false` is also reported, at the value.

## What the replay checks

1. The rule is on for `src/router.tsx` in the installed config.
2. The passing snippet gets no `local/zod-jitless` diagnostic. The failing one gets exactly one, at `getRouter`.
3. The two snippets differ only by the setting line, and that line is the one `src/router.tsx` ships.
4. Control: the shipped router passes, and the shipped router with only that line removed fails.

Other rules on this file (pending defaults, the SSR query setup) also report on these short snippets. The replay counts only `local/zod-jitless`.
