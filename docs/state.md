# State

Goal: Lean core (milestone 12). Cut what onRails loads before the first turn and keep only rules that hold.

- **Context:** at most 8,958 B per target, 40% under the baseline (`docs/lean-core.md`). Measure: `node scripts/lean/context-size.mjs --json`.
- **Compliance:** each kept rule shows measured compliance (#2482).
- **Throughput:** compare two 24-hour windows, before and after: merges per hour and fix rounds per PR (`scripts/lean/matched-days.mjs`).
- Live queue and handoffs: #1228.

## Waiting on you

The live list is on #1228.
