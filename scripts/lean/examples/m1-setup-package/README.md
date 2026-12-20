# M1 example: checking a chosen package's licence versus researching a costly open choice

A synthetic, offline example for `scripts/lean/trigger-pairs.mjs` (#3337, slice 4). It checks that a smaller skill
list still sends each request to the right skill: `dependencies` for a licence check on a package already picked,
`research` for an expensive technical choice nobody has settled. No live data, no network and no model calls.

## Files

- `prompts.json`: four original requests, each with a stable ID. No answers in it.
- `key.json`: the answer key, kept apart: the expected skill for each ID and a one-line reason.
- `sheet-blank.json`: the choice sheet for both hosts (`claude` and `codex`), four rows each, `chosen` left empty.
- `sheet-before.json`, `sheet-after.json`: two completed synthetic sheets (see "The case").
- `score.mjs`: adds the key's expected skill to each sheet row by ID, then runs the real `trigger-pairs.mjs`.
- `expected.txt`, `expected-blank.txt`: the worked results.

| ID | Expected | Why |
|---|---|---|
| `m1-pkg-01` | `dependencies` | The package is already picked; only its licence needs a check. |
| `m1-pkg-02` | `research` | An open choice that shapes the app and costs a migration to undo. |
| `m1-pkg-03` | `dependencies` | A licence question about a chosen package and what it pulls in. |
| `m1-pkg-04` | `research` | An unresolved, costly technical question: is it possible at all. |

## Run it

From the repository root:

```sh
node scripts/lean/examples/m1-setup-package/score.mjs scripts/lean/examples/m1-setup-package/sheet-before.json scripts/lean/examples/m1-setup-package/sheet-after.json
```

Add `--json` before the paths for the same counts as JSON. Compare the output with `expected.txt`.

Blank sheets, nothing observed yet:

```sh
node scripts/lean/examples/m1-setup-package/score.mjs scripts/lean/examples/m1-setup-package/sheet-blank.json scripts/lean/examples/m1-setup-package/sheet-blank.json
```

Compare with `expected-blank.txt`.

## The case

`sheet-before.json` records the full skill list: all four requests go to the expected skill on both hosts. In
`sheet-after.json`, the shorter list, one synthetic choice moves to its neighbour on one host only: `m1-pkg-04` on
`codex` goes to `dependencies` instead of `research`. The same case on `claude` is untouched.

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
- **1 changed:** `m1-pkg-04` on `codex` only.
- **Blank sheets: 8 unavailable, 0 measured.** An empty `chosen` is not a choice, and `score.mjs` never fills one in.

## Use it on a real run

1. Copy `sheet-blank.json` twice: one for the full skill list, one for the shorter one.
2. On each host, give each prompt from `prompts.json` to a fresh session with that skill list, and write the skill it
   picked in `chosen` on that host's row. Leave a row empty if you didn't observe it.
3. Run `score.mjs` on the two sheets. The output holds counts only: no IDs, hosts or prompt text.
