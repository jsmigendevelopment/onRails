# M1 example: stepping away for the evening versus changing the automation level

Synthetic inputs for #3312 slice 1 (AC-3312-1). They are not measured sessions and not release evidence. No model is called.

The case: two skills sit close together. `afk` keeps the loop going while the person steps away. `automation` changes how much agents do alone, for good, not just for tonight. Four original requests, two for each, are replayed on two hosts (Claude Code and Codex), giving eight choices. `scripts/lean/trigger-pairs.mjs` scores two completed choice sheets case by case and host by host.

## Run it

From the repository root, score the two completed sheets:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-away-mode/before.json scripts/lean/examples/m1-away-mode/after.json
```

Compare the output with `expected.md` in this folder. Add `--json` for the machine-readable form.

Score the blank sheet against itself to see that nothing is filled in for you:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-away-mode/blank.json scripts/lean/examples/m1-away-mode/blank.json
```

Compare the output with `expected-blank.md`.

## Inputs

| File | What it is |
|---|---|
| `prompts.json` | The four requests, each with a stable ID. No answers. This is the only file a host sees. |
| `key.json` | The answer key: the expected skill for each ID and a one-line reason. Kept apart from the prompts. |
| `blank.json` | The blank choice sheet: one row per case and host (eight rows), `expected` copied from the key, `chosen` empty. |
| `before.json` | A completed sheet for the first run. Every choice matches the key on both hosts. |
| `after.json` | A completed sheet for the second run. One choice moved to its neighbour: `m1-away-03` on Claude Code picked `afk` instead of `automation`. Codex is unchanged. |

## The cases

| ID | Expected | Why |
|---|---|---|
| m1-away-01 | afk | The person leaves for the night and wants work to continue meanwhile. How much agents may do alone is not changing. |
| m1-away-02 | afk | A step away for one evening with the loop still running. It sets no new standing level of control. |
| m1-away-03 | automation | A lasting change to how much agents do alone (merges need the person). Nobody is leaving. |
| m1-away-04 | automation | Raises the standing level of what agents do without the person. It is not about one evening away. |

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
