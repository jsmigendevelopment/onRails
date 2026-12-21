# M1 example: a repeated correction under a flat mean

**Synthetic.** These are invented inputs for #3999 slice 4 (AC-12211139016-4). They are not a measured day, not release evidence and not an M1 result.

The case: one repository covers both release days. On day one, PR 1 merges with no fix rounds and PR 2 merges after two. On day two, PRs 3 and 4 each merge after one fix round. Both days have 2 merged PRs and 2 fix rounds, so the mean stays at 1 round per PR. `scripts/lean/release-fixes.mjs` splits each day into round groups and shows that only day one has a two-round PR.

## Run it

From the repository root, offline:

```sh
node scripts/lean/release-fixes.mjs scripts/lean/examples/m1-try-release-fixes/input.json
```

Compare the output with `expected.md` in this folder. Add `--json` before the file for the machine-readable form.

## Inputs

`input.json` holds the release instant `2026-12-02T00:00:00Z` and one repository, `synthetic-repo`, observed from `2026-12-01T00:00:00Z` to `2026-12-03T00:00:00Z`. Day one is `[2026-12-01T00:00Z, 2026-12-02T00:00Z)` and day two is `[2026-12-02T00:00Z, 2026-12-03T00:00Z)`. The observed span covers both days, so the repository is matched (paired).

| PR | Merged | Completed fix rounds | Day |
|---|---|---|---|
| 1 | 2026-12-01 09:00 | 0 | one (before) |
| 2 | 2026-12-01 15:00 | 2 (r1, r2) | one (before) |
| 3 | 2026-12-02 09:00 | 1 (r1) | two (after) |
| 4 | 2026-12-02 15:00 | 1 (r1) | two (after) |

## Worked answer

| Day | Merged PRs | Fix rounds | Mean per PR | 0 rounds | 1 round | 2 rounds |
|---|---|---|---|---|---|---|
| one (before) | 2 | 0 + 2 = 2 | 2 / 2 = 1 | 1 (PR 1) | 0 | 1 (PR 2) |
| two (after) | 2 | 1 + 1 = 2 | 2 / 2 = 1 | 0 | 2 (PRs 3, 4) | 0 |

The report's `paired:` lines show these groups. `excluded` is all zeros because the only repository covers both days, so `full` equals `paired`, and the totals reconcile with `matched-days.mjs`.

## How to read it

The same total and the same mean do not mean the same corrections. Day one had one PR that needed two rounds and one that needed none. Day two spread the same two rounds over two PRs. A mean alone hides the repeated correction; the `2 rounds` group shows it.

## A real run

Replace `input.json` with your own saved repository observations (the `compare-windows.mjs` input format) and the actual release instant. Keep them local; do not publish worker logs.

```sh
node scripts/lean/release-fixes.mjs <your input.json>
```
