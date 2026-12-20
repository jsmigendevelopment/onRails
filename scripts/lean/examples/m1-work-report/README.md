# M1 example: isolate an unexplained failure, or implement a known repair

Synthetic inputs for #3336 slice 2 (AC-3336-2). They are not measured sessions and not release evidence.

The case: four plain-language requests sit on the line between `diagnose` ("something is broken, failing or slow and
the cause isn't known") and `build` ("implementing one numbered issue"). Two need the cause found first; two already
name the cause and the repair. Each request is replayed on both hosts, once against the full skill list and once
against the shortened one, and `scripts/lean/trigger-pairs.mjs` pairs the choices by case and host.

## Run it

From the repository root, score the two worked sheets:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-work-report/before.json scripts/lean/examples/m1-work-report/after.json
```

Compare the output with `expected.md` in this folder: 7 retained, 1 changed, 0 unavailable. Add `--json` for the
machine-readable form.

Score the blank sheet against itself to see what an unfilled replay gives:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-work-report/blank-sheet.json scripts/lean/examples/m1-work-report/blank-sheet.json
```

Compare with `expected-blank.md`: 8 unavailable, nothing scored. A missing choice is never counted as a match.

## Files

| File | What it holds |
|---|---|
| `prompts.json` | The four requests, by stable ID (`wr-01` to `wr-04`). No answers. This is all a replay shows the model, with the skill list. |
| `key.json` | The answer key: the expected skill for each ID and a one-line reason, taken from the two skill descriptions. |
| `blank-sheet.json` | One row per case and host (8 rows), `chosen` empty. Copy it twice, once per skill list, and fill `chosen` with the skill each host picked. |
| `before.json` | A worked sheet for the full skill list: every choice matches the key on both hosts. |
| `after.json` | A worked sheet for the shortened list: one synthetic change, `wr-03` on Codex moves from `diagnose` to its neighbour `build`. Claude Code is unchanged. |
| `expected.md` | The report for `before.json` against `after.json`. |
| `expected-blank.md` | The report for the blank sheet against itself. |

## The answer key

| ID | Expected | Why |
|---|---|---|
| wr-01 | diagnose | Something fails and the cause is unknown, so the work is to isolate it, not to change code. |
| wr-02 | build | The cause and the change are written in a numbered issue, so the work is to implement it. |
| wr-03 | diagnose | Something got slower with no known cause, so the work is to find the cause first. |
| wr-04 | build | The cause is known and issue 57 holds the agreed repair, so the work is to implement that issue. |

## How to read it

Each host keeps its own rows. The one change shows on Codex only; merging the hosts would hide which one moved. The
report prints counts only: no IDs, hosts, request text or skill names.

## A real replay

Show each host only `prompts.json` and the skill list, record its pick in a copy of `blank-sheet.json`, and keep the
filled sheets local; do not publish worker logs. Then run the first command above on your two sheets.
