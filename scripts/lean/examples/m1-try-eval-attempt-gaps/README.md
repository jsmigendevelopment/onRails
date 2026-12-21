# M1 example: a planned repeat that never ran

**Synthetic.** These are invented inputs for #4001 slice 3 (AC-12211139018-3). They are not a measured eval, not release evidence and not an M1 result.

The case: one scenario, `synthetic-build-trigger`, is planned with 4 repeats on both sides. Before the shorter instruction, all 4 repeats ran both arms to `ok`. After it, the results file holds only 3 runs: one complete pair, one run where only the `with` arm succeeded (the `without` arm timed out), and one run where both arms failed. The fourth planned repeat has no record at all. `scripts/lean/eval-attempt-gaps.mjs` reports it as absent, not as a failed pair.

## Run it

From the repository root, offline:

```sh
node scripts/lean/eval-attempt-gaps.mjs scripts/lean/examples/m1-try-eval-attempt-gaps/before.json scripts/lean/examples/m1-try-eval-attempt-gaps/after.json
```

Compare the output with `expected.md` in this folder. Add `--json` before the files for the machine-readable form.

## Inputs

Both files use the `{ runs }` format `evals/run.mjs` appends to. Only each arm's `status` decides the group.

| File | Planned | Recorded runs (`with` / `without`) |
|---|---|---|
| `before.json` | 4 | ok/ok, ok/ok, ok/ok, ok/ok |
| `after.json` | 4 | ok/ok, ok/timeout, failed/failed |

## Worked answer

| Side | Planned | Recorded | Complete | Single arm | Unsuccessful | Absent |
|---|---|---|---|---|---|---|
| before | 4 | 4 | 4 | 0 | 0 | 4 - 4 = 0 |
| after | 4 | 3 | 1 | 1 | 1 | 4 - 3 = 1 |

After: recorded 1 + 1 + 1 = 3, so absent = planned 4 - recorded 3 = 1. Complete pairs = min(before complete 4, after complete 1) = 1. The scenario has gaps, so `with gaps 1`.

## How to read it

An absent repeat is not a failure: it has no verdict, and the report does not invent one. Only the unsuccessful run is a recorded failure. Before reading the after side as "1 of 4 passed", count what was actually measured: 3 runs, one in each group, and 1 repeat missing. Rerun the missing repeat before citing the eval as evidence.

## A real run

Replace the two files with your own saved eval results. Keep them local.

```sh
node scripts/lean/eval-attempt-gaps.mjs <before results.json> <after results.json>
```
