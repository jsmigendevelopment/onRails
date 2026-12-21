# M1 example: an explicit skip next to a missing trial

**Synthetic.** These are invented inputs for #4001 slice 1 (AC-12211139018-1). They are not a measured day, not trigger evidence and not an M1 result.

The case: a saved trigger evaluation has three cases. Two completed: one chose the expected skill, and one chose no skill at all. The third timed out, so it never got to choose. `scripts/lean/trigger-skips.mjs` scores the two completed cases and keeps the timeout out of that pair, so a run that never finished is not counted as a missed selection.

## Run it

From the repository root, offline:

```sh
node scripts/lean/trigger-skips.mjs scripts/lean/examples/m1-try-trigger-skips/input.json
```

Compare the output with `expected.md` in this folder. Add `--json` before the file for the machine-readable form.

## Inputs

`input.json` holds three case records. Skill names are checked against the folders under `.agents/skills` (the default `--skills` dir); `build`, `coordinate` and `qa` are all kit skills.

| Case | Outcome | Expected | Chosen |
|---|---|---|---|
| case-1 | completed | build | build |
| case-2 | completed | coordinate | `null` (no skill chosen) |
| case-3 | timeout | qa | not recorded |

## Worked answer

| Step | Cases | Result |
|---|---|---|
| Not completed (case-3: timeout) | 1 | unavailable, not scored |
| Missing evidence | 0 | unavailable, not scored |
| Unavailable | 1 + 0 = 1 | outside the measured pair |
| Measured (completed with evidence) | 3 − 1 = 2 | case-1, case-2 |
| Matching (chose the expected skill) | 1 | case-1, 1 of 2 |
| Missed (completed, `chosen: null`) | 1 | case-2, 1 of 2 |
| Routed elsewhere, unknown | 0, 0 | |

Matching + missed + elsewhere + unknown = 1 + 1 + 0 + 0 = 2, the measured count. Measured + unavailable = 2 + 1 = 3, every case in the file.

## How to read it

`chosen: null` on a completed run is an explicit skip: the model ran and picked nothing. A timeout records nothing about the choice, so it is unavailable. Scoring it as a miss would report 2 missed of 3 instead of 1 of 2, and blame a shorter skill for a trial that never happened.

## A real run

Replace `input.json` with your own saved evaluation results (one record per case with `id`, `outcome`, `expected` and `chosen`). Keep them local; do not publish prompts or logs.

```sh
node scripts/lean/trigger-skips.mjs <your results.json>
```
