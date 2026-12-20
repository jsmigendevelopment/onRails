# M1 start: a longer state excerpt grows only the excerpt

A synthetic, offline example for #3310, slice 5. Two tiny repo roots, `before/` and `after/`, differ only in `docs/state.md`: the after copy adds 12 ASCII bytes (` Owner: Ana.`) to one line, well under the hook's 30-line excerpt limit. `hook-cost.mjs` shows the whole 12-byte increase in the excerpt column, with the fixed hook text unchanged. No real repo state, no network, no model call.

## Run it

From the repository root:

```sh
node scripts/lean/hook-cost.mjs --root scripts/lean/examples/m1-start-hook/before
node scripts/lean/hook-cost.mjs --root scripts/lean/examples/m1-start-hook/after
```

The output should match `expected-before.txt` and `expected-after.txt` in this folder. The rows that matter:

```text
before: | claude-code | .claude/settings.json | 162 | 23 | 185 |
after:  | claude-code | .claude/settings.json | 162 | 35 | 197 |
```

Codex shows the same numbers. Add `--json` for the same result as data.

## Inputs

| File | What it is |
|---|---|
| `before/docs/state.md` | `# State`, a blank line and `Goal: ship v1.`: 24 bytes on disk, 23 in the excerpt (the trailing newline is trimmed). |
| `after/docs/state.md` | The same, with ` Owner: Ana.` added to the goal line: 36 bytes on disk, 35 in the excerpt. |
| `*/.claude/settings.json`, `*/.codex/hooks.json` | Minimal hook configs that run `session-start.mjs`, so both targets print the hook. Identical in both roots. |
| `expected-before.txt`, `expected-after.txt` | The worked result of each command above. |
| `.gitattributes` | Keeps every input byte-exact (LF line endings on checkout). |

## Expected counts

| Count | Before | After | Change | Why |
|---|---:|---:|---:|---|
| Fixed, per target | 162 | 162 | 0 | Header (46) + blank line and `### docs/state.md` line with their newlines (20) + the blank line and newline around the footer (2) + footer (93) + final newline (1). None of it depends on the state file. |
| Excerpt, per target | 23 | 35 | +12 | The first 30 lines of `docs/state.md`, trimmed. Only ` Owner: Ana.` was added. |
| Total, per target | 185 | 197 | +12 | Fixed + excerpt. |
| All targets | 370 | 394 | +24 | Two targets, each +12 in the excerpt. |

## How to read it

- A state edit under the excerpt limit costs exactly its own bytes, once per target that runs the hook. The fixed overhead never moves.
- An edit past line 30 would cost nothing: the hook cuts the excerpt there.
- Bytes are UTF-8, so a non-ASCII character costs more than one byte. Tokens are an estimate, bytes / 4.

## Substitute your own inputs

For a real run, leave `--root` out to measure this repository, or point it at another checkout:

```sh
node scripts/lean/hook-cost.mjs --root <your repo>
```

To price a state edit, run it once before and once after the edit, and compare the Excerpt column. The report holds target names, hook config paths and counts only, never the excerpt's text.
