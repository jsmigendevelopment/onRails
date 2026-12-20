# M1 days: a measured drop beside an unmeasured peer

Synthetic example for issue #3343, slice 4. These are not measured days. They show how
`scripts/lean/usage-pair.mjs` compares two saved usage reports. The `build` skill is counted on both
days. The `qa` skill has a row on day one only.

## Inputs

- `rows.json`: a classification table with two kept skills, `build` and `qa`.
- `day-one.md`: a usage report where `build` has 2 invocations and `qa` has 1.
- `day-two.md`: a usage report where `build` has an explicit zero row (`| build | 0 | 0 |`) and `qa` has no row.

## Run it

From the repository root:

```sh
node scripts/lean/usage-pair.mjs scripts/lean/examples/m1-days-usage/rows.json scripts/lean/examples/m1-days-usage/day-one.md scripts/lean/examples/m1-days-usage/day-two.md
```

## Worked result

```text
skill build: before evidence observed, invocations 2, loads 0; after evidence zero, invocations 0, loads 0; change invocations -2, loads 0
skill qa: before evidence observed, invocations 1, loads 0; after evidence missing; change unmeasured
before: skills 2, observed 2, zero 0, missing 0, invocations 3, loads 0
after: skills 2, observed 0, zero 1, missing 1, invocations 0, loads 0
compared: skills 1 of 2, invocations -2, loads 0
missing evidence: qa (after)
```

## How to read it

- `build` dropped by two (`change invocations -2`). Day two counted it at zero, so the zero is evidence that it was not used.
- `qa` is `change unmeasured`. Day two has no row for it, so nothing is known about that day. A missing row never counts as zero.
- The raw totals fall from 3 to 0 invocations, but only `build` was measured on both days. The real change is the `compared` line: 1 of 2 skills, invocations -2.
- `missing evidence: qa (after)` names the skill and the day that lacks a row.

## For a real run

Replace the three inputs with your own:

- `rows.json`: your classification table (the `classification-coverage.mjs` format).
- `day-one.md` and `day-two.md`: two reports saved by `node scripts/lean/usage.mjs`, for example copies of
  `docs/lean-core.md` from before and after a change. Each file needs its `<!-- usage:start -->` section.

Add `--json` before the first file for machine-readable output.
