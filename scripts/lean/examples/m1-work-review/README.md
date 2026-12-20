# M1 example: assess a branch, or apply the accepted fix

A synthetic, offline example for `scripts/lean/trigger-pairs.mjs` (#3336, slice 3). It checks whether a shorter
skill list still tells `pr-review` (independently assess someone else's branch) apart from `build` (apply a fix that
is already agreed). No model calls, no live data and no network: the command reads two local JSON files.

## Run it

From the repository root:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-work-review/before.json scripts/lean/examples/m1-work-review/after.json
```

Add `--json` before the paths for the same counts as JSON. Compare the output with `expected.txt` in this folder.

## The files

- `prompts.md`: the four requests, each with a stable ID (`wr-01` to `wr-04`). This is all a host is shown.
- `answer-key.json`: the skill each request should pick and a one-line reason. Two go to `pr-review`, two to
  `build`, matching the skills' own descriptions. Keep it away from the host.
- `blank-sheet.json`: an empty choice sheet, one row per case on each host (`claude` and `codex`), eight rows. Each
  row carries its `expected` skill for the scorer; `chosen` stays empty until a host actually picks.
- `before.json`, `after.json`: two synthetic completed sheets. `before` has every case right on both hosts. `after`
  is the same, except `wr-03` on `codex` picks `build`, its neighbour, instead of `pr-review`.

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

- **8 measured:** four cases on two hosts. Each host is paired with itself only, so `claude` and `codex` stay apart.
- **7 retained:** right before and still right after.
- **1 changed:** `wr-03` on `codex` was right before and went to `build` after. Its `claude` row is still retained.

Score the blank sheet against itself and nothing is measured, because no choice was recorded:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-work-review/blank-sheet.json scripts/lean/examples/m1-work-review/blank-sheet.json
```

It ends with `Unavailable (no recorded choice on both sides): 8`; the full output is `expected-blank.txt`. A missing
choice is never filled in or guessed.

## Use it on a real change

1. Copy `blank-sheet.json` twice, as your before and after sheets.
2. With the current skill list, show each host every request in `prompts.md` and write the skill it picks into
   `chosen` on the before sheet. Repeat with the shortened list for the after sheet.
3. Run the command above on your two sheets.

The output holds counts only: no case IDs, hosts, prompt text or skill names, so it can be shared without publishing
worker logs. Leave a row's `chosen` empty when you didn't observe it: it counts as unavailable, not as a miss.
