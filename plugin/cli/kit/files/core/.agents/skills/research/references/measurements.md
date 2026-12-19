# Measurements: benchmarks you can rerun

Load this when a dossier rests on numbers you measure yourself: speed, size, cost per request, memory. A number nobody can rerun is an anecdote.

## The store

Run `research-path.mjs` before writing the manifest, runs or summaries, and use paths inside its returned folder. Set `"stores": ["measurements"]` in `provenance.json` (add `"desk"` when the dossier also reads sources). `private` mode: the library schema, `runs/` under the resolved data path, `summaries/` under the store. `repo` mode:

```
docs/research/<topic>/
  runs/<run-id>/manifest.json    written before the data
  runs/<run-id>/results.csv      one row per measurement
  runs/<run-id>/raw/             logs and tool output, as they came
  summaries/<machine>.md         one summary per machine
```

`<run-id>` is `YYYY-MM-DD-<short-name>`, like `2027-01-14-cold-start`.

## The rules

1. **Write and commit the manifest before the first run**, so you can't pick the metric after seeing the numbers. The checker requires `run`, `created`, `question`, `machine`, `command`, `cases` and `metrics`:

   ```json
   {
     "run": "<run-id>",
     "created": "YYYY-MM-DD",
     "question": "the question this run answers",
     "machine": "a short label: os, cpu, memory",
     "command": "the exact command that runs it",
     "cases": ["the cases"],
     "metrics": [{ "name": "the metric", "unit": "ms" }],
     "warmup": 3,
     "iterations": 20,
     "versions": { "tool": "version" }
   }
   ```

2. **Results are a tidy long CSV**, one row per measured value, with exactly these columns:

   ```
   run,machine,case,metric,unit,iteration,phase,value,status
   ```

   `phase` is `warmup` or `measure`. `status` is `ok` or `failed`; a failed row keeps an empty or partial `value`.
3. **Keep every row**, warm-up and failed rows included. Summaries leave them out and say how many there were.
4. **Run folders are append-only.** Never edit or delete a file in `runs/`: a bad run stays, and a new run folder replaces it. Check it: in `repo` mode `node .agents/skills/research/scripts/check-research.mjs <dir> --base origin/main` (against the merge base), in `private` mode the library's checks.
5. **Summarise per machine** in `summaries/<machine>.md`. Never average across machines; compare them side by side.
6. **Label every number in the prose** `[measured]` (with the run ID) or `[estimated]` (with how). The review checks this; the checker can't.

## Done when

The manifest's commit comes before its results, the checker passes, and every number in the dossier is labelled.
