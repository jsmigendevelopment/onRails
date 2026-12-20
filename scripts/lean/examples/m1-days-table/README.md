# M1 days: observed, zero and missing evidence in one table

Synthetic example for issue #3343, slice 5. This is not a measured day. It shows how
`scripts/lean/usage-classification.mjs` puts the evidence from one saved usage report beside each kept skill. The
three kept skills land in the three evidence classes: `build` is observed, `qa` is at zero and `retro` is missing.

## Inputs

- `rows.json`: a classification table with three kept skills, `build`, `qa` and `retro`.
- `usage.md`: a usage report where `build` has 2 invocations, `qa` has an explicit zero row (`| qa | 0 | 0 |`) and
  `retro` has no row.

## Run it

From the repository root:

```sh
node scripts/lean/usage-classification.mjs scripts/lean/examples/m1-days-table/rows.json scripts/lean/examples/m1-days-table/usage.md
```

## Worked result

```text
skill build: keep, evidence observed, invocations 2, loads 0
skill qa: keep, evidence zero, invocations 0, loads 0
skill retro: keep, evidence missing
group keep: skills 3, observed 1, zero 1, missing 1, invocations 2, loads 0
group enforce: skills 0, observed 0, zero 0, missing 0, invocations 0, loads 0
group cut: skills 0, observed 0, zero 0, missing 0, invocations 0, loads 0
total: skills 3, observed 1, zero 1, missing 1, invocations 2, loads 0
```

## How to read it

- `build` is `evidence observed`: the report counts it above zero (2 invocations), so it was used.
- `qa` is `evidence zero`: the report has a row for it at zero. It was counted and not used.
- `retro` is `evidence missing`: the report has no row for it, so it shows no counts at all. Nothing is known
  about it. A missing row is never read as zero, and it never counts as unused.
- `group keep` tallies the three kept skills, one in each class: `observed 1, zero 1, missing 1`. Its 2 invocations
  all come from `build`. The `enforce` and `cut` groups are empty because every row is kept.

## For a real run

Replace the two inputs with your own:

- `rows.json`: your classification table (the `classification-coverage.mjs` format).
- `usage.md`: a report saved by `node scripts/lean/usage.mjs`, for example a copy of `docs/lean-core.md`. It needs
  its `<!-- usage:start -->` section.

Add `--json` before the first file for machine-readable output. The output holds skill names, decisions and counts
only, so it can be shared without publishing logs.
