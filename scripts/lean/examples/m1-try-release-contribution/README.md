# M1 example: the busiest project's share, without unmatched work

**Synthetic.** These are invented inputs for #3999 slice 2 (AC-12211139016-2). They are not a measured day, not release evidence and not an M1 result.

The case: two projects are observed across both release days. On day one they merge 3 and 1 PRs. A third project is observed only on day one and merges 4 more. `scripts/lean/release-contribution.mjs` reports the busiest project's share of the matched merges only, so the share is 3 of 4, not 3 or 4 of 8.

## Run it

From the repository root, offline:

```sh
node scripts/lean/release-contribution.mjs scripts/lean/examples/m1-try-release-contribution/input.json
```

Compare the output with `expected.md` in this folder. Add `--json` before the file for the machine-readable form.

## Inputs

`input.json` holds the release instant `2026-12-02T00:00:00Z` and three projects. Day one (before) is `[2026-12-01T00:00Z, 2026-12-02T00:00Z)` and day two (after) is `[2026-12-02T00:00Z, 2026-12-03T00:00Z)`.

| Project | Observed | Day one merges | Day two merges | Matched? |
|---|---|---|---|---|
| `synthetic-busy` | 12-01 00:00 to 12-03 00:00 | 3 (09:00, 13:00, 17:00) | 1 (10:00) | yes, covers both days |
| `synthetic-quiet` | 12-01 00:00 to 12-03 00:00 | 1 (11:00) | 1 (14:00) | yes, covers both days |
| `synthetic-day-one-only` | 12-01 00:00 to 12-02 00:00 | 4 (08:00, 10:00, 12:00, 14:00) | not observed | no, day one only |

## Worked answer

| Day | Matched merges | Merges/hour | Busiest matched project | Share | Outside the match |
|---|---|---|---|---|---|
| one (before) | 3 + 1 = 4 | 4 / 24 = 0.167 | 3 | 3 / 4 = 75% | 4 |
| two (after) | 1 + 1 = 2 | 2 / 24 = 0.083 | 1 | 1 / 2 = 50% | 0 |

The third project's 4 merges appear only as `merges outside the match`. Mixing them into the denominator would give 3 / 8 = 37.5% (or 4 / 8 = 50% with that project as the busiest), which is the error this example catches. The per-project counts (3 + 1 and 1 + 1) add up to the matched counts, so the report says they reconcile. The output names no project.

## How to read it

On day one, one project carries three quarters of the matched merges, so a change in that day's rate came mostly from it. On day two the two projects split evenly. Work from a project seen on one day only cannot explain a change between the days, so it stays outside the share.

## A real run

Replace `input.json` with your own saved repository observations (the `compare-windows.mjs` input format) and the actual release instant. Keep them local; do not publish worker logs.

```sh
node scripts/lean/release-contribution.mjs <your input.json>
```
