# m1-move-entry: saved bytes from an entry that shrank

Synthetic example for `scripts/lean/entry-replay.mjs` (#3340 slice 1). One session opens a skill entry three times and
its reference once. Between the two kit trees one rule moves out of the entry into the reference, and the entry
shrinks by 80 bytes. The replay prices only the entry reads, so the 240 saved bytes (3 reads × 80 bytes) belong to the
entry alone. The reference read is counted but never priced.

## Run it

From the repository root:

```sh
node scripts/lean/entry-replay.mjs \
  --before scripts/lean/examples/m1-move-entry/before/skills \
  --after scripts/lean/examples/m1-move-entry/after/skills \
  scripts/lean/examples/m1-move-entry/logs
```

Add `--json` for the same report as JSON.

## Inputs

| File | Bytes | Role |
|---|---:|---|
| `before/skills/demo/SKILL.md` | 221 | the entry before the rule moved out |
| `after/skills/demo/SKILL.md` | 141 | the entry after it shrank by 80 bytes |
| `before/skills/demo/references/detail.md` | 30 | the reference before the rule moved in |
| `after/skills/demo/references/detail.md` | 82 | the reference after the rule moved in |
| `logs/session-1.txt` | | one session: opens the entry three times and the reference once, in a separate call |

## Worked result

```text
| demo | 3 | 221 | 141 | 240 |
Measured saving: 240 bytes from 3 entry reads. Reference reads excluded: 1.
```

- Entry reads: 3. Before: 221 bytes. After: 141 bytes. Each read saves 80 bytes.
- Saved: 3 × (221 - 141) = 240 bytes, all of them the entry's.
- Reference reads excluded: 1. The reference grew by 52 bytes, but its read is left out of this figure on purpose:
  reference reads belong to `reference-replay.mjs`, and the net for the whole task to `read-paths.mjs`
  (see `m1-move-task`).

The figure is an estimate of entry bytes read, not startup context and not billed tokens.

## A real run

Replace the three inputs with your own:

- `--before` and `--after`: the `.agents/skills` folder of each kit revision, for example from a `git worktree add` of
  the commit before and after the change.
- The log path: your session logs, one session per file, in any format `usage.mjs` reads. A folder is read whole.

Keep real logs local: the report prints kit skill names and counts only, never log text or paths.
