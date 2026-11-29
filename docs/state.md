# State

Updated 2026-11-29 05:20 UTC by a helper for the coordinator (session_01TbAsgtVhPoLGTcFKYk4Hk1).

- **Automation:** Full (decision 259-1; `docs/stack.md`, #360). Kit-repo reviews: decision 28, so the one code review writes the `Weakening review:` line.
- **Who runs the loop:** from 2026-11-29 the coordinator and lane R (the independent reviewer) both run from the cloud session `session_01TbAsgtVhPoLGTcFKYk4Hk1`, on the account labelled "personal". Workers run Sonnet 5.5 high; the coordinator runs Opus 5.5 medium. Reviewer and builder are always separate agents.
- **Limits:** at most 2 builder or reviewer agents at once. Stop starting new work at 90% of the weekly usage limit and record it here. Weekly usage: **unknown** (the cloud session can't read it; the owner reports it). No GitHub Actions on private repos.
- **Loop timer:** one-shot send_later fallback, re-armed about hourly, plus fixed one-shots for the freeze, the rehearsal, the bump, the Monday recheck and the published-package check. A new session runs `node .agents/skills/coordinate/scripts/timer.mjs status`, then `should-arm`, before it arms anything.
- **Main:** 01ac9e75cb8990985c715beac8f4eb2775251d39. Checks: pass @ 01ac9e75cb8990985c715beac8f4eb2775251d39 (`check-skills`, green on Node 22 and 24.22.3).

## Release v0.9.0 (issue #783)
- **Freeze:** Sunday 2026-11-29 23:00 UTC. The candidate commit is posted on #783 and #780 by 01:00 UTC; the #780 rehearsal follows.
- **Bump:** #782 (0.9.0, keeps the "beta" label, per the owner) is reviewed and left unmerged by 04:00 UTC.
- **Monday 2026-11-30:** merge, tag and publish through `release.yml` only on the owner's go.
- **Merged today for v0.9.0 (PR, merge sha):** #401 (#495, 1fc4c33), #601 (#790, 18c1399), #606 (#769, b8fb32d), #633 (#777, 281d4b5; #798, e7151d1), #521 (#797, 048cbe2), #779 (#806, cddaf67), #284 (#811, feb862d), #801 (#802, defeab1), #803 (#810, bb177a0), #812 (#818, 7dcbedd), #813 (#819, a41aea1), #814 (#823, 00e7ed5).

## Waiting on you
1. onRails-Marketing #136: the DNS move for the site, for the owner's local thread.
2. The site's security mailbox: the new address.

## Gotchas
- /tmp was wiped once on 11-28 at about 05:55 UTC. `/tmp/code-sign` (commit signing) came back at 07:30. If it goes missing, pause builds. Never turn signing off without the owner's yes.
- GitHub ignores the CHANGELOG union driver, so update-branch can return 422. Then merge locally, then carry.
- Never pass unknown flags to `insights.mjs land`: it ignores them and opens a PR.
- `mark-check.mjs` is refused by the proxy (403); the `Checks:` comment is the record. `agent-files.mjs gate` passes on the code review's `Weakening review: pass @ <head>` line, with no label.
- Builders' cloud checkouts can be older than main: brief them to branch from fresh `origin/main` (#361).
