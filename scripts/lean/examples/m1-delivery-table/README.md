# M1 example: one documented failure, one absent run

A synthetic, offline example for `scripts/lean/manual-coverage.mjs` (#3342, slice 2). No live data and no
network: the command reads two local Markdown reports.

## Run it

From the repository root:

```sh
node scripts/lean/manual-coverage.mjs --after scripts/lean/examples/m1-delivery-table/failed-report.md --after scripts/lean/examples/m1-delivery-table/prose-claim.md
```

Add `--json` first for the same counts as JSON. Compare the output with `expected.txt` in this folder.

## The case

Both reports are in the `after` window:

1. **`failed-report.md`** is a filled report table (`Input | Expected | Actual | Result`). One row passes and one
   row records a failed check.
2. **`prose-claim.md`** has no table. It only says in prose that the check passed.

## Expected result

```
before: unmeasured
after: reports 2, documented runs 1 (pass 0, fail 1, unknown 0), no documented run 1
```

How to read it:

- **reports 2:** both files were read.
- **documented runs 1 (fail 1):** only the filled table counts as a run. One failed row makes the whole run a
  failure, even though another row passed.
- **pass 0:** the prose claim says "passed", but it is never credited as a pass.
- **no documented run 1:** the prose claim is an absent run, not a pass and not a failure.
- **before: unmeasured:** no report was given for the `before` window.

## Use it on a real run

Replace the two files with your own manual-check reports, saved locally as Markdown:

- Pass each report from before the change with `--before <report.md>` and each one from after with
  `--after <report.md>`. Repeat the flag once per file.
- A report counts as a documented run only when it has a table with `Input`, `Expected`, `Actual` and `Result`
  columns and a row with all four cells filled in.

The output holds counts only: no paths or report text, so it can be shared without publishing logs.
