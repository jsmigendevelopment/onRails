# M1 example: compare two guide revisions using the same visits

Synthetic inputs for #4000 slice 3 (AC-12211139017-3). They are not measured sessions and not M1 results.

The case: the guide `demo` shrinks from 500 bytes in the old revision to 350 bytes in the new one. One session opens
it twice. `scripts/lean/docs-replay.mjs` replays those same two opens on both revisions and pairs the prices, so the
saving counts every visit, not just one.

## Run it

From the repository root:

```sh
node scripts/lean/docs-replay.mjs \
  --old scripts/lean/examples/m1-try-docs-replay/old \
  --new scripts/lean/examples/m1-try-docs-replay/new \
  scripts/lean/examples/m1-try-docs-replay/logs
```

Compare the output with `expected.md` in this folder. Add `--json` for the machine-readable form.

## Inputs

| File | Bytes | What it stands for |
|---|---:|---|
| `old/demo/GUIDE.md` | 500 | the guide in the old revision's `.agents/docs` |
| `new/demo/GUIDE.md` | 350 | the same guide after it was shortened |
| `old/README.md`, `new/README.md` | 42 | each revision's docs index; the session never opens it |
| `logs/session-1.txt` | | one session that opens `.agents/docs/demo/GUIDE.md` twice |

## Worked result

```text
| demo | both | 2 | 1000 | 700 | 300 | 0 | 0 | 0 | 0 | 0 |
| Total | — | 2 | 1000 | 700 | 300 | 0 | 0 | 0 | 0 | 0 |

Paired estimate: saves 300 bytes (old 1000 − new 700) over 2 reads of files in both trees.
```

- The guide is in both revisions, so both opens are paired reads: 2.
- Old price: 2 opens × 500 bytes = 1000 bytes.
- New price: 2 opens × 350 bytes = 700 bytes.
- Saved: 1000 − 700 = 300 bytes, which is 2 × (500 − 350). Pricing only one visit would show 150.
- Old-only, new-only and unresolved reads: 0. Docs index reads: 0.

The figure is an estimate of guide bytes read, not startup context and not billed tokens.

## A real run

Replace the inputs with your own:

- `--old` and `--new`: the `.agents/docs` folders of two kit revisions, for example from a `git worktree add` of each.
- The log path: your session logs, in any format `usage.mjs` reads. A folder is read whole.

Keep real logs local: the report prints kit guide names and counts only, never log text or paths.
