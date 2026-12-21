# M1 sample: one numbered change, the whole queue, or an independent assessment

Synthetic inputs for #3976 slice 2 (AC-1220203-2). Every choice in `before.json` and `after.json` is simulated
(`"simulated": true` on each row). They are not measured sessions and not release evidence. No model calls and no
network: the command reads two local JSON files.

The case: six plain-language requests sit on the boundary between three neighbouring skills. Two ask for one
numbered change (`build`), two ask for the ready queue to keep being delivered (`coordinate`), and two ask for an
independent assessment of a branch (`pr-review`). No request names a skill or a slash command. A host replays them
once with the current skill list (`before`) and once with the shortened one (`after`), and the two sheets are paired
by case ID and host with `scripts/lean/trigger-pairs.mjs`.

## Run it

From the repository root:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-sample-handoff/before.json scripts/lean/examples/m1-sample-handoff/after.json
```

Compare the output with `expected.txt` in this folder. Add `--json` before the paths for the same counts as JSON.

Blank sheets score nothing:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-sample-handoff/blank.json scripts/lean/examples/m1-sample-handoff/blank.json
```

Compare that with `expected-blank.txt`.

## Files

| File | What it holds |
|---|---|
| `prompts.md` | The six requests and their stable IDs, `m1-handoff-01` to `m1-handoff-06`. No answers. |
| `key.json` | The answer key: the expected skill for each ID and a one-line reason. Kept apart from the prompts. |
| `blank.json` | The choice sheet: each ID once per host (`claude`, `codex`), twelve rows, `chosen` empty. |
| `before.json` | A completed simulated sheet: every row picks its expected skill. |
| `after.json` | The same sheet with one simulated regression: `m1-handoff-01` on `codex` picks `coordinate` instead of `build`. Claude Code is unchanged. |

The regression is the one this sample exists to catch: one assigned issue read as permission to dispatch the queue.

## Expected result

| Sheets | Measured | Retained | Changed | Unavailable |
|---|---|---|---|---|
| `before.json` + `after.json` | 12 | 11 | 1 | 0 |
| `blank.json` + `blank.json` | 0 | 0 | 0 | 12 |

How to read it:

- **12 measured:** six cases on each of two hosts. Each host is its own pair, so a case that holds on Claude Code
  never covers for the same case on Codex.
- **11 retained, 1 changed:** only `m1-handoff-01` on Codex moved off its expected skill.
- **12 unavailable:** an empty `chosen` is not a recorded choice. Nothing is filled in for it and nothing is scored.

## Replace the simulated choices with saved observations

1. Copy `blank.json` twice, as your own `before` and `after` sheets, outside this folder. Keep them local; do not
   publish worker logs or prompt transcripts.
2. On each host, give each request in `prompts.md` to a fresh session, with the current skill list for `before` and
   the shortened one for `after`. Write the one skill it actually picked in that host's row as `chosen`. Do not add
   `"simulated": true` to an observed row. Leave a row empty if you didn't run it: it then counts as unavailable,
   not as a pass.
3. Run the command above on your two sheets.

Never mix simulated and observed rows in one sheet. The output holds counts only: no IDs, hosts, request text or
skill names, so only the aggregate counts belong in public evidence.
