# M1 example: start every eligible issue, or implement one numbered issue

Synthetic inputs for #3336 slice 1 (AC-3336-1). They are not measured sessions and not release evidence. No model
calls and no network: the command reads two local JSON files.

The case: four plain-language requests sit on the boundary between `coordinate` ("start the build loop", every
ready issue) and `build` ("implementing one numbered issue"). Two belong to each. A host replays them once with the
current skill list (`before`) and once with the shortened one (`after`), and the two sheets are paired by case ID and
host with `scripts/lean/trigger-pairs.mjs`.

## Run it

From the repository root:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-work-unit/before.json scripts/lean/examples/m1-work-unit/after.json
```

Compare the output with `expected.txt` in this folder. Add `--json` before the paths for the same counts as JSON.

Blank sheets score nothing:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-work-unit/blank.json scripts/lean/examples/m1-work-unit/blank.json
```

Compare that with `expected-blank.txt`.

## Files

| File | What it holds |
|---|---|
| `prompts.md` | The four requests and their stable IDs, `m1-unit-01` to `m1-unit-04`. No answers. |
| `key.json` | The answer key: the expected skill for each ID and a one-line reason. Kept apart from the prompts. |
| `blank.json` | The choice sheet: each ID once per host (`claude`, `codex`), eight rows, `chosen` empty. |
| `before.json` | A completed synthetic sheet: every row picks its expected skill. |
| `after.json` | The same sheet with one choice moved to its neighbour: `m1-unit-03` on `codex` picks `build` instead of `coordinate`. Claude Code is unchanged. |

The neighbour of each skill is the other one in the pair: `coordinate` for `build`, `build` for `coordinate`.

## Expected result

| Sheets | Measured | Retained | Changed | Unavailable |
|---|---|---|---|---|
| `before.json` + `after.json` | 8 | 7 | 1 | 0 |
| `blank.json` + `blank.json` | 0 | 0 | 0 | 8 |

How to read it:

- **8 measured:** four cases on each of two hosts. Each host is its own pair, so a case that holds on Claude Code
  never covers for the same case on Codex.
- **7 retained, 1 changed:** only `m1-unit-03` on Codex moved off its expected skill.
- **8 unavailable:** an empty `chosen` is not a recorded choice. Nothing is filled in for it and nothing is scored.

## Use it on a real run

1. Copy `blank.json` twice, as your own `before` and `after` sheets. Keep them local; do not publish worker logs.
2. On each host, give each request in `prompts.md` to a fresh session, with the current skill list for `before` and
   the shortened one for `after`. Write the one skill it picks in that host's row as `chosen`. Leave a row empty if
   you didn't run it: it then counts as unavailable, not as a pass.
3. Run the command above on your two sheets.

The output holds counts only: no IDs, hosts, request text or skill names.
