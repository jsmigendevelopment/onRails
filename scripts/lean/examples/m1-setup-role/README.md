# M1 example: choosing a model for a role versus setting the level of autonomy

Synthetic inputs for #3337 slice 3 (AC-3337-3). They are not measured sessions and not release evidence. No model is called.

The case: two skills sit close together. `routing` picks the model, effort or account for a job. `automation` changes how much agents do alone. Four original requests, two for each, are replayed on two hosts (Claude Code and Codex), giving eight choices. `scripts/lean/trigger-pairs.mjs` scores two completed choice sheets case by case and host by host.

## Run it

From the repository root, score the two completed sheets:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-setup-role/before.json scripts/lean/examples/m1-setup-role/after.json
```

Compare the output with `expected.md` in this folder. Add `--json` for the machine-readable form.

Score the blank sheet against itself to see that nothing is filled in for you:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-setup-role/blank.json scripts/lean/examples/m1-setup-role/blank.json
```

Compare the output with `expected-blank.md`.

## Inputs

| File | What it is |
|---|---|
| `prompts.json` | The four requests, each with a stable ID. No answers. This is the only file a host sees. |
| `key.json` | The answer key: the expected skill for each ID and a one-line reason. Kept apart from the prompts. |
| `blank.json` | The blank choice sheet: one row per case and host (eight rows), `expected` copied from the key, `chosen` empty. |
| `before.json` | A completed sheet for the first run. Every choice matches the key on both hosts. |
| `after.json` | A completed sheet for the second run. One choice moved to its neighbour: `m1-role-02` on Codex picked `automation` instead of `routing`. Claude Code is unchanged. |

## The cases

| ID | Expected | Why |
|---|---|---|
| m1-role-01 | routing | Picks the model and effort for one role on one issue. Nothing changes about how much agents do alone. |
| m1-role-02 | routing | Moves a kind of job to another model and account. The level of independence stays the same. |
| m1-role-03 | automation | Raises how much agents do alone (merging without the person). No model is chosen. |
| m1-role-04 | automation | Lowers autonomy to hands-on approval of each step. Which model runs stays the same. |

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
