# Desk research: the store and the fact-check

Desk research is reading: docs, source code, registries, reviews. Each dossier logs what it read in a store, so a fact-checker can retrace every claim.

## The store

A repo dossier `docs/research/<topic>.md` keeps its store in `docs/research/<topic>/`. In `private` mode use the library manifest's store, brief and provenance paths (`library.md`). Run `research-path.mjs` before writing the store; the fact-checker reruns it before writing findings or corrections.

**Append-only:** add rows at the end; never edit or delete one. A wrong claim gets a new row saying so, and the dossier text is fixed. Check it: `repo` mode, `node .agents/skills/research/scripts/check-research.mjs <dir> --base origin/main`; `private` mode, the library's checks.

## The columns

`sources.csv`, exactly:

```
id,title,location,accessed,read
```

`id` short and stable (`s12`); `location` a URL, or a repo path with a commit or tag; `accessed` `YYYY-MM-DD`; `read` `full` or `skimmed`.

`claims.csv`, exactly:

```
id,claim,label,sources,date
```

`sources` are source IDs joined by `;`; a measured claim may name a run as `run:<run-id>`. `label` is one of:

| Label | Means |
|---|---|
| `measured` | You ran it and saw the number. Needs a run (see `measurements.md`) or a source holding the output. |
| `read-in-source` | Read in the code, the spec or the official docs. |
| `vendor-claim` | The vendor says so; you couldn't test it. |
| `anecdote` | A user report, forum post or one person's experience. |
| `summary-only` | Only a summary, search snippet or secondhand page. |

In the prose, mark each claim with its ID or label. Opinion says "I think".

## The files

| File | What | When |
|---|---|---|
| `briefs/<role>.md` | Each role's brief, verbatim. | Before that role starts. |
| `hypotheses.md` | One line each: what you expect, and what would prove you wrong. | Before the first search. |
| `coverage.md` | Options down the side, questions across the top. Each cell names claim IDs or says `gap`. | As you read. |
| `sources.csv` | Every source opened. Append-only. | On opening it. |
| `claims.csv` | Every concrete claim the dossier makes. Append-only. | On writing it. |
| `fact-check.csv` | The fact-check's findings and their dispositions. | During the fact-check. |
| `provenance.json` | Who did each role, on which model and effort. See `provenance.md`. | As each role starts and ends. |

Set `"stores": ["desk"]` in `provenance.json`; the checker then requires `hypotheses.md`, `coverage.md`, `sources.csv` and `claims.csv`.

## Steps

Before you start, check the brief in step 1 of [`research`](../SKILL.md).

1. **Write and commit the brief and hypotheses** before the first search.
2. **Read.** Log every source in `sources.csv` as you open it, useless ones too. Log searches as sources: "not found in 6 searches" is a finding.
3. **Write claims** to `claims.csv` as you go, then the dossier from them. Fill the coverage matrix; a `gap` cell is fine if the dossier says so.
4. **Hand off to the fact-check** once the checker passes and every option has a coverage row.

## The fact-check

Always a fresh session that never saw the author's thread, on another model if you have one. It gets the dossier, the store and this file, not the author's conclusions.

1. It checks every `claims.csv` claim against its source, re-running a measurement only when the run folder allows.
2. It writes one row per finding to `fact-check.csv`:

   ```
   finding,claim,disposition,reason
   ```

   `claim` is the claim ID, empty for a finding about the whole dossier. `disposition`: `fixed` (dossier corrected), `disputed` (the author disagrees, with evidence) or `accepted` (true but left: small effect or out of scope). `reason`: always, one sentence.
3. The author applies the fixes, then fills in each disposition. A `disputed` reason needs evidence, not a feeling.
4. Its `provenance.json` entry points `disposition` at `fact-check.csv`.

**Done when** every finding has a disposition and a reason. Only then can the index say `current`. Nobody acts on a `draft` dossier.
