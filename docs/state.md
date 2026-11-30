# State

Updated 2026-11-30. Main head 161d70b (read `git log origin/main` for the live head).

- **Automation:** Full (`docs/stack.md`). No GitHub Actions in the merge loop: checks run from the session (decision 27). The repo keeps `check-skills.yml`, `evals.yml` and `release.yml`; releases run only on the owner's go.
- **No freeze.** 0.9 means zero open issues. From 0.9 to 1.0 the owner tests and fixes. Small 0.7.x releases go out once or twice a day, on the owner's go only. 0.7.3 is published; 0.7.4 is next.
- **Who runs the loop:** a project-manager session on the owner's PC (Opus 5.5, high effort) under a CTO thread. Builders and reviewers are Codex (GPT-6.2 Sol) and Claude Sonnet 5.5 agents. The reviewer is never the builder. Checks run on a build box under one gate lock. Main is protected by a ruleset: every change goes through a pull request.

## Merged in this run (PR, issue, merge sha)
- #944 (#878, 62d3670), #963 (#953, 525ab89), #943 (#927, 2d19e5d), #946 (#851, baf685d), #928 (#925, 6ee4697), #964 (#960, b3552b2), #945 (#923, 548c193), #957 (#956, 161d70b).
- Release #962: 0.7.3 (6810513).

## Parked
- #875: PR #959 closed after three review rounds. Rebuild with real pnpm trees after the security set.

## In flight
- #965 (#926 timing tests; the owner approved changing AC-893-1, AC-882-4 and AC-847-1). #966 (#936). #967 (#949 figure labels; waits for the owner's look).
- Builds: #932 (PR #970), #954 (PR #968), #955 (PR #969).

## Next
- The security set #934-#942 (#933 is the owner's own setup step), #931, #930, the issues split from merged PRs (#958, #961, #947), then by priority.

## Waiting on you
1. Look at the figures in #967.
2. #933.

## Away (/afk), ended
- Since 2026-11-30 08:58 UTC, until the hard stop (scheduled 2026-11-30 19:03 UTC; the routine ran 18:49 to 18:52 UTC). Automation Full. Main 16be820 at the start.
- Queue, in order: #998 first; then the in-flight PRs #989, #1001, #965; then #996, #993, #908, #994, #995; then the security set #934-#942 (each with a threat list first); then #982-#984 (#982 is PR #989); then priority order.
- Limits: at 85% weekly usage no new Claude builders or reviewers; at 90% no new work. At a limit, wait for the reset (2026-12-06 13:00 UTC) and carry on. Never another account.
- Unattended rules: build, review and merge to main only. Never production, secrets, real data or money. No publish: releases wait for the owner. Pings only for critical blockers; everything else on #929.
- At the hard stop: no new builders, stop merging, let running work finish, run /retro once, land held insights records through one verified records PR, write the final state.
- Merged while away:
  - #989 (#982), #1010 (#998), #1009 (state note), #1024 (#1017), #965 (#926), #1028 (#936).
  - #1059 and #1058 (docs), #1052 (#1037), #1061 (#996), #1062 (#993), #1071 (#995), #1074 (insights records).
  - Releases on the owner go-ahead: 0.7.5 (#1027) and 0.7.6 (#1064); publishing waits on the owner.
- Parked while away, branches kept: #1001 (#938), #1031 (#996, then rebuilt as #1061), #1069 (#994).
- Open at the end: #1070 (#1056) in its cap round; #1075 (this retro).
- Ended by /back at 2026-11-30 19:50 UTC.
