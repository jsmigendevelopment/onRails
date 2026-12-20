# M1 example: reviewing a branch versus checking the preview

Synthetic inputs for #3338 slice 1 (AC-3338-1). They are not measured sessions and not release evidence.

The case: four plain requests sit near the line between `pr-review` (read a branch's code as an independent reviewer) and `qa` (check a change in a real browser). Two belong to each skill. Each is replayed on Claude Code and on Codex, before and after a Lean core change. After the change, one Codex choice moves from the right skill to its neighbour. `scripts/lean/trigger-pairs.mjs` pairs the two sheets by case ID and host and shows the one change.

## Run it

From the repository root:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-proof-review/before.json scripts/lean/examples/m1-proof-review/after.json
```

Compare the output with `expected.md` in this folder. Add `--json` for the machine-readable form.

The blank sheet, scored against itself, shows that nothing is credited without a recorded choice:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-proof-review/blank.json scripts/lean/examples/m1-proof-review/blank.json
```

Compare that with `expected-blank.md`.

## Files

| File | What it holds |
|---|---|
| `prompts.md` | The four requests, each with a stable ID. No answers. |
| `key.json` | The answer key: the expected skill for each ID and a one-line reason. |
| `blank.json` | The choice sheet for both hosts: one row per case and host, `chosen` left empty. |
| `before.json` | A completed sheet before the change: all eight choices match the key. |
| `after.json` | A completed sheet after the change: `rv-03` on Codex picks `qa` instead of `pr-review`. |
| `expected.md`, `expected-blank.md` | The worked results. |

The sheets copy `expected` from the key so the command can score them. Show the host only `prompts.md`, never a sheet or the key.

## Expected counts

| Sheets | Measured | Retained | Changed | Unavailable |
|---|---|---|---|---|
| `before.json` -> `after.json` | 8 | 7 | 1 | 0 |
| `blank.json` -> `blank.json` | 0 | 0 | 0 | 8 |

Each case is scored once per host. The Claude Code row for `rv-03` stays retained, so the change on Codex is not hidden by the other host.

## A real run

Copy `blank.json` twice, to a local before sheet and a local after sheet. Replay each request in `prompts.md` in a fresh session on each host, before and after your change, and write the skill each host picked into `chosen`. Leave `chosen` empty when you have no recorded choice: that row counts as unavailable, not as a match. Keep the sheets local; do not publish worker logs.

```sh
node scripts/lean/trigger-pairs.mjs <your before sheet> <your after sheet>
```
