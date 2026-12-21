# M1 example: a lost win when the comparison run catches up

**Synthetic.** These are invented inputs for #4001 slice 5 (AC-12211139018-5). They are not a measured eval run, not release evidence and not an M1 result.

The case: one scenario, `synthetic-build`, has two checks. In both samples the kit (the `with` arm) passes both checks. The comparison run (the `without` arm) fails both checks in the first sample, then passes `runs-tests` in the second. `runs-tests` was a win and is now a tie. `scripts/lean/eval-control-delta.mjs` attributes the lost win to the comparison run catching up, not to a kit failure, because the kit stayed green.

## Run it

From the repository root, offline:

```sh
node scripts/lean/eval-control-delta.mjs scripts/lean/examples/m1-try-eval-control-delta/before.json scripts/lean/examples/m1-try-eval-control-delta/after.json
```

Compare the output with `expected.md` in this folder. Add `--json` before the files for the machine-readable form.

## Inputs

| File | What it stands for |
|---|---|
| `before.json` | The first sample: a saved `evals/run.mjs` results file with one run of `synthetic-build`. |
| `after.json` | The second sample: the same scenario at a later revision. |

| Check | Kit before | Comparison before | Kit after | Comparison after |
|---|---|---|---|---|
| `opens-pr` | pass | fail | pass | fail |
| `runs-tests` | pass | fail | pass | pass |

Both arms are `ok` in both files and every check is on both arms, so no pair is excluded.

## Worked answer

A pair is a win when the kit passes and the comparison fails, a loss the other way round, and a tie otherwise.

| Check | Before | After | Win rate | Kit pass rate | Comparison pass rate | Change |
|---|---|---|---|---|---|---|
| `opens-pr` | win | win | 1/1 -> 1/1 | 1/1 -> 1/1 | 0/1 -> 0/1 | unchanged |
| `runs-tests` | win | tie | 1/1 -> 0/1 | 1/1 -> 1/1 | 0/1 -> 1/1 | win lost |

For `runs-tests` the comparison pass rate rose (0/1 -> 1/1), so the cause is `control caught up`. The kit pass rate did not fall (1/1 -> 1/1), so `kit newly failing` does not apply. The summary line reads `2 check(s) compared · 1 win(s) lost or shrank (1 control caught up, 0 kit newly failing) · 0 gained`.

## How to read it

A win that turns into a tie is not always a regression in the kit. Here the kit passed `runs-tests` both times; only the comparison run improved. Read the cause before treating a lost win as a kit failure.

## A real run

Replace the two files with your own saved results from `evals/run.mjs`, one per revision. Keep them local; do not publish worker logs.

```sh
node scripts/lean/eval-control-delta.mjs evals/results/<before>.json evals/results/<after>.json
```
