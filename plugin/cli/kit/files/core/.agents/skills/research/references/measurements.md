# Measurements: benchmarks you can rerun

Load this when a dossier rests on numbers you measure yourself: speed, size, cost per request, memory. A number nobody can rerun is an anecdote.

Summarising a run folder that already exists? Read only "Summarise a run" and "Done when". Collecting new numbers? Read "Collect a run" too.

## Summarise a run

1. **Find the folders.** Run `research-path.mjs` and use paths inside its returned folder: `repo` mode keeps `runs/` and `summaries/` side by side; `private` mode puts `runs/` under the resolved data path, `summaries/` under the store.
2. **Read the raw format.** `runs/<run-id>/` holds `manifest.json`, `results.csv` and `raw/` (logs and tool output, as they came). `results.csv` is a tidy long CSV, one row per measured value, with exactly these columns:

   ```
   run,machine,case,metric,unit,iteration,phase,value,status
   ```

   `phase` is `warmup` or `measure`. `status` is `ok` or `failed`; a failed row keeps an empty or partial `value`.
3. **Run folders are append-only.** Never edit or delete a file in `runs/`: a bad run stays, and a new run folder replaces it. Check it: in `repo` mode `node .agents/skills/research/scripts/check-research.mjs <dir> --base origin/main` (against the merge base), in `private` mode the library's checks.
4. **Leave out warm-up and failed rows, and say how many there were.** The CSV keeps them; the summary counts them.
5. **Summarise per machine** in `summaries/<machine>.md`. Never average across machines; compare them side by side.
6. **Label every number in the prose** `[measured]` (with the run ID) or `[estimated]` (with how). The review checks this; the checker can't.

## Collect a run

Run `research-path.mjs` before writing the manifest, runs or summaries. Set `"stores": ["measurements"]` in `provenance.json` (add `"desk"` when the dossier also reads sources). `private` mode uses the library schema. `repo` mode:

```
docs/research/<topic>/
  runs/<run-id>/manifest.json    written before the data
  runs/<run-id>/results.csv      one row per measurement
  runs/<run-id>/raw/             logs and tool output, as they came
  summaries/<machine>.md         one summary per machine
```

`<run-id>` is `YYYY-MM-DD-<short-name>`, like `2027-01-14-cold-start`.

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

2. **Write results in the CSV format above** (Summarise a run, step 2).
3. **Keep every row**, warm-up and failed rows included. Never touch an earlier run folder (step 3 above).
4. **Then summarise** as "Summarise a run" says.

## Done when

The manifest's commit comes before its results, the checker passes, and every number in the dossier is labelled.
