# M1 example: one matching citation, one missing, nothing from the peer

A synthetic, offline example for `scripts/lean/decision-citations.mjs` (#3341, slice 4). No live data and no
network: the command reads one local JSON file.

## Run it

From the repository root:

```sh
node scripts/lean/decision-citations.mjs scripts/lean/examples/m1-scope-cite/records.json
```

Add `--json` before the path for the same counts as JSON. Compare the output with `expected.txt` in this folder.

## The case

`records.json` holds two synthetic pull requests in the `after` window:

1. **The change** edits two decision files, `9341-1` and `9341-2`, and one script. Its body cites only `9341-1`.
2. **The peer** edits no decision file. Its body does cite `9341-2`, the change's uncited file.

## Expected result

```
decision citations: 1 eligible PRs: 1 matching, 1 missing, 0 unknown citations; 1 PRs changed no decision file
  before: unmeasured
  after: 1 eligible PRs: 1 matching, 1 missing, 0 unknown citations
  (unknown: the record doesn't hold the PR body; it is not observed)
```

How to read it:

- **1 eligible:** only the change edits a decision file, so only it is counted.
- **1 matching:** its body cites `9341-1`, one of the files it changes.
- **1 missing:** it changes `9341-2` but its own body never cites it.
- **1 changed no decision file:** the peer is skipped. Its cite of `9341-2` is not credited to the change, so it
  turns nothing from missing into matching. Remove the peer and every count but this one stays the same.
- **before: unmeasured:** no record is in the `before` window.
- **0 unknown:** both bodies are present. A `"body": null` would count each of that PR's decision files as unknown.

## Use it on a real run

Replace `records.json` with your own file of the same shape, built locally from merged pull requests:

```json
{ "records": [ { "window": "before" | "after", "changed": ["path", "..."], "body": "PR description" | null } ] }
```

- `changed`: the PR's changed file paths. Only `docs/decisions/<issue>-<n>.md` files count.
- `body`: the PR description, or `null` when you don't have it.
- `window`: optional; `before` or `after` to split the counts.

The output holds counts only: no ids, paths or body text, so it can be shared without publishing logs.
