# M1 example: asking what happened overnight versus starting the ready queue

Synthetic inputs for #3312 slice 2 (AC-3312-2). They are not measured sessions and not release evidence. No model is called.

The case: two skills sit close together. `back` reports what happened when the person starts or returns to work. `coordinate` starts the build loop over the ready issues. Four original requests, two for each, are replayed on two hosts (Claude Code and Codex), giving eight choices. `scripts/lean/trigger-pairs.mjs` scores two completed choice sheets case by case and host by host.

## Run it

From the repository root, score the two completed sheets:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-resume-work/before.json scripts/lean/examples/m1-resume-work/after.json
```

Compare the output with `expected.md` in this folder. Add `--json` for the machine-readable form.

Score the blank sheet against itself to see that nothing is filled in for you:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-resume-work/blank.json scripts/lean/examples/m1-resume-work/blank.json
```

Compare the output with `expected-blank.md`.

## Inputs

| File | What it is |
|---|---|
| `prompts.json` | The four requests, each with a stable ID. No answers. This is the only file a host sees. |
| `key.json` | The answer key: the expected skill for each ID and a one-line reason. Kept apart from the prompts. |
| `blank.json` | The blank choice sheet: one row per case and host (eight rows), `expected` copied from the key, `chosen` empty. |
| `before.json` | A completed sheet for the first run. Every choice matches the key on both hosts. |
| `after.json` | A completed sheet for the second run. One choice moved to its neighbour: `m1-resume-02` on Codex picked `coordinate` instead of `back`. Claude Code is unchanged. |

## The cases

| ID | Expected | Why |
|---|---|---|
| m1-resume-01 | back | The person returns and asks for a report of the night. Nothing is to be started. |
| m1-resume-02 | back | A catch-up on what changed while the person was away. A report, not a request to build. |
| m1-resume-03 | coordinate | Asks for the ready queue to be built. It wants work started, not a summary of the past. |
| m1-resume-04 | coordinate | Starts the build loop over the ready issues. No report of what happened is asked for. |

## Expected counts

| Sheets | Measured | Retained | Changed | Unavailable |
|---|---|---|---|---|
| `before.json` vs `after.json` | 8 | 7 | 1 | 0 |
| `blank.json` vs `blank.json` | 0 | 0 | 0 | 8 |

Each host is its own pair, so the one change on Codex is not averaged away by Claude Code. An empty `chosen` is not a choice: blank rows are unavailable, never counted as correct.

## A real run

1. Copy `blank.json` twice, once for the run before the instruction change and once for the run after.
2. Give each host only the text in `prompts.json`, one request at a time, and write the skill it actually picked into `chosen` on that host's row. Leave a row empty if you saw no choice.
3. Score the two sheets with the command above.

Keep filled sheets local. Do not publish worker logs.
