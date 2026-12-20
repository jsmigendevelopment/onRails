# M1 example: credit exactly one notice

A synthetic, offline example for `scripts/lean/qa-coverage.mjs` (#3342, slice 1). No live data and no network: the
command reads two local JSON files.

## Run it

From the repository root:

```sh
node scripts/lean/qa-coverage.mjs scripts/lean/examples/m1-delivery-qa/notices.json scripts/lean/examples/m1-delivery-qa/qa.json
```

Add `--json` before the paths for the same counts as JSON. Compare the output with `expected.txt` in this folder.

## The case

`notices.json` holds two synthetic "ready to try" notices for one issue, #9341, both in the `after` window. They refer
to successive revisions of the same change:

1. The first notice is at `aaaa…`, the revision that was first ready to try.
2. The second notice is at `bbbb…`, the next revision, posted after another push.

`qa.json` holds one QA record: `QA: pass @ aaaa…`. It matches only the first notice's revision. Nothing was run
against `bbbb…`.

## Expected result

```
before: unmeasured (no notices)
after: notices 2, with QA proof at their revision 1, without 1 (50%)
no proof: #9341 @ bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb (after): no QA record at this revision
```

How to read it:

- **notices 2:** both notices count in the denominator, even though they are for the same issue.
- **with QA proof at their revision 1:** only the notice at `aaaa…` has a passing run at its own full sha, so exactly
  one notice is credited.
- **without 1:** the pass at `aaaa…` does not carry over to `bbbb…`. A pass at an earlier revision never proves a later
  one; the second notice is listed under `no proof` with the reason.
- **50%:** the delivery figure for the window, 1 of 2 notices.
- **before: unmeasured:** no notice is in the `before` window. That is reported as unmeasured, never as 0%.

## Use it on a real run

Replace the two files with your own of the same shape, built locally from the notices and QA results you want to
measure:

```json
{ "notices": [ { "issue": 12, "sha": "<full 40-hex sha>", "window": "before" | "after" } ] }
```

```json
{ "records": [ "QA: pass @ <full 40-hex sha>", "QA: fail @ <full 40-hex sha>" ] }
```

- `issue`: the issue the "ready to try" notice was posted on. One entry per notice; an issue can have several.
- `sha`: the full, lowercase revision the notice names. A short sha never matches.
- `window`: `before` or `after`, to split the counts.
- `records`: the first line of each QA result, exactly as posted. A pass and a fail at the same sha count as flaky,
  never as a pass.

The output holds counts, issue numbers and shas only, so it can be shared without publishing worker logs.
