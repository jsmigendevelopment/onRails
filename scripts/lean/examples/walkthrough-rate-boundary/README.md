# M1 walkthrough: a merge on the release boundary

A synthetic, offline example for `scripts/lean/compare-windows.mjs` and `scripts/lean/matched-days.mjs` (#3309,
slice 1). This is not a measured run. No real repository, pull request or merge is in `input.json`, and the commands
read only that local file: no network, no logs.

## The question

The release lands at `2026-12-02T00:00:00Z`. Which side of the comparison does a merge at that instant count on, and
what merges-per-hour rate does each 24-hour window get?

## Run it

From the repository root:

```sh
node scripts/lean/compare-windows.mjs scripts/lean/examples/walkthrough-rate-boundary/input.json
node scripts/lean/matched-days.mjs scripts/lean/examples/walkthrough-rate-boundary/input.json
```

Add `--json` before the path for the same counts as JSON.

## The case

One repository, observed for both full UTC days, `2026-12-01T00:00:00Z` to `2026-12-03T00:00:00Z`:

| PR | Merged at | Window |
|---|---|---|
| 1 | `2026-12-01T23:59:59Z`, one second before the release | before |
| 2 | `2026-12-02T00:00:00Z`, exactly at the release | after |
| 3 | `2026-12-02T00:00:01Z`, one second after the release | after |

- **before** is `2026-12-01T00:00:00Z` to `2026-12-02T00:00:00Z`.
- **after** is `2026-12-02T00:00:00Z` to `2026-12-03T00:00:00Z`.

Each window is `[start, end)`: it includes its start and excludes its end. So PR 2, merged exactly at the release,
is outside `before` and is the first merge of `after`. No PR has fix rounds.

## Worked result

`compare-windows.mjs`:

```text
before: merges 1, merges/hour 0.042, fix rounds 0, fix rounds/merged PR 0
  coverage: complete (1 repositories)
after: merges 2, merges/hour 0.083, fix rounds 0, fix rounds/merged PR 0
  coverage: complete (1 repositories)
difference (after - before): merges +1, merges/hour +0.041, fix rounds/merged PR 0
```

`matched-days.mjs` prints the same report first, then:

```text
matched comparison: 1 of 1 repositories cover both days
  before: merges 1, merges/hour 0.042, fix rounds 0, fix rounds/merged PR 0
    coverage: complete (1 repositories)
  after: merges 2, merges/hour 0.083, fix rounds 0, fix rounds/merged PR 0
    coverage: complete (1 repositories)
  difference (after - before): merges +1, merges/hour +0.041, fix rounds/merged PR 0
```

## Which output answers the question

- **`before: merges 1`** and **`after: merges 2`** answer where the boundary merge counts: PR 2 is in `after`.
- **`merges/hour`** is merges divided by 24, rounded to three decimals: 1 / 24 = 0.042 and 2 / 24 = 0.083.
- **`difference ... merges/hour +0.041`** is taken from the two rounded rates (0.083 - 0.042), so it reads 0.041,
  not the unrounded 1 / 24 = 0.0417. Use `merges +1` when the exact change matters.
- **`coverage: complete`** in both windows means the repository was observed for the whole of each day.
- **`matched comparison: 1 of 1`** shows `matched-days.mjs` agrees: on a fully observed repository the matched
  counts and rates equal the full ones.

## What this example doesn't show

- It proves only how these two commands count this synthetic input. It is no evidence that any real rule change
  raised or lowered merges per hour.
- One merge more on one day is far too small a sample to call a trend. A real comparison needs real observations
  from both windows.
- The release instant here is chosen to sit on the window boundary. A real comparison must set the windows from the
  actual release time; these commands don't find it.
