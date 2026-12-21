# Replacement evidence: keep, share or replace a library or helper

Read this before you recommend replacing a helper with a package, swapping one library for another, or sharing one implementation between consumers. A familiar package name or a duplicated helper is not evidence that a change improves the product (#3634).

Write the comparison as JSON, then run the validator:

```sh
node cli/src/audit-options.mjs comparison.json
```

It prints the result as JSON. Exit 0 is a `keep`, `trial` or `replace` result; exit 1 is `withheld`, with the missing evidence listed; exit 2 is a file it can't read. It installs, fetches and edits nothing.

## The comparison

| Field | What it holds | Absent |
|---|---|---|
| `subject`, `proposal` | what changes; `replace` or `share` | |
| `current` | the implementation today, with its path | withheld |
| `search.priorUse` | the paths a repo search found that already do the job | withheld |
| `search.alternatives` | each alternative compared, with its verdict | withheld |
| `search.peers` | what peer projects use | unknown |
| `parity` | fixtures `{ name, kind, match }`; `kind` is `happy`, `error`, `boundary` or `round-trip`; `match` is `true`, `false` or `null` (not run) | withheld |
| `support` | `{ path, adequate }`: the supported upgrade or removal path | withheld |
| `licence` | `{ id, compatible }`: the SPDX id of the exact version (`licences.md`) | withheld |
| `gain` | `{ perPass, measured, uncertain, repair }`: measured gain per pass, or `null` | withheld |
| `cost` | `{ migration, upkeepPerPass }`, in the same unit as the gain | withheld |
| `rollback` | `{ plan, cost }`: how to undo it and what that costs | withheld |
| `adapter`, `maintenance`, `exposure`, `size`, `workload` | the thin adapter option, upkeep, what it can reach, its size and the measured workload | unknown |
| `consumers` | for `share`: `{ name, fits, policy, acceptance }` per consumer, at least two | withheld |

Unknown evidence stays in the result's `unknowns`. Never fill a gap with a guess.

## The rules, in order

1. **Missing evidence withholds the result.** No prior-use search, no alternative comparison, a parity table without an error and a boundary fixture, or no costed rollback: the result is `withheld` and names each gap.
2. **Behavior must match.** A parity fixture with `match: false` keeps the current implementation and names the fixture. Happy-path cases alone never prove parity.
3. **Support and terms must hold.** `adequate: false` or `compatible: false` keeps it.
4. **Net value over two passes:** `2 × gain − migration − 2 × upkeep`. Count transition costs, never the gross saving alone. Zero or less keeps it; an unmeasured gain is a `trial`.
5. **Doubt gives a trial.** An uncertain gain, no demonstrated gain or required repair, or unknown support or licence terms: `trial`.
6. **Otherwise replacement is eligible,** and the result carries its rollback plan.

## Sharing

A shared implementation goes only to the consumers it fits. Each other consumer keeps its own `policy` and its own acceptance proof, listed under `sharing.local`. Only settings every consumer holds with the same value become `sharing.defaults`: one product's behavior never becomes the default for all.
