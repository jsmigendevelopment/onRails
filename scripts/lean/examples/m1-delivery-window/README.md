# M1 example: one of two before, two of two after, for one rule

A synthetic, offline example for `scripts/lean/compliance-window.mjs` (#3342, slice 5). These are not measured
windows. No live data and no network: the command reads the two local report files in this folder.

## Run it

From the repository root:

```sh
node scripts/lean/compliance-window.mjs scripts/lean/examples/m1-delivery-window/before.md scripts/lean/examples/m1-delivery-window/after.md
```

Add `--json` before the first path for the same counts as JSON.

## The case

Both files are saved usage reports with one rule row, `review-verdict-present`:

- `before.md`: the rule had two eligible cases. It held in one and broke in the other (`| 1 | 1 | 0 |`).
- `after.md`: the rule had two eligible cases again. It held in both (`| 2 | 0 | 0 |`).

## Worked result

```text
review-verdict-present: rose from 50% to 100%
  before: 50% (held 1, broke 1), unknown 0
  after: 100% (held 2, broke 0), unknown 0
```

How to read it:

- **Eligible cases** are held plus broke: 2 in each window. Unknown observations are never eligible. They are shown
  beside the rate and never enter it.
- **before: held 1, broke 1** is one of two, so 50%.
- **after: held 2, broke 0** is two of two, so 100%.
- **rose from 50% to 100%** is the change in rate. Read it with the counts under it: two cases per window is a very
  small sample, and the same 50% would also come from held 2, broke 2. Only the counts tell them apart.
- A window where a rule has no held or broke cases prints `unmeasured`, never 0% or 100%, and the change line says
  there is no comparison.

## Use it on a real run

Replace the two files with your own saved usage reports, made locally before and after the rule change:

```sh
node scripts/lean/usage.mjs --stdout <before-window logs...> > before.md
node scripts/lean/usage.mjs --stdout <after-window logs...> > after.md
```

The logs stay where they are on your machine; only the counts land in the two files.

- Each file needs the `<!-- usage:start -->` ... `<!-- usage:end -->` section that `scripts/lean/usage.mjs` writes,
  with its `### Rules` table. Other text in the file is ignored.
- Rules match by name across the two files. A rule in only one file shows `not in report` on the other side.
- The output holds rule names, counts and rates only: no log lines, ids or paths, so it can be shared without
  publishing worker logs.
