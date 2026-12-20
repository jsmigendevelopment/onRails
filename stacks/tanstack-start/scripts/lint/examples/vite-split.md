# Worked example: `local/start-no-auto-code-splitting` in `vite.config.ts`

**Why:** Start always runs the router's code splitter. Its config schema strips `autoCodeSplitting` from `tanstackStart()`, so the option does nothing there and only looks like a switch (the stack skill, `references/routes-data.md`, "Code splitting is automatic"). Each route's `component`, `errorComponent` and `notFoundComponent` is still its own chunk.

- **Rule ID:** `local/start-no-auto-code-splitting`, implemented in `eslint-rules.start-config.js` (registered in `eslint-rules.js`).
- **Applies to:** `vite.config.ts` only (the `files: ['vite.config.ts']` block in `eslint.config.js`).
- **Existing proof:** `scripts/lint/auto-code-splitting.test.ts` flags the option on the call and under `router`, and passes the shipped config, `tanstackRouter()` and a plain object with the same key.
- **Replay this page:** `pnpm exec vitest run scripts/lint/lean-vite-split.test.ts`, run in `stacks/tanstack-start`.

## Passes

The Start plugin call as the pack ships it, with the option omitted:

```ts passes
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [tanstackStart()],
})
```

## Fails

The same call with the option supplied explicitly. The rule reports once, at the property:

```ts fails
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [tanstackStart({ autoCodeSplitting: true })],
})
```

Fix: delete the option. `false` is reported the same way, and so is the option under `router: { ... }`. On `tanstackRouter()` (a plain router app, not Start) the option is real and the rule stays quiet.

## What the replay checks

1. The rule is on, as an error, for `vite.config.ts` in the installed config.
2. The passing snippet gets no `local/start-no-auto-code-splitting` diagnostic. The failing one gets exactly one, at `autoCodeSplitting`.
3. The two snippets differ only on the `tanstackStart(...)` line, by the option.
4. Control: the shipped `vite.config.ts` passes, and the shipped file with only the option added to its `tanstackStart()` call fails, once, at the option.

Other rules on this file (local import extensions) don't fire on these snippets. The replay counts only `local/start-no-auto-code-splitting`.
