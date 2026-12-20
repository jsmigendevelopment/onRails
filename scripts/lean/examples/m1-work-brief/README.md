# M1 example: filing tickets from agreed steps versus dispatching filed tickets

A synthetic, offline example for `scripts/lean/trigger-pairs.mjs` (#3336, slice 4). It checks whether a Lean core
change still sends each request to the right skill: `issues` (turn a plan or feedback into tickets) or `coordinate`
(start the build loop on tickets that already exist). No model calls, no live data and no network: the command reads
two local JSON sheets.

## Run it

From the repository root:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-work-brief/worked/before.json scripts/lean/examples/m1-work-brief/worked/after.json
```

Add `--json` before the paths for the same counts as JSON. Compare the output with `expected.txt` in this folder.

## What's here

- `prompts.md`: the four requests, each with a stable ID (`wb-01` to `wb-04`). No answers.
- `key.json`: the answer key, kept apart from the prompts. Each ID has its expected skill and a one-line reason.
- `sheets/blank.json`: the blank choice sheet, one row per case and host (`claude` and `codex`, eight rows).
  `chosen` is `null` everywhere: nothing is recorded yet.
- `worked/before.json` and `worked/after.json`: two completed synthetic sheets, before and after a change.
- `expected.txt` and `expected-blank.txt`: the worked results.

## The case

Both sheets pick the expected skill for all four cases on both hosts, except one row: in `after.json`, `wb-02` on
`codex` picks `coordinate`, the neighbouring skill, instead of `issues`. The same case on `claude` is unchanged.

## Expected result

```
Trigger pairs from 8 measured cases (0 unavailable, not scored).

| Before | After | Cases |
|---|---|---|
| expected skill | expected skill (retained) | 7 |
| expected skill | another skill (changed) | 1 |
| another skill | expected skill (gained) | 0 |
| another skill | another skill (still missed) | 0 |

Retained: 7
Changed: 1
Unknown name (not a kit skill): 0
Unavailable (no recorded choice on both sides): 0
```

How to read it:

- **8 measured:** four cases on two hosts. Each host is paired with itself only, so the hosts never merge into four.
- **7 retained:** every row but one picks the expected skill on both sheets.
- **1 changed:** `wb-02` on `codex` picked the expected skill before and the neighbour after.

## Blank sheets

Score the blank sheet against itself:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-work-brief/sheets/blank.json scripts/lean/examples/m1-work-brief/sheets/blank.json
```

It shows `Unavailable (no recorded choice on both sides): 8` and nothing measured (`expected-blank.txt`): a missing
choice is never counted as a match.

## Use it on a real run

1. Copy `sheets/blank.json` twice, once for before the change and once for after.
2. On each host, give each request in `prompts.md` to a fresh session, word for word. Write the skill it picks first
   into `chosen` on that host's row. Leave `chosen` as `null` when the run gives no choice.
3. Score the two sheets with the command above, using your two files.

The output holds counts only: no IDs, hosts, prompt text or skill names, so it can be shared without publishing logs.
