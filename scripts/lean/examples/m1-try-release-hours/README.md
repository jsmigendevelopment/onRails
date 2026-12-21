# M1 example: a burst on the release clock

**Synthetic.** These are invented inputs for #3999 slice 1 (AC-12211139016-1). They are not a measured day, not release evidence and not an M1 result.

The case: one repository covers both release days. Two PRs merge in the last hour before the release and one merges exactly at the release instant. `scripts/lean/release-hours.mjs` splits each day into 24 UTC hours and shows the burst sits in the last hour before the release, while the merge at the release instant counts once, in the first hour after.

## Run it

From the repository root, offline:

```sh
node scripts/lean/release-hours.mjs scripts/lean/examples/m1-try-release-hours/input.json
```

Compare the output with `expected.md` in this folder. Add `--json` before the file for the machine-readable form.

## Inputs

`input.json` holds the release instant `2026-12-02T00:00:00Z` and one repository, `synthetic-repo`, observed from `2026-12-01T00:00:00Z` to `2026-12-03T00:00:00Z`. Day one (before) is `[2026-12-01T00:00Z, 2026-12-02T00:00Z)` and day two (after) is `[2026-12-02T00:00Z, 2026-12-03T00:00Z)`. Each hour is half-open, `[start, start + 1h)`. The observed span covers both days, so the repository is in the matched sample.

| PR | Merged (UTC) | Day | Hour bucket |
|---|---|---|---|
| 1 | 2026-12-01 23:10 | one (before) | +23h, `[23:00, 24:00)` |
| 2 | 2026-12-01 23:50 | one (before) | +23h, `[23:00, 24:00)` |
| 3 | 2026-12-02 00:00 | two (after) | +00h, `[00:00, 01:00)` |

## Worked answer

| Bucket | Before | After | Change |
|---|---|---|---|
| +23h (last hour before release) | 1 + 1 = 2 | 0 | 0 - 2 = -2 |
| +00h (first hour after release) | 0 | 1 | 1 - 0 = +1 |
| every other hour | 0 | 0 | 0 |
| day total | 2 | 1 | -1 |

PR 3 merges at `2026-12-02T00:00:00Z`. Day one ends there and excludes its end, so PR 3 is only on day two: 2 + 1 = 3 merges in all, not 4. Each day's 24 hourly counts add up to `matched-days.mjs`' count for that day, so the report says `reconciled to matched-days`. The report lists the change as `+23h -2, +00h +1`, largest first.

## How to read it

A day total of 2 -> 1 says throughput fell. The hours say where: the whole drop and the whole rise sit next to the release instant, so the change is one burst moving across the boundary, not a slower day.

## A real run

Replace `input.json` with your own saved repository observations (the `compare-windows.mjs` input format) and the actual release instant. Keep them local; do not publish worker logs.

```sh
node scripts/lean/release-hours.mjs <your input.json>
```
