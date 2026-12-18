# State

Goal: Lean core ([milestone 12](https://github.com/jsmigendevelopment/onRails/milestone/12)). Cut what onRails loads before the first turn and keep only rules that hold.

- **Context:** 40% under the baseline, so at most 8,958 B per target (`docs/lean-core.md`). Measure: `node scripts/lean/context-size.mjs --json`.
- **Compliance:** each kept rule shows measured compliance (#2482).
- **Throughput:** compare two 24-hour windows, before and after: merges per hour and fix rounds per PR (`scripts/lean/matched-days.mjs`).
- **Work:** #2480 removes the code generators. #2481 classifies every rule, skill and `AGENTS.md` section: keep, enforce or cut. #2482 enforces the needed-but-ignored rules and proves they hold.
- **Scope:** the [December 18 scope change](https://github.com/jsmigendevelopment/onRails/issues/1228#issuecomment-7841609924) replaces the generator plan. No new generator work.
- Live queue and handoffs: #1228. Earlier state, including the generator MVP: `docs/state-history.md`.

## Waiting on you

The live list is on #1228.
