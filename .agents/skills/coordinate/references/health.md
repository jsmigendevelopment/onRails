# Health check and stuck-PR doctor (#2393)

Autopilot only. Three scripts, one state folder (`ONRAILS_HEALTH_DIR`, default `~/.onrails/health`). None of them calls a model.

## The check

Run it from cron or a system timer on the box, outside every agent session, so it can't fail together with them:

```sh
node .agents/skills/coordinate/scripts/health-collect.mjs && node .agents/skills/coordinate/scripts/health.mjs check
```

- `health-collect.mjs` reads each project in `projects.json` over REST (`gh api`, never GraphQL): open PRs, recent merges and the `status:ready` count. It also reads each role's process (`pgrep -f <pattern>`) and the PM log's last line. It writes `snapshot.json`, then `last-sweep.json`, only after it has tried every project.
- `health.mjs check` prints:
  1. the waste alarm: the same action on one PR 3 or more times in 2h, rate-limit hits and no-op rounds. A repeat fails the check (exit 1) and names the PR; `health.mjs waste` runs that alarm alone;
  2. the sweep's age, or `sweep overdue` after two intervals;
  3. one line per project: lane state, hours since the last merge, open PRs, PRs untouched over 2h, stuck PRs, process status and the PM's last log line.
- **No false calm.** A source that failed to read prints `unknown since <time>`, never 0.
- **Stall clocks run only while ready work exists.** A lane with no ready work is `idle`. A paused lane (its `paused_file` exists) is `paused`. A lane is `stalled` when it has ready work and no merge for 3h.
- **A live process is not progress.** Processes are shown. Only a merge counts as progress.

`projects.json`:

```json
{ "interval_min": 10, "projects": [{ "name": "app", "repo": "owner/app",
  "processes": { "pm": "<pgrep -f pattern>", "merger": "...", "worker": "..." },
  "pm_log": "/path/to/pm.log", "paused_file": "/path/to/paused" }] }
```

## The no-op cap

Every fix round records its outcome: `health.mjs record --repo <r> --pr <n> --action fix --head <sha> --outcome noop|changed`. A rate-limited call records `--outcome rate-limit`. Before a fix round, ask `health.mjs fix-gate --repo <r> --pr <n> --head <sha>`:

- `fix`: run the round.
- `review`: one round at this head already found nothing to fix. Send the PR to review, not to another fix round.
- `blocker`: two rounds found nothing. Run no more fix rounds. In the same step, give the PR the terminal label: `node .agents/skills/coordinate/scripts/blocked.mjs --repo <r> --pr <n> --head <sha> --reason "two no-op fix rounds"`. Then the doctor decides.

## The terminal label (#2429)

`status:blocked` is the one label the worker and the sweep agree on. `blocked.mjs` adds it and posts one `Blocked @ <sha>: <reason>` comment. At that head, `merge-ready.mjs` prints `hold` and queues no fix or review, and the dispatcher starts none for a PR record with `blocked: true`. Only a new head clears it: the next sweep removes the label, prints `release`, and the PR goes back to review once. A label with no trusted `Blocked` line stays for a person.

## The doctor

Start it only when `check` exits 1 with a stuck PR: open over 24h, or labelled `needs-human`, `blocker` or `status:blocked`. A waste repeat alone gives it nothing to do. `doctor.mjs plan` gives one action per stuck PR. Do exactly that one action:

| Action | Do |
|---|---|
| `close` | Close it as superseded by the merged PR it names. |
| `owner` | Nothing. Credentials, money, publishing and deletion stay with the owner. No comment. |
| `decide` | Answer the needs-human question or the blocker from the library (`research` skill). An owner-only question is `owner` instead. |
| `merge` | Merge at exactly the head it checked: `gh api -X PUT repos/<r>/pulls/<n>/merge -f sha=<head>`. |
| `fix` | Fix the findings, record the round, and send the PR back to review. |
| `review` | Send it back to review. |

Then post the PR's one comment: `doctor.mjs done --repo <r> --pr <n> --action <a> --head <sha> [--replaced-by <n>] [--note "<decision and its source>"] --post`. It refuses a second comment on the same PR at the same head.
