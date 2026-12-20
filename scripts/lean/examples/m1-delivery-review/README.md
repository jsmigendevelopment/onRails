# Example: keep a recorded verdict and a review without a verdict apart

A synthetic demonstration for issue #3342, slice 4 (AC-3342-4). It is not an observed release result.

A saved review sample holds two review requests on one demo project. The reviewer answered the first with a verdict line at the exact head asked about. The reviewer answered the second with a friendly comment that has no verdict line. The observed totals must show one covered request and one with no verdict, not two covered and not one dropped. The count reads the saved file only: no network, no logs.

## Run it

From the repository root:

```sh
node scripts/lean/observed-reviews.mjs scripts/lean/examples/m1-delivery-review/sample.json
```

Add `--json` before the file for machine-readable output.

## Worked result

```
requests 2, unavailable 0, measured 2, covered 1 of 2
stale 0, untimely 0, not independent 0, none 1
```

- **Measured 2:** both requests carry every field, so both are measured. Neither is unavailable.
- **Covered 1:** request 0 (PR 101). Its reviewer, who is not the builder, posted an unedited `Code review: approve @ <sha>` at that exact head, two hours after the request.
- **None 1:** request 1 (PR 102). The reviewer commented within the day, but the comment has no `Code review: ... @ <sha>` first line, so it records no verdict.
- **Stale, untimely, not independent 0:** no verdict sits at another head, none falls outside the day, and no reviewer is the builder.

If you counted every review comment as a verdict, you would get covered 2 of 2. If you dropped the comment without a verdict, you would get covered 1 of 1. The correct answer keeps both outcomes: covered 1 and none 1, of 2 measured.

## Use your own data

Replace `sample.json` with your own file in the same shape:

- `requests[]`: one entry per review request, with `project` (`owner/name`), `pr`, the full 40-character `sha` asked about, `requestedAt` in ISO UTC, and the `builder` and `reviewer` logins.
- `verdicts[]`: the review comments saved for those PRs, with `project`, `pr`, `author`, `createdAt` and `updatedAt` in ISO UTC, and the comment `body`. Include comments without a verdict line too: they count as none, never as covered.
- Leave out `verdicts` entirely only when you have no saved comments: every request is then unavailable, not none.

The output holds counts and request positions only: no logins, shas or bodies.
