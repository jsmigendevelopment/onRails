# M1 sample: a return to work, a look back, or a request to keep going

Synthetic inputs for #3976 slice 3 (AC-1220203-3). Every choice in `before.json` and `after.json` is simulated and marked `"source": "simulated"`. They are not measured sessions and not release evidence. No model is called.

The case: three skills sit close together. `back` answers what needs the person now, when they start or return to work. `retro` explains what went wrong in a past run or window. `afk` keeps work going while the person is away. Six original requests, two for each, are replayed on two hosts (Claude Code and Codex), giving twelve choices. No request names a skill or a slash command.

## Run it

From the repository root, score the two simulated sheets with the existing paired report:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-sample-return/before.json scripts/lean/examples/m1-sample-return/after.json
```

Compare the output with `expected.md`. Add `--json` for the machine-readable form.

See which way the one change went with the existing confusion report:

```sh
node scripts/lean/trigger-confusion.mjs scripts/lean/examples/m1-sample-return/after.json
```

Compare the output with `expected-confusion.md`: one `back` case chose `retro`.

Score the blank sheet against itself to see that nothing is filled in for you:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-sample-return/blank.json scripts/lean/examples/m1-sample-return/blank.json
```

Compare the output with `expected-blank.md`.

## Inputs

| File | What it is |
|---|---|
| `prompts.json` | The six requests, each with a stable ID. No answers. This is the only file a host sees. |
| `key.json` | The answer key: the expected skill for each ID and a one-line reason. Kept apart from the prompts. |
| `blank.json` | The blank choice sheet: one row per case and host (twelve rows), `expected` copied from the key, `chosen` and `source` empty. |
| `before.json` | A simulated sheet for the run before a description change. Every choice matches the key on both hosts. |
| `after.json` | A simulated sheet for the run after. One choice moved: `m1-return-02` on Codex picked `retro` instead of `back`. Claude Code is unchanged. |

## The cases

| ID | Expected | Why |
|---|---|---|
| m1-return-01 | back | The person starts work and asks what needs them now. A live handoff, not an explanation of the past. |
| m1-return-02 | back | A return after time off asking what waits today. The merges are context for now, not a post-mortem. |
| m1-return-03 | retro | Asks why a finished run went wrong and what to change. A look back, not a status report. |
| m1-return-04 | retro | Explains a past window's fix rounds. History to learn from, nothing to pick up now. |
| m1-return-05 | afk | The person steps away and wants work to keep going. Neither a report nor a review. |
| m1-return-06 | afk | Work should continue while the person is unavailable. No look at the past is asked for. |

## Expected counts

| Sheets | Measured | Retained | Changed | Unavailable |
|---|---|---|---|---|
| `before.json` vs `after.json` | 12 | 11 | 1 | 0 |
| `blank.json` vs `blank.json` | 0 | 0 | 0 | 12 |

The one change is a `back` to `retro` regression: a return to work graded as a historical explanation. Each host is its own pair, so the change on Codex is not averaged away by Claude Code. An empty `chosen` is not a choice: blank rows are unavailable, never counted as correct.

## Replacing the simulated choices with saved observations

1. Copy `blank.json` twice, once for the run before the description change and once for the run after. Keep the copies outside this folder, for example in your scratch directory. This folder holds only the synthetic sample.
2. Give each host only the text in `prompts.json`, one request at a time, in a fresh session. Write the skill it actually loaded into `chosen` on that host's row and set `source` to `observed`. Leave both empty if you saw no choice; the report counts that row as unavailable.
3. Score your two sheets with the `trigger-pairs.mjs` command above, pointing at your copies, and the after sheet with `trigger-confusion.mjs`.

Never mix simulated and observed rows in one sheet. Keep filled sheets local and publish only the aggregate counts. Do not publish worker logs.
