# State

MVP goal: Generate a TanStack app, add a tasks list, save an edit and reopen the list with the edit intact. A failed setup must leave the app ready to retry.

## December 16 · kit status

- **Main** at `76791dc5` is on hold. Only the repair for #2330 may merge until the failing cases pass on main. [Coordination record](https://github.com/jsmigendevelopment/onRails/issues/1228#issuecomment-7779048312).
- **Daily proof** failed on a fresh install. `pnpm new:module tasks` reached ESLint without Worker types, left 21 new files and three edits, then refused to retry. #2329 addresses the missing types. #2330 covers rollback. Running `pnpm cf-typegen` first on a clean install produced the migration and all 18 tasks tests passed, including three against local D1.
- **Next** comes 0.8.3 after green main, followed by #2331 for dispatch and #2332 for progress signals. Keep the list PRs #2326 and #2329 available for independent approval.
- **Merge gate** follows [decision 2330-1](decisions/2330-1.md). The coordinator on agentbox owns the queue on #1228. Reviews stay independent.

## Maintenance ledger

Record guard, trust, evidence and process follow-ups here while work is frozen. Hardening can account for at most one in five merges.

- 2026-12-16 · #2100 prevents the registry from starting test servers in the sandbox. Some CLI fixtures also reject the sandbox's Git marker under `/tmp`. Recheck on a host with a writable temporary folder outside a checkout.
- 2026-12-16 · #2333, #2334, #2336 and #2338–#2341 are deferred. Check #2337 against #2326 before scheduling duplicate loader work. #2335 needs a separate assessment of possible data exposure before any work on failure records.

## Earlier snapshots

As of 2026-12-02 20:17 UTC · main ea8f6a81 (read `git log origin/main` for the live head).

- **Automation:** Full (`docs/stack.md`). No GitHub Actions in the merge loop: checks run from the session (decision 27). Releases run only on the owner's go.
- **Releases:** 0.7.9 is tagged. Publishing waits on the owner. Small 0.7.x releases go out once or twice a day, on the owner's go only.
- **Who runs the loop:**
  - A CTO thread sits over three coordinator sessions, one per dispatch lane (`coord:a`, `coord:b`, `coord:c`). Coordinator A reviews, gates and merges every lane's pull requests.
  - Claims carry `mod:<path>` labels, so the lanes don't touch the same files (#1234).
  - Builders and reviewers are Codex and Claude agents. The reviewer is never the builder.
  - Checks run under one gate lock on a gate machine. While Codex is signed out, a quiet build box can run one gate alongside it.
  - Main is protected by a ruleset: every change goes through a pull request.
- **Blocker:** Codex is signed out on the build box (token revoked, 2026-12-02 13:52 UTC). Until it's signed in again, Claude agents build and review.

## Recent merges (PR, issue; read `git log origin/main` for the full list)
- #1300 (#1266), #1287 (#1270), #1290 (part 1 of #1232), #1274 (#1273), #1305 (#1289), #1320 (#1143), #1317 (#1315), #1328 (#1325), #1331 (#1234), #1337 (#1326), #1327 (#1133), #1339 (#1265), #1343 (#1306), #1357 (#1255), #1361 (#1346), #1358 (#1135), #1341 (#1128), #1316 (#1154), #1366 (#1191), #1334 (#1138), #1368 (#1363), #1376 (#1348), #1372 (#1157, ea8f6a81).

## Open pull requests
- #1347 (this refresh), #1360 (#1206), #1369 (#1144), #1373 (#1176), #1374 (#1232), #950 (the 0.9.0 release, held).

## Parked
- #1232: the owner dropped the writers waiver (decision 1232-2, added by PR #1374). Cloud coordinators use issue text the dispatcher verified on #1228.

## Waiting on you
1. Sign Codex in again on the build box.
2. #933 (the narrow token, your own setup step). Until then, unattended runs use your login in this repository only (decision 1121-1).

## Away (/afk)
- Since 2026-12-01 12:22 UTC, open-ended (the night). No hard stop. Automation Full. Main 195a103c at the start.
- Ended by /back at 2026-12-01 18:24 UTC. Normal rules again; automation stays Full.
- Queue, in order: the writing set #1112-#1116 (#1112 is PR #1141, in review); then #1132-#1136 (the #1094 split); then priority order.
- Unattended rules: build, review and merge to main only. Never production, secrets, real data or money. No publish: releases wait for the owner. Pings only for critical blockers; everything else on #929.

## Retro
- 2026-12-01, run-afk (`docs/retros/2026-12-01-run-afk.md`): review scope not in pr-review #1177; prompt hook clears an away #1175; board keeps resolved rows #1176; gatherer counts zero in a stale checkout #1178.
- Tool finding, no issue: on 2026-11-30, `~/.onrails` was writable by other accounts on this PC. Carried forward without a recheck on 2026-12-01. Workaround: the process registry skips it, and the owner fixes its access (`docs/retros/2026-11-30-run-afk.md`, Actions).
- 2026-12-10, run-since-12-01 (`docs/retros/2026-12-10-run-since-12-01.md`): timing tests stop the gate #1727; threads stop without notice #1665; no retro outside /back and /afk #930; retro step 2 needs GraphQL #1779; gatherer counts 0 reviews #1355.
