# m1-move-lines: price five selected bytes against eleven for the whole file

Synthetic example for #3340 slice 4 (M1, `docs/lean-core.md`). It shows what `scripts/lean/read-lines.mjs` counts when
one bounded Read call opens only the middle line of a reference. No real session, no network, no model call.

## Run it

From the repository root:

```sh
node scripts/lean/read-lines.mjs --json --skills scripts/lean/examples/m1-move-lines/skills scripts/lean/examples/m1-move-lines/logs
```

Compare the output with `expected.json` in this folder. Drop `--json` for the plain-text table.

## Inputs

| File | What it is |
|---|---|
| `skills/demo/references/lines.txt` | A three-line ASCII reference: `aa`, `bbbb` and `cc`, each followed by LF. 3 + 5 + 3 = 11 bytes. |
| `logs/session.jsonl` | One Claude Code tool call: `Read` of that file with `offset: 2, limit: 1`, so it selects line 2 only. |
| `expected.json` | The worked result of the command above. |
| `.gitattributes` | Keeps `lines.txt` byte-exact (no CRLF conversion on checkout), so the counts hold on every machine. |

## Expected counts

| Key | Value | Why |
|---|---:|---|
| `reads` | 1 | One priced Read of a kit file. |
| `boundedReads` | 1 | It passed `offset` and `limit`. |
| `selectedLines` | 1 | Line 2 only. |
| `selectedBytes` | 5 | `bbbb` plus its LF. |
| `fullBytes` | 11 | The whole file, the control: what `reference-cost.mjs` would charge for the same Read. |
| `savedBytes` | 6 | 11 − 5: the bytes the bounded call did not read (`aa\n` and `cc\n`). |
| `unresolved`, `unpriced` | 0 | The path names a file in the kit and the offset and limit are whole numbers. |

## How to read it

A rule moved into a reference costs a reader only the lines they select, when they select them with a bounded read.
Here the reader pays 5 bytes, not 11. The 6 bytes are an estimate of reading avoided, not startup context and not billed
tokens. A full Read (no `offset`, no `limit`) of the same file would show `selectedBytes` 11 and `savedBytes` 0.

## A real run

Substitute your own local inputs. Nothing leaves the machine and the output holds skill names and numbers only.

- `--skills scripts/lean/examples/m1-move-lines/skills` becomes `--skills .agents/skills` (the installed kit).
- `scripts/lean/examples/m1-move-lines/logs` becomes your Claude Code session logs, for example
  `~/.claude/projects/<project>/`.

```sh
node scripts/lean/read-lines.mjs --json --skills .agents/skills ~/.claude/projects/<project>/
```
