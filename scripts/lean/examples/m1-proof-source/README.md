# M1 example: investigating an open choice versus writing an agreed instruction

Synthetic inputs for #3338 slice 4 (AC-3338-4). They are not measured sessions and not release evidence.

The case: four plain-language requests that sit close together. Two ask to investigate a choice nobody has made yet (`research`). Two ask to write down an instruction that is already agreed, for agents to read (`writing-for-agents`). Each case is replayed on two hosts, so one sheet holds eight choices. `scripts/lean/trigger-pairs.mjs` pairs two sheets by case ID and host and counts what held.

## Run it

From the repository root:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-proof-source/before.json scripts/lean/examples/m1-proof-source/after.json
```

Compare the output with `expected.md` in this folder. Add `--json` for the machine-readable form.

Blank sheets score nothing:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-proof-source/blank-sheet.json scripts/lean/examples/m1-proof-source/blank-sheet.json
```

Compare that output with `expected-blank.md`.

## Inputs

| File | What it stands for |
|---|---|
| `prompts.json` | The four requests, by stable ID. No answers. This is all a run should see. |
| `answer-key.json` | The expected skill for each ID, with a one-line reason. Kept apart from the prompts. |
| `blank-sheet.json` | The choice sheet for both hosts (`claude`, `codex`), every `chosen` empty. |
| `before.json` | A completed sheet: all eight choices match the key. |
| `after.json` | A completed sheet: the same, except `src-03` on `codex` moved to its neighbour, `writing-for-agents`. |

## The cases

| ID | Expected skill | Why |
|---|---|---|
| `src-01` | `research` | The choice is still open and costly to undo, so it needs evidence before anyone decides. |
| `src-02` | `writing-for-agents` | The rule is already agreed; the work is wording it in AGENTS.md for agents to follow. |
| `src-03` | `research` | Whether the design is possible at all is unknown, so it is investigated first. |
| `src-04` | `writing-for-agents` | The decision is made; the work is editing a skill that agents read. |

## Expected counts

| Sheets | Measured | Retained | Changed | Unavailable |
|---|---|---|---|---|
| `before.json` and `after.json` | 8 | 7 | 1 | 0 |
| blank and blank | 0 | 0 | 0 | 8 |

## How to read it

Each host keeps its own row per case, so one host drifting is one changed pair, not a merged average. An empty choice is never filled in: it is unavailable and stays out of the measured count.

## A real run

Copy `blank-sheet.json` twice, once before and once after an instruction change. Give each host the prompts from `prompts.json` only, and write the skill it actually picked into `chosen`. Leave `chosen` as `null` when nothing was recorded. Keep the sheets local; do not publish worker logs. Then score them:

```sh
node scripts/lean/trigger-pairs.mjs <before sheet> <after sheet>
```
