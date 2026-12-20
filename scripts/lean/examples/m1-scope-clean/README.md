# Example: count only the finished job's orphan

A synthetic demonstration for issue #3341, slice 5 (AC-3341-5). It is not an observed release result.

A saved snapshot shows two live preview servers. One belongs to a job that had already finished. The other belongs to a job still running. Only the finished job's server is an orphan. The count reads the saved file only and starts no processes.

## Run it

From the repository root:

```sh
node --import ./scripts/lean/examples/m1-scope-clean/no-processes.mjs scripts/lean/orphan-counts.mjs scripts/lean/examples/m1-scope-clean/snapshot.json
```

`no-processes.mjs` makes any process start or `process.kill` throw, so the run fails if the count tries to start or signal a process. Leave out `--import ...` for a plain run. Add `--json` for machine-readable output.

## Worked result

```
| Window | Snapshots | Live | Orphans | Owned | Unmatched |
|---|---|---|---|---|---|
| all | 1 | 2 | 1 | 1 | 0 |
```

- **Live 2:** both saved records match a saved live process with the same pid and start time.
- **Orphans 1:** the `demo-finished-job` server. Its job ended at 10:00, before the 12:00 snapshot.
- **Owned 1:** the `demo-ongoing-job` server. Its job has no end time, so it is still owned, not an orphan.
- **Unmatched 0:** every live record has a job in `tasks`.

If you counted every live process, you would get 2 orphans. The correct answer is 1. The pids (4190001, 4190002) are made up and are not running on your machine. The count still shows them as live because it reads liveness from the snapshot, never from the system.

## Use your own data

Replace `snapshot.json` with your own file in the same shape:

- `snapshots[].procs`: the registry records saved from `procs.mjs` at that moment (`pid`, `start`, `session`, ...).
- `snapshots[].live`: the processes that were running at that moment, as `{ pid, start }`.
- `snapshots[].at`: when the snapshot was taken, in ISO UTC.
- `tasks`: one entry per job session, with `endedAt` in ISO UTC, or `null` while the job runs.
- Optional `windows`: named `{ start, end }` ranges, such as `before` and `after`, to compare. Without it, every snapshot counts in one `all` window.

The output holds counts only: no ids, commands, paths or sessions.
