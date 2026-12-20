# M1 example: credit only the verdict at the current head

A synthetic, offline example for `scripts/lean/specialist-coverage.mjs` (#3342, slice 3). No live data and no
network: the command reads one local JSON file.

## Run it

From the repository root:

```sh
node scripts/lean/specialist-coverage.mjs scripts/lean/examples/m1-delivery-lane/prs.json
```

Add `--json` before the path for the same counts as JSON. Compare the output with `expected.txt` in this folder.

## The case

`prs.json` holds two synthetic `lane:risky` pull requests in the `after` window. Each has one security verdict:

1. **#9342** has its head at `2222…`. Its verdict line is `Security review: approve @ 2222…`: the current head.
2. **#9343** has its head at `4444…`. Its only verdict line names `3333…`, a previous head. A push after the
   review moved the head, so that verdict no longer covers what would merge.

## Expected result

```
changes 2, not risky 0, risky 2, covered 1, stale 1, none 0
coverage: 1 of 2 risky changes have a security verdict at their current head
before: unmeasured
after: risky 2, covered 1, stale 1, none 0
stale verdict only: #9343
```

How to read it:

- **risky 2:** both changes carry `lane:risky`, so both are in the denominator.
- **covered 1:** only #9342's verdict names its full current head, so only it is credited.
- **stale 1:** #9343 has a verdict, but at another sha. It is listed under `stale verdict only` and is never
  counted as covered. Having a verdict is not enough; it must be at the head.
- **none 0:** neither change is missing a verdict line altogether.
- **coverage: 1 of 2:** the delivery figure. Count only verdicts at the current head.
- **before: unmeasured:** no risky change is in the `before` window. That is reported as unmeasured, never as zero.

## Use it on a real run

Replace `prs.json` with your own file of the same shape, built locally from the pull requests you want to measure:

```json
{ "prs": [ { "number": 12, "head": "<full 40-hex head sha>", "labels": ["lane:risky"], "window": "before" | "after",
             "comments": [ { "body": "Security review: approve @ <40-hex sha>\n..." } ] } ] }
```

- `number`: the PR number. Supply each PR once.
- `head`: the PR's current full head sha, lowercase.
- `labels`: the PR's labels. Only `lane:risky` changes are counted; the rest show as `not risky`.
- `comments`: the PR's comment bodies. Only a first line of `Security review: approve @ <sha>` or
  `Security review: request changes @ <sha>` is read; no body text is printed.
- `window`: optional; `before` or `after` to split the counts.

The output holds counts and PR numbers only, so it can be shared without publishing worker logs.
