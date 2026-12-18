# State history

Earlier `docs/state.md` text, moved here by #2551 so the SessionStart hook reads only current work. Newest first. Current state: [`docs/state.md`](state.md).

## 2026-12-18: Lean core plan lines, moved by #2739

- **Goal link:** [milestone 12](https://github.com/jsmigendevelopment/onRails/milestone/12).
- **Work:** #2480 removes the code generators. #2481 classifies every rule, skill and `AGENTS.md` section: keep, enforce or cut. #2482 enforces the needed-but-ignored rules and proves they hold.
- **Scope:** the [December 18 scope change](https://github.com/jsmigendevelopment/onRails/issues/1228#issuecomment-7841609924) replaces the generator plan. No new generator work.

## Until 2026-12-18: the generator MVP and the 2026-12-02 snapshot

MVP goal: Generate a working TanStack list on the first try, edit two rows without a failed save undoing the other edit, and see which version reached test.

- Start with #2324 for independent row edits and #2325 for first-run module generation. #2145 reports deployments to Uplink and separates acceptance runs from real use.
- Freeze unrelated hardening, polish and process changes. Keep direct data loss, secret leaks and broken builds in scope. The kit runs locally. Publishing a release stays with the owner.
- Live queue and handoffs are on #1228. The snapshot below is historical.

### To try

- #2327 (#2145) merged on December 16. In a local kit from main, follow the Uplink steps in the coordinate skill's `board.md`. Record the test deployment and acceptance run with the same commit. Check that only two distinct real runs count as repeat use.

### Previous snapshot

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

### Recent merges (PR, issue; read `git log origin/main` for the full list)
- #1300 (#1266), #1287 (#1270), #1290 (part 1 of #1232), #1274 (#1273), #1305 (#1289), #1320 (#1143), #1317 (#1315), #1328 (#1325), #1331 (#1234), #1337 (#1326), #1327 (#1133), #1339 (#1265), #1343 (#1306), #1357 (#1255), #1361 (#1346), #1358 (#1135), #1341 (#1128), #1316 (#1154), #1366 (#1191), #1334 (#1138), #1368 (#1363), #1376 (#1348), #1372 (#1157, ea8f6a81).

### Open pull requests
- #1347 (this refresh), #1360 (#1206), #1369 (#1144), #1373 (#1176), #1374 (#1232), #950 (the 0.9.0 release, held).

### Parked
- #1232: the owner dropped the writers waiver (decision 1232-2, added by PR #1374). Cloud coordinators use issue text the dispatcher verified on #1228.

### Waiting on you
1. Sign Codex in again on the build box.
2. #933 (the narrow token, your own setup step). Until then, unattended runs use your login in this repository only (decision 1121-1).

### Away (/afk)
- Since 2026-12-01 12:22 UTC, open-ended (the night). No hard stop. Automation Full. Main 195a103c at the start.
- Ended by /back at 2026-12-01 18:24 UTC. Normal rules again; automation stays Full.
- Queue, in order: the writing set #1112-#1116 (#1112 is PR #1141, in review); then #1132-#1136 (the #1094 split); then priority order.
- Unattended rules: build, review and merge to main only. Never production, secrets, real data or money. No publish: releases wait for the owner. Pings only for critical blockers; everything else on #929.

### Retro
- 2026-12-01, run-afk (`docs/retros/2026-12-01-run-afk.md`): review scope not in pr-review #1177; prompt hook clears an away #1175; board keeps resolved rows #1176; gatherer counts zero in a stale checkout #1178.
- Tool finding, no issue: on 2026-11-30, `~/.onrails` was writable by other accounts on this PC. Carried forward without a recheck on 2026-12-01. Workaround: the process registry skips it, and the owner fixes its access (`docs/retros/2026-11-30-run-afk.md`, Actions).
- 2026-12-10, run-since-12-01 (`docs/retros/2026-12-10-run-since-12-01.md`): timing tests stop the gate #1727; threads stop without notice #1665; no retro outside /back and /afk #930; retro step 2 needs GraphQL #1779; gatherer counts 0 reviews #1355.
