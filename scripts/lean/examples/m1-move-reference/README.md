# m1-move-reference: extra bytes from a reference that grew

Synthetic example for `scripts/lean/reference-replay.mjs` (#3340 slice 2). One session opens a skill entry once and
its reference twice. Between the two kit trees the reference grows by 50 bytes and the entry stays the same. The
replay prices only the reference reads, so the 100 extra bytes (2 reads × 50 bytes) belong to the reference alone.

## Run it

From the repository root:

```sh
node scripts/lean/reference-replay.mjs \
  --before scripts/lean/examples/m1-move-reference/before/skills \
  --after scripts/lean/examples/m1-move-reference/after/skills \
  scripts/lean/examples/m1-move-reference/logs
```

Add `--json` for the same report as JSON.

## Inputs

| File | Bytes | Role |
|---|---:|---|
| `before/skills/demo/SKILL.md` | 129 | the entry, the same in both trees |
| `after/skills/demo/SKILL.md` | 129 | the entry, unchanged |
| `before/skills/demo/references/detail.md` | 30 | the reference before it grew |
| `after/skills/demo/references/detail.md` | 80 | the reference after it grew by 50 bytes |
| `logs/session-1.txt` | | one session: opens the entry once, then the reference twice |

## Worked result

```text
| demo | measured | 2 | 60 | 160 | -100 | 0 | 0 |
Measured saving: -100 bytes from 2 reference reads priced on both sides. Missing on a side: 0. Unresolved: 0.
```

- Reference reads: 2. The entry read is not counted here: entry reads belong to `entry-replay.mjs`.
- Before: 2 × 30 = 60 bytes. After: 2 × 80 = 160 bytes.
- Saved: 60 - 160 = -100. A negative saving means the reference grew: the same session reads 100 extra bytes, and
  all of them are the reference's. The 129-byte entry adds nothing to either side.
- Missing on a side and Unresolved are 0: every reference read was priced in both trees.

The figure is an estimate of reference bytes read, not startup context and not billed tokens.

## A real run

Replace the three inputs with your own:

- `--before` and `--after`: the `.agents/skills` folder of each kit revision, for example from a `git worktree add` of
  the commit before and after the change.
- The log path: your session logs, one session per file, in any format `usage.mjs` reads. A folder is read whole.

Keep real logs local: the report prints kit skill names and counts only, never log text or paths.
