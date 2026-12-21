# M1 example: a misrouted request traced back to its intended skill

**Synthetic.** These are invented inputs for #4001 slice 2 (AC-12211139018-2). They are not a measured day, not release evidence and not an M1 result.

The case: a saved evaluation has four cases. Two cases expect `build` and the run chooses `coordinate`. One case expects `coordinate` and the run chooses `build`. One case expects `build` and gets it. A single error count says "3 wrong", which hides which skill the requests were meant for. `scripts/lean/trigger-confusion.mjs` counts each direction separately.

## Run it

From the repository root, offline:

```sh
node scripts/lean/trigger-confusion.mjs scripts/lean/examples/m1-try-trigger-confusion/results.json
```

Compare the output with `expected.md` in this folder. Add `--json` before the file for the machine-readable form.

## Inputs

`results.json` holds one record per case: an opaque `id`, the `expected` skill and the skill the run `chosen`. Both names are kit skills (folders under `.agents/skills`), so none count as unknown. Every case has a recorded choice, so none is unavailable.

| Case | Expected | Chosen | Outcome |
|---|---|---|---|
| case-1 | build | coordinate | misrouted, build -> coordinate |
| case-2 | build | coordinate | misrouted, build -> coordinate |
| case-3 | coordinate | build | misrouted, coordinate -> build |
| case-4 | build | build | correct |

## Worked answer

| Count | Arithmetic | Result |
|---|---|---|
| Measured cases | 4 recorded choices, 0 unavailable | 4 |
| build -> coordinate | case-1 + case-2 | 2 |
| coordinate -> build | case-3 | 1 |
| Correct selections | case-4 (build) | 1 |
| Check | 2 + 1 + 1 | 4 = measured |

The report lists `build | coordinate | 2` and `coordinate | build | 1` as two rows, then `Correct selections: 1` with `- build: 1`.

## How to read it

The two directions point at different fixes. Two requests meant for `build` went to `coordinate`, so `coordinate`'s description draws in single-issue work, or `build`'s no longer claims it. One request meant for `coordinate` went to `build`, the opposite pull. Adding them into "3 errors" would hide that the larger loss is on the `build` side.

## A real run

Replace `results.json` with your own saved evaluation results in the same format (a JSON array, `{ "cases": [...] }` or JSON Lines). Keep them local; do not publish worker logs or prompt text.

```sh
node scripts/lean/trigger-confusion.mjs <your results.json>
```
