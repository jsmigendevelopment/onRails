# M1 example: stopping a running job versus leaving the loop running

Synthetic inputs for #3312 slice 3 (AC-3312-3). They are not measured sessions and not release evidence. No model is called.

The case: two skills sit close together. `ask` handles a message that stops or holds a running job. `afk` keeps the loop going while the person steps away. Four original requests, two for each, are replayed on two hosts (Claude Code and Codex), giving eight choices. `scripts/lean/trigger-pairs.mjs` scores two completed choice sheets case by case and host by host.

## Run it

From the repository root, score the two completed sheets:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-stop-job/before.json scripts/lean/examples/m1-stop-job/after.json
```

Compare the output with `expected.md` in this folder. Add `--json` for the machine-readable form.

Score the blank sheet against itself to see that nothing is filled in for you:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-stop-job/blank.json scripts/lean/examples/m1-stop-job/blank.json
```

Compare the output with `expected-blank.md`.

## Inputs

| File | What it is |
|---|---|
| `prompts.json` | The four requests, each with a stable ID. No answers. This is the only file a host sees. |
| `key.json` | The answer key: the expected skill for each ID and a one-line reason. Kept apart from the prompts. |
| `blank.json` | The blank choice sheet: one row per case and host (eight rows), `expected` copied from the key, `chosen` empty. |
| `before.json` | A completed sheet for the first run. Every choice matches the key on both hosts. |
| `after.json` | A completed sheet for the second run. One choice moved to its neighbour: `m1-stop-01` on Claude Code picked `afk` instead of `ask`. Codex is unchanged. |

## The cases

| ID | Expected | Why |
|---|---|---|
| m1-stop-01 | ask | A message that stops one running job. The person is not leaving and the loop is not meant to go on. |
| m1-stop-02 | ask | Holds a running job until the person says otherwise. It is a stop, not a step away. |
| m1-stop-03 | afk | The person leaves and wants the loop to keep running. Nothing is stopped. |
| m1-stop-04 | afk | Says not to stop anything while the person sleeps. The loop carries on unattended. |

## Expected counts

| Sheets | Measured | Retained | Changed | Unavailable |
|---|---|---|---|---|
| `before.json` vs `after.json` | 8 | 7 | 1 | 0 |
| `blank.json` vs `blank.json` | 0 | 0 | 0 | 8 |

Each host is its own pair, so the one change on Claude Code is not averaged away by Codex. An empty `chosen` is not a choice: blank rows are unavailable, never counted as correct.

## A real run

1. Copy `blank.json` twice, once for the run before the instruction change and once for the run after.
2. Give each host only the text in `prompts.json`, one request at a time, and write the skill it actually picked into `chosen` on that host's row. Leave a row empty if you saw no choice.
3. Score the two sheets with the command above.

Keep filled sheets local. Do not publish worker logs.
