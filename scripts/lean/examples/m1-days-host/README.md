# M1 example: opposite host changes under a flat total

Synthetic inputs for #3343 slice 3 (AC-3343-3). They are not measured sessions and not release evidence.

The case: the kept skill `build` gains three invocations on one host and loses three on the other between two days. The combined count stays at 5, so a total-only view shows no change. `scripts/lean/target-pair.mjs` shows both changes.

## Run it

From the repository root:

```sh
node scripts/lean/target-pair.mjs --keep scripts/lean/examples/m1-days-host/keep.json scripts/lean/examples/m1-days-host/before.json scripts/lean/examples/m1-days-host/after.json
```

Compare the output with `expected.md` in this folder. Add `--json` for the machine-readable form.

## Inputs

| File | What it stands for |
|---|---|
| `before.json` | Day one: the saved `usage-by-target.mjs --json` result. `build` has 1 invocation on Claude Code and 4 on Codex. |
| `after.json` | Day two: the same result for the second day. `build` has 4 invocations on Claude Code and 1 on Codex. |
| `keep.json` | The classification table (`usage-classification.mjs` format) that limits the comparison to kept skills. Here only `build` is kept. |

Loads stay at 1 per host on both days, so only invocations move.

## Expected counts

| Host | Invocations | Direction |
|---|---|---|
| Claude Code | 1 -> 4 | up +3 |
| Codex | 4 -> 1 | down -3 |
| Total | 5 -> 5 | same 0 |

The report lists both host changes under `Changed:` and adds `Hidden in the total: build invocations moved between hosts, total unchanged`. `Missing evidence: none`, because both days have both hosts and the skill.

## How to read it

A flat total does not mean nothing changed. Each host keeps its own direction, so a shorter instruction that helps one host and hurts the other shows up as two opposite rows, not as zero.

## A real run

Replace the two day files with your own saved results, made from local logs. Keep them local; do not publish worker logs.

```sh
node scripts/lean/usage-by-target.mjs --json --claude <day one Claude Code logs> --codex <day one Codex logs> > /tmp/before.json
node scripts/lean/usage-by-target.mjs --json --claude <day two Claude Code logs> --codex <day two Codex logs> > /tmp/after.json
node scripts/lean/target-pair.mjs --keep <your classification.json> /tmp/before.json /tmp/after.json
```

Use your saved `usage-classification.mjs` table for `--keep`, or leave it out to compare every skill.
