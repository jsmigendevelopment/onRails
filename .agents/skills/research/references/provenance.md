# Provenance: which model and effort did each role

A strong, high-effort dossier and a quick pass read the same. Provenance tells them apart.

## The file

Run `research-path.mjs` before writing a brief or provenance, including a backfill. Use paths inside its returned folder. In `private` mode use the library manifest's provenance path, schema and brief path rules (`library.md`). For a repo dossier, write `docs/research/<topic>/provenance.json` using `provenance.schema.json` (next to this file):

```json
{
  "schema": "research-provenance/1",
  "dossier": "<topic>.md",
  "stores": ["desk"],
  "roles": [
    {
      "role": "author",
      "model": "<exact model ID>",
      "effort": "high",
      "harness": "<tool and version>, main thread",
      "started": "YYYY-MM-DD",
      "finished": "YYYY-MM-DD",
      "brief": "briefs/author.md"
    },
    {
      "role": "fact-check",
      "requested": { "model": "<model ID asked for>", "effort": "high" },
      "model": "<model ID it ran on>",
      "effort": "medium",
      "harness": "<tool and version>, subagent",
      "started": "YYYY-MM-DD",
      "finished": "YYYY-MM-DD",
      "brief": "briefs/fact-check.md",
      "disposition": "fact-check.csv",
      "notes": "Ran at medium: the tool capped subagent effort."
    }
  ]
}
```

- **Roles:** `author` (one or more passes), `helper` (a subagent that searched or measured for the author), `fact-check`, `reviewer` (a person or agent who read it before the decision). One entry per role per session.
- **Every field is present.** A value nobody recorded is `"unknown"`. Never leave a field out. Never guess.
- **`model`:** the exact ID, lowercase, as the session reports it. Not the marketing name.
- **`effort`:** `minimal`, `low`, `medium`, `high`, `xhigh`, `max` or `unknown`.
- **`harness`:** the tool, its version, and whether it ran as a subagent.
- **`brief`:** the brief's path, committed verbatim before the role started.

## Who writes what

1. **Each role writes its own entry** from what its session reports: the system prompt, model picker or status line.
2. **The agent that starts a helper or fact-checker** writes `requested`: the model and effort it asked for.
3. **The helper confirms** the `model` and `effort` it ran on. If they differ from `requested`, keep both and give the reason in `notes`: a fallback model or a capped effort.

The checker fails a role with a missing field, a model with spaces or capitals, an effort outside the list, an uncommitted brief, or a `requested` that differs from the run with no `notes`. It warns when the fact-check ran on the author's model.

## In git

The commit or pull request that adds or re-checks a dossier carries these trailers. Find them with `git log --grep '^Research-Model:'`.

```
Research-Model: <the author's exact model ID>
Research-Effort: <the author's effort, or unknown>
```

## In the index

The index row shows the author's model and effort as `` <model> · <effort> ``. The checker fails a row that doesn't match `provenance.json`.

## Backfilling an old dossier

Write what the record shows: the dossier's notes, its fact-check section, the git log and its trailers. A co-author line names the committing session, not the research model, so it isn't enough alone. Everything else is `unknown`, with `notes` saying where you looked.
