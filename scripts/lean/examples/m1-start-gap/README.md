# M1 start: two targets either side of the limit

A synthetic, offline example for #3310, slice 1. One target loads exactly 8,958 bytes before the first user turn, the M1 limit in `docs/lean-core.md`. Its peer loads 8,960. `m1-remaining.mjs` shows zero bytes remaining to cut for the first and two for the second. No real install, no network, no model call.

## Run it

From the repository root:

```sh
node scripts/lean/m1-remaining.mjs scripts/lean/examples/m1-start-gap/report.json
```

The output should match `expected.txt` in this folder:

```text
 current     limit    to cut  result     target
    8958      8958         0  PASS       claude-code
    8960      8958         2  FAIL       codex

1 of 2 targets pass.
```

Add `--json` before the file for the same result as data. The command exits 0: both targets are present with valid counts, whether they pass or not.

## Inputs

| File | What it is |
|---|---|
| `report.json` | A stand-in `context-size.mjs --json` report for both targets. `claude-code`: 6,000 bytes of instructions, 2,500 of skill listings, 458 of hook output, 8,958 in all. `codex`: 6,002, 2,500 and 458, 8,960 in all. |
| `expected.txt` | The worked result of the command above. |

The byte counts are made up. No real file was measured.

## Expected counts

| Target | Current | Limit | To cut | Result | Why |
|---|---:|---:|---:|---|---|
| claude-code | 8958 | 8958 | 0 | PASS | Exactly at the limit. The limit is inclusive, so nothing is left to cut. |
| codex | 8960 | 8958 | 2 | FAIL | Two bytes over: 8960 minus 8958. |

## How to read it

- To cut is current minus the limit, and never below zero. A target under the limit shows 0, not a negative number.
- A target at the limit passes. One byte over fails.
- The two targets are judged separately. One passing doesn't carry the other: M1 needs both at or under 8,958.
- These are UTF-8 byte counts, not billed tokens.

## Substitute your own inputs

For a real run, measure the installed targets and pipe the report straight in:

```sh
node scripts/lean/context-size.mjs --json | node scripts/lean/m1-remaining.mjs
```

Or save it first and pass the file in place of `report.json`. A real report lists the same two targets, `claude-code` and `codex`. Keep it local; it holds only target names, component names, source paths and byte counts.
