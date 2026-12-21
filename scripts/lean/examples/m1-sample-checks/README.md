# M1 sample: a preview check, a manual exercise or fault diagnosis

A synthetic, offline prompt set for `scripts/lean/trigger-pairs.mjs` (#3976, slice 4). Use it to compare a shorter
description against the current one on the same requests. It checks that three neighbouring skills stay apart:

- `qa`: smoke a preview in a real browser before merge.
- `test-by-hand-as-the-user`: predict a result, try several inputs like a person, compare.
- `diagnose`: trace a wrong result whose cause isn't known.

No live data, no network, no model calls. Every `chosen` value here is **simulated**, not observed.

## Files

- `before.json`, `after.json`: the paired sample, in the format `trigger-pairs.mjs` reads (`{ "cases": [...] }`).
  Each row has a stable `id`, a `host` (`claude` or `codex`), the readable `prompt`, the `expected` skill, the
  `chosen` skill and `"simulated": true`. The report reads only `id`, `host`, `expected` and `chosen`.
- `expected.txt`: the report's output for the two files.

| ID | Expected | What the person asks |
|---|---|---|
| `m1-chk-01` | `qa` | Open a preview, check the main pages load before merge. |
| `m1-chk-02` | `qa` | A quick browser once-over of a branch's preview. |
| `m1-chk-03` | `test-by-hand-as-the-user` | Predict totals, try 1, 12 and 250 items, compare. |
| `m1-chk-04` | `test-by-hand-as-the-user` | Guess each tip result, try several bills, compare. |
| `m1-chk-05` | `diagnose` | An invoice total is wrong and nobody knows why. |
| `m1-chk-06` | `diagnose` | A report total no longer matches its rows. |

No prompt names a skill or uses a slash command.

## Replay it

From the repository root:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-sample-checks/before.json scripts/lean/examples/m1-sample-checks/after.json
```

Add `--json` before the paths for the same counts as JSON. Compare the output with `expected.txt`:

```
Retained: 11
Changed: 1
Unknown name (not a kit skill): 0
Unavailable (no recorded choice on both sides): 0
```

## The case

`before.json` simulates the current descriptions: all six requests go to the expected skill on both hosts. In
`after.json`, one simulated choice regresses: `m1-chk-05` on `codex` goes to `qa` instead of `diagnose`. That is the
failure this sample exists to catch: a wrong total treated as "the page loads, so it's fine". The same case on
`claude` is untouched.

- **12 measured:** six cases on each of two hosts. Each host is its own pair.
- **11 retained, 1 changed:** the one diagnose to qa move.

These are synthetic demonstrations of the measurement, not observed results. Keep them apart from real observations.

## Replace the simulated choices with saved observations

1. Copy `before.json` and `after.json` to a folder outside the repository, one per description set.
2. On each host, give each `prompt` to a fresh session that has that description set, and write the skill it actually
   picked in `chosen`. Set `simulated` to `false` on each row you observed.
3. Leave `chosen` empty on a row you didn't observe. The report counts it as unavailable, never as a match.
4. Run the replay command on your two copies. The output holds counts only: no IDs, hosts or prompt text. Share only
   those aggregate counts.
