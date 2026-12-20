# m1-move-task: net change of one paired task

Synthetic example for `scripts/lean/read-paths.mjs` (#3340 slice 3). One task is run before and after a move: detail
leaves a skill entry and lands in a reference. The entry gets 100 bytes smaller, and the task now also opens a
70-byte reference, so the task's required reads drop by 30 bytes in total.

## Run it

From the repository root:

```sh
node scripts/lean/read-paths.mjs \
  --old-skills scripts/lean/examples/m1-move-task/old/skills --old-logs scripts/lean/examples/m1-move-task/old/logs \
  --new-skills scripts/lean/examples/m1-move-task/new/skills --new-logs scripts/lean/examples/m1-move-task/new/logs
```

Add `--json` for the same report as JSON.

## Inputs

| File | Bytes | Role |
|---|---:|---|
| `old/skills/demo/SKILL.md` | 200 | the entry before the move, detail inline |
| `new/skills/demo/SKILL.md` | 100 | the entry after the move |
| `new/skills/demo/references/detail.md` | 70 | the moved detail |
| `old/logs/task-1.txt` | | the task before: opens the entry |
| `new/logs/task-1.txt` | | the same task after: opens the entry, then the reference |

The two logs share the path `task-1.txt`, which is what pairs them.

## Worked result

```text
Required reads: 200 bytes before, 170 bytes after, change -30 bytes over 1 paired tasks.
Measured pairs: 1. Unavailable pairs (an unpriced read): 0. Unmatched tasks: 0 old only, 0 new only.
```

- Before: 200 entry bytes.
- After: 100 entry bytes + 70 reference bytes = 170.
- Change: 170 - 200 = -30. The entry saved 100 bytes, the new reference read gave back 70, and the task as a whole
  reads 30 bytes less. A negative change means the task reads less after the move.

The figure is an estimate of skill-file bytes the task opens, not startup context and not billed tokens.

## A real run

Replace the four folders with your own:

- `--old-skills` and `--new-skills`: the `.agents/skills` folder of each kit revision, for example from a
  `git worktree add` of the commit before and after the move.
- `--old-logs` and `--new-logs`: one task log per file, from runs on each revision, in any format `usage.mjs` reads.
  Give the same task the same relative file name on both sides. A task on one side only is reported as unmatched.

Keep real logs local: the report prints counts only, never task names or log text.
