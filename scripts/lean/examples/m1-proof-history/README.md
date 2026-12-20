# M1 example: recurring delivery delays versus one slow check

Synthetic inputs for #3338 slice 3 (AC-3338-3). They are not measured sessions and not release evidence. No model is called.

The question: after a Lean core change, does a request still go to the right skill? Two of these requests look back over many runs for a delay that repeats. They belong to `retro` ("look back at a run, thread, time window or project"). The other two are about one check that got slow for no known reason. They belong to `diagnose` ("something is broken, failing or slow and the cause isn't known"). Every request mentions waiting, so the two skills are easy to mix up.

## Run it

From the repository root, score two completed sheets with the existing `scripts/lean/trigger-pairs.mjs`:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-proof-history/before.json scripts/lean/examples/m1-proof-history/after.json
```

Blank sheets, to see that nothing is pre-filled:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-proof-history/sheet-blank.json scripts/lean/examples/m1-proof-history/sheet-blank.json
```

Compare the output with `expected.md` in this folder. Add `--json` for the machine-readable form.

## Files

| File | What it holds |
|---|---|
| `prompts.json` | The four requests, each with a stable ID. No skill names and no answers. |
| `answer-key.json` | The expected skill for each ID, with a one-line reason. Keep it away from whoever replays the requests. |
| `sheet-blank.json` | The choice sheet: each ID once per host (`claude-code`, `codex`), `chosen` left empty. Copy it, then fill in `chosen` with the skill each host picked. |
| `before.json` | A worked sheet: both hosts picked the expected skill for all four cases. |
| `after.json` | The same sheet after a synthetic change: on `codex` only, `hist-03` went to its neighbour `diagnose` instead of `retro`. |
| `expected.md` | The worked output of both commands. |

## Cases

| ID | Expected | Why |
|---|---|---|
| `hist-01` | `retro` | Looks back over two weeks for a cause that repeats. |
| `hist-02` | `diagnose` | One check got slow and the cause is unknown. |
| `hist-03` | `retro` | Reviews a month of past runs for a pattern. |
| `hist-04` | `diagnose` | A single slow check with no known cause. |

## Expected counts

| Sheets | Measured | Retained | Changed | Unavailable |
|---|---|---|---|---|
| `before.json`, `after.json` | 8 | 7 | 1 | 0 |
| `sheet-blank.json` twice | 0 | 0 | 0 | 8 |

Four cases on two hosts make eight pairs. The hosts stay apart: the one change shows up on `codex` while `claude-code` keeps all four. An empty `chosen` is unavailable, never counted as right or wrong.

## Using it for a real change

1. Give each host the requests from `prompts.json` only, before and after the change.
2. Record what each host picked in two copies of `sheet-blank.json`.
3. Score the two sheets with the command above. A `Changed` count above 0 means a request now goes to the wrong skill.
