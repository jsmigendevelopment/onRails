# M1 example: an intermittent failure under a passing verdict

**Synthetic.** These are invented inputs for #4001 slice 4 (AC-12211139018-4). They are not a measured day, not an eval run and not an M1 result.

The case: one eval scenario runs three repeats on each revision. Before, all three repeats pass. After, repeat 2 fails and the other two pass. The harness saved an overall verdict of `pass` both times, because one passing repeat is enough for pass@k. `scripts/lean/eval-repeat-delta.mjs` counts the repeats itself, names the failed one and keeps the saved verdict as it was.

## Run it

From the repository root, offline:

```sh
node scripts/lean/eval-repeat-delta.mjs scripts/lean/examples/m1-try-eval-repeat-delta/before.json scripts/lean/examples/m1-try-eval-repeat-delta/after.json
```

Compare the output with `expected.md` in this folder. Add `--json` before the files for the machine-readable form.

## Inputs

`before.json` and `after.json` are eval results files in the `{ runs }` format `evals/run.mjs` writes. Each holds one scenario, `synthetic-build-picks-issue`.

| Revision | Repeat 1 | Repeat 2 | Repeat 3 | Saved verdict | passAtK | passAllK | passes |
|---|---|---|---|---|---|---|---|
| before | pass | pass | pass | pass | true | true | 3/3 |
| after | pass | **fail** | pass | pass | true | false | 2/3 |

## Worked answer

A repeat succeeds when its own verdict is not `fail`.

| Revision | Successes | Repeats | Rate | Failed repeats |
|---|---|---|---|---|
| before | 3 | 3 | 3 / 3 = 1 | none |
| after | 2 | 3 | 2 / 3 | 2 |

The tool compares the rates without division: 2 × 3 = 6 is less than 3 × 3 = 9, so the rate fell. Before was fully clean, so the change is `consistency lost`. The after verdict is still `pass`, so the scenario is flagged `CONCEALED`. The summary reads 1 compared, 1 less consistent, 1 concealed, 0 more consistent.

## How to read it

A passing verdict on both sides does not mean nothing changed. Reading only the saved verdicts, this scenario looks the same. The repeat counts show that it now fails one time in three. The saved verdict, passAtK, passAllK and passes are printed as the harness wrote them, never recomputed.

## A real run

Replace the two files with your own saved eval results, one per revision. Keep them local.

```sh
node scripts/lean/eval-repeat-delta.mjs evals/results/<before>.json evals/results/<after>.json
```
