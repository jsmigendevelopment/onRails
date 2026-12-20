# M1 example: proposing a separate product versus extending an existing one

A synthetic, offline example for `scripts/lean/trigger-pairs.mjs` (#3311, slice 3). It checks that a shorter skill
list still sends each request to the right skill: `idea` when the person wants a separate product of its own, `new` when they want to change or add to the product they already have. No live data, no network and no model calls.

## Files

- `prompts.json`: four original requests, each with a stable ID. No answers in it.
- `key.json`: the answer key, kept apart: the expected skill for each ID and a one-line reason.
- `sheet-blank.json`: the choice sheet for both hosts (`claude` and `codex`), four rows each, `chosen` left empty.
- `sheet-before.json`, `sheet-after.json`: two completed synthetic sheets (see "The case").
- `score.mjs`: adds the key's expected skill to each sheet row by ID, then runs the real `trigger-pairs.mjs`.
- `expected.txt`, `expected-blank.txt`: the worked results.

| ID | Expected | Why |
|---|---|---|
| `m1-chg-01` | `idea` | A separate product, not part of the existing app. |
| `m1-chg-02` | `new` | A feature for the product that already exists. |
| `m1-chg-03` | `idea` | The person rules out the current product: a new app. |
| `m1-chg-04` | `new` | A fix to the existing product. |

## Run it

From the repository root:

```sh
node scripts/lean/examples/m1-first-change/score.mjs scripts/lean/examples/m1-first-change/sheet-before.json scripts/lean/examples/m1-first-change/sheet-after.json
```

Add `--json` before the paths for the same counts as JSON. Compare the output with `expected.txt`.

Blank sheets, nothing observed yet:

```sh
node scripts/lean/examples/m1-first-change/score.mjs scripts/lean/examples/m1-first-change/sheet-blank.json scripts/lean/examples/m1-first-change/sheet-blank.json
```

Compare with `expected-blank.txt`.

## The case

`sheet-before.json` records the full skill list: all four requests go to the expected skill on both hosts. In
`sheet-after.json`, the shorter list, one synthetic choice moves to its neighbour on one host only: `m1-chg-01` on
`codex` goes to `new` instead of `idea`. The same case on `claude` is untouched.

## Expected result

```
Retained: 7
Changed: 1
Unknown name (not a kit skill): 0
Unavailable (no recorded choice on both sides): 0
```

How to read it:

- **8 measured:** four cases on each of two hosts. Each host is its own pair, so the hosts are never merged.
- **7 retained:** expected before and after.
- **1 changed:** `m1-chg-01` on `codex` only.
- **Blank sheets: 8 unavailable, 0 measured.** An empty `chosen` is not a choice, and `score.mjs` never fills one in.

These are synthetic demonstrations of the measurement, not observed release results.

## Use it on a real run

1. Copy `sheet-blank.json` twice: one for the full skill list, one for the shorter one.
2. On each host, give each prompt from `prompts.json` to a fresh session with that skill list, and write the skill it
   picked in `chosen` on that host's row. Leave a row empty if you didn't observe it.
3. Run `score.mjs` on the two sheets. The output holds counts only: no IDs, hosts or prompt text.
