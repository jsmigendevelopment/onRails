# State

Updated 2026-12-01. Main head 195a103c (read `git log origin/main` for the live head).

- **Automation:** Full (`docs/stack.md`). No GitHub Actions in the merge loop: checks run from the session (decision 27). Releases run only on the owner's go.
- **Releases:** 0.7.8 is tagged; publishing waits on the owner. Small 0.7.x releases go out once or twice a day, on the owner's go only.
- **Who runs the loop:** a project-manager session on the owner's PC under a CTO thread. Builders and reviewers are Codex and Claude agents; the reviewer is never the builder. Checks run on a build box under one gate lock. Main is protected by a ruleset: every change goes through a pull request.

## Merged today (PR, issue, merge sha)
- #1101 (#1053, 786631d7), #1104 (#1102, 26925e62), #1117 (#1110, fe221beb), #1127 (#1125, 18890c36), #1129 (#1124, 2760c8c1), #1137 (#1111, 76be4466), #1142 (#1140, 6c877fd0), #1122 (#1121, 195a103c).

## Parked
- #1123 (#1094): closed after the cap round, branch kept. #1094 is split into #1132-#1136.

## Waiting on you
1. #933 (the narrow token, your own setup step). Until then, unattended runs use your login in this repository only (decision 1121-1).

## Away (/afk)
- Since 2026-12-01 12:22 UTC, open-ended (the night). No hard stop. Automation Full. Main 195a103c at the start.
- Ended by /back at 2026-12-01 18:24 UTC. Normal rules again; automation stays Full.
- Queue, in order: the writing set #1112-#1116 (#1112 is PR #1141, in review); then #1132-#1136 (the #1094 split); then priority order.
- Unattended rules: build, review and merge to main only. Never production, secrets, real data or money. No publish: releases wait for the owner. Pings only for critical blockers; everything else on #929.

## Retro
- 2026-12-01, run-afk (`docs/retros/2026-12-01-run-afk.md`): review scope not in pr-review #1177; prompt hook clears an away #1175; board keeps resolved rows #1176; gatherer counts zero in a stale checkout #1178.
- Tool finding, no issue: on 2026-11-30, `~/.onrails` was writable by other accounts on this PC. Carried forward without a recheck on 2026-12-01. Workaround: the process registry skips it, and the owner fixes its access (`docs/retros/2026-11-30-run-afk.md`, Actions).
