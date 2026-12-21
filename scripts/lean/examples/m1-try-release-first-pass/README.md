# M1 example: a corrected change is not a first pass

**Synthetic.** These are invented inputs for #3999 slice 3 (AC-12211139016-3). They are not a measured day, not release evidence and not an M1 result.

The case: one repository is observed across both release days. On the release day, three PRs merge. PR 1 and PR 3 merge with no fix round. PR 2 merges after one completed fix round. `scripts/lean/release-first-pass.mjs` counts a first pass only when a merged PR has zero completed fix rounds, so two of the three merged on the first attempt.

## Run it

From the repository root, offline:

```sh
node scripts/lean/release-first-pass.mjs scripts/lean/examples/m1-try-release-first-pass/input.json
```

Compare the output with `expected.md` in this folder. Add `--json` before the file for the machine-readable form.

## Inputs

`input.json` holds the release instant `2026-12-02T00:00:00Z` and one repository, `synthetic-repo`, observed from `2026-12-01T00:00:00Z` to `2026-12-03T00:00:00Z`. Day one (before) is `[2026-12-01T00:00Z, 2026-12-02T00:00Z)` and day two (after) is `[2026-12-02T00:00Z, 2026-12-03T00:00Z)`. The observed span covers both days, so both days are measured.

| PR | Merged | Completed fix rounds | Day |
|---|---|---|---|
| 1 | 2026-12-02 09:00 | 0 | two (after) |
| 2 | 2026-12-02 12:00 | 1 (r1, at 11:00) | two (after) |
| 3 | 2026-12-02 15:00 | 0 | two (after) |

Day one has no merges on purpose, so the three measured changes sit on one day.

## Worked answer

| Day | Merged PRs | First passes | First-pass share | Fix rounds | Fix rounds per merged PR |
|---|---|---|---|---|---|
| one (before) | 0 | 0 | undefined (0 / 0) | 0 | undefined (0 / 0) |
| two (after) | 3 | 2 (PRs 1, 3) | 2 / 3 = 0.667 | 0 + 1 + 0 = 1 | 1 / 3 = 0.333 |

PR 2 merged, but only after a correction, so it is not a first pass. Counting it would give 3 / 3 = 1. Day one reports "undefined", not 0, because no PR merged there to divide by.

## How to read it

A first pass is a merged PR that needed no fix round. The share falls as soon as one change needs a correction, even when every change still merges the same day.

## A real run

Replace `input.json` with your own saved repository observations (the `compare-windows.mjs` input format) and the actual release instant. Keep them local; do not publish worker logs.

```sh
node scripts/lean/release-first-pass.mjs <your input.json>
```
