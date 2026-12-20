# m1-move-docs: guide bytes kept apart from skill reads

Synthetic example for `scripts/lean/docs-entry-cost.mjs` (#3340 slice 5). One session reads a 90-byte indexed guide
twice and a skill entry once. The tool prices each guide read by the file it opened, so the guide's subtotal is
180 bytes (2 reads × 90 bytes). The skill entry read is counted on its own line, never in that subtotal.

## Run it

From the repository root:

```sh
node scripts/lean/docs-entry-cost.mjs \
  --docs scripts/lean/examples/m1-move-docs/docs \
  scripts/lean/examples/m1-move-docs/logs
```

Add `--json` for the same report as JSON.

## Inputs

| File | Bytes | Role |
|---|---:|---|
| `docs/demo/GUIDE.md` | 90 | the indexed guide `demo`, the only file the session prices |
| `docs/README.md` | 69 | the docs index that lists the guide; the session never opens it |
| `logs/session-1.txt` | | one session: reads the guide, then the `demo` skill entry, then the guide again |

## Worked result

```text
| demo | 2 | 180 | 0 |
| Total | 2 | 180 | 0 |

Docs index: 0 reads, 0 bytes. Skill-file reads, outside the guide total: 1.
```

- Guide reads: 2, each priced at the 90 bytes of `demo/GUIDE.md`: 2 × 90 = 180 bytes, all of them the guide's.
- The skill entry read counts as 1 skill-file read. It adds no bytes to the guide row or the Total row, and the
  skill file does not even need to exist for this count.
- Docs index: 0 reads and 0 bytes, because the session never opened `README.md`.
- Unresolved: 0. Every guide read named a file that exists in the docs folder.

The figure is an estimate of guide bytes read, not startup context and not billed tokens.

## A real run

Replace the two inputs with your own:

- `--docs`: the `.agents/docs` folder of the kit revision you want to price. Leave it out to use this checkout's.
- The log path: your session logs, in any format `usage.mjs` reads. A folder is read whole.

Keep real logs local: the report prints kit guide names and counts only, never log text or paths.
