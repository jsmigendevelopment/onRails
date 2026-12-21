# M1 sample: a change that first reached main the following day

A synthetic, offline example for `scripts/lean/stable-window.mjs` (#3977, slice 1). This is not a measured run. No
real repository, pull request, merge or promotion is in `input.json`, and the command reads only that local file: no
network, no logs. All times are UTC.

## The question

PR 1 merges into aimain five minutes before the day's cut, and the promotion that carries it to main succeeds ten
minutes after the cut. Which day does it count on: the day it was integrated, or the day it was delivered?

## Run it

From the repository root:

```sh
node scripts/lean/stable-window.mjs scripts/lean/examples/m1-sample-cutover/input.json
```

Add `--json` before the path for the same counts as JSON. `expected.txt` holds the exact plain-text result.

## The case

The cut (`release`) is `2026-12-02T00:00:00Z`, so **before** is `2026-12-01T00:00:00Z` to `2026-12-02T00:00:00Z` and
**after** is `2026-12-02T00:00:00Z` to `2026-12-03T00:00:00Z`. Each window includes its start and excludes its end.
One repository is observed for both days:

| Event | At | Window |
|---|---|---|
| PR 1 merged into aimain | `2026-12-01T23:55:00Z`, five minutes before the cut | before |
| Promotion carrying PR 1 to main succeeded | `2026-12-02T00:10:00Z`, ten minutes after the cut | after |

## Worked result

```text
promotions to stable: 1 succeeded, 0 failed
before: integrations 1, deliveries 0
after: integrations 0, deliveries 1
distinct PRs 1: same day 0, crossed release 1, delivered later 0, pending 0, unmeasured 0, merged earlier 0
integrations reconcile with release-days.mjs
```

How to read it:

- **before: integrations 1, deliveries 0**: the merge counts on the day it happened, but nothing reached main that day.
- **after: integrations 0, deliveries 1**: the change first reached main on the following day, so its delivery
  counts there, dated by the successful promotion, not by the merge.
- **crossed release 1**: the one PR is integrated before the cut and delivered after it. It is counted once overall.
- **integrations reconcile**: the integration counts equal the merges `release-days.mjs` reports for the same input.

If delivery were dated by the PR's merge time, the result would wrongly read `before: integrations 1, deliveries 1`,
`after: integrations 0, deliveries 0` and `same day 1`.

## What this example doesn't show

- It proves only how the command counts this synthetic input. It is no evidence about any real day's deliveries.
- One PR is far too small a sample to describe a trend. A real comparison needs real observations from both days.
