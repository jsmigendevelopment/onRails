# State

Updated 2026-11-29 (builder for #903) by a helper for the coordinator (session_01TbAsgtVhPoLGTcFKYk4Hk1).

- **Automation:** Full (decision 259-1; `docs/stack.md`, #360). Kit-repo reviews: decision 28, so the one code review writes the `Weakening review:` line.
- **Who runs the loop:** from 2026-11-29 the coordinator and lane R (the independent reviewer) both run from the cloud session `session_01TbAsgtVhPoLGTcFKYk4Hk1`, on the account labelled "personal". Workers run Sonnet 5.5 high; the coordinator runs Opus 5.5 medium. Reviewer and builder are always separate agents.
- **Limits:** at most 2 builder or reviewer agents at once. Stop starting new work at 90% of the weekly usage limit and record it here. Weekly usage: **unknown** (the cloud session can't read it; the owner reports it). No GitHub Actions at all (decision 27); `release.yml` and the release tests run only on the owner's go.
- **Loop timer:** one-shot send_later fallback, re-armed about hourly, plus fixed one-shots armed in this session: freeze 23:00 UTC, rehearsal 01:00, bump build 03:00, Monday recheck 13:00, published-package check 15:00. A new session runs `node .agents/skills/coordinate/scripts/timer.mjs status`, then `should-arm`, before it arms anything.
- **Main:** 348a1eb when this was written (read `git log origin/main` for the live head). Last full record: pass @ 01ac9e75cb8990985c715beac8f4eb2775251d39 (`check-skills`, green on Node 22 and 24.22.3).

## Release v0.9.0 (issue #783)
- **Freeze:** Sunday 2026-11-29 23:00 UTC. The candidate commit is posted on #783 and #780 by Monday 2026-11-30 01:00 UTC (8 pm ET Sunday). The #780 rehearsal PR is not opened yet; it comes after the freeze.
- **Bump:** #782 (0.9.0, keeps the "beta" label, per the owner) is reviewed and left unmerged by Monday 2026-11-30 04:00 UTC (11 pm ET Sunday). Its PR is not opened yet; it comes after the freeze.
- **Timeline:** freeze 23:00 UTC 11-29; candidate and rehearsal R2 at 01:00; bump build 03:00 and R3 at 04:00 (unmerged); Monday 13:00 recheck, 15:00 R4.
- **Monday 2026-11-30:** merge, tag and publish through `release.yml` only on the owner's go.
- **Merged so far for v0.9.0 (not every PR; issue, PR, merge sha):** #401 (#495, 1fc4c33), #601 (#790, 18c1399), #606 (#769, b8fb32d), #633 (#777, 281d4b5; #798, e7151d1), #521 (#797, 048cbe2), #779 (#806, cddaf67), #284 (#811, feb862d), #801 (#802, defeab1), #803 (#810, bb177a0), #812 (#818, 7dcbedd), #813 (#819, a41aea1), #814 (#823, 00e7ed5).

## Merged 11-29 (PR numbers)
- #853 macOS lsof working-folder reader, Windows can't-tell test, auto-counted `--running`. #852 standalone `/retro` skill with a plain-code gatherer. #848 suspicious-code check in the TanStack Start pack (part 1 of #838). #855 static-decode review rule, risky lane for allow lines, four-part agent rule.
- #859 red-on-main fix: linear `read()`, deep-nesting cap, helper specifier resolution. #865 procs wait on a broken registry; macOS lsof reader hardened. #867 retro gatherer inputs hardened. #873 lane check reaches above allows, any-case allow token, scanner `)=>` fix.
- #876 install-script scan reads only a package's own bins. #881 lane check ignores the allow token in prose. #885 retro strict `--since/--until/--now` parsing. #888 supply-chain scan in the monorepo pack, marks for astro and electron copies.
- #890 `turbo.json` and `scripts/suspicious/` count as check files. #891 install-script scan: env flag clusters, more wrappers, config above a package. #894 long-option prefixes, a flag spec per wrapper. #897 path-qualified wrappers, dynamic flag values.
- #900 dynamic `NAME=value` after a wrapper fails closed, wrapper words match in any case. #895 eval/Function gap linear. #901 retro refuses empty `--until` and `--now`. #902 a line comment in the eval/Function gap is part of the gap.

## Parked (needs-human)
- #877 and #884: scope question, recommended A. #875: invert two #876 assertions, recommended A. #878: should a no-patch file count as risky; recommended A (risky). #857: needs the owner's OK to change two AC-815-2 assertions. #864: `lsof -F0` plus a real-Mac check.

## Open next
- #887 (after #884). #879 (after #877). Parents #860 and #863. Then the backlog by priority (`gh api` issues with `priority:` labels). #851 and #817 are priority 3.

## Process rules learned 11-29
- Review cap: 2 rejected rounds, then a fresh stronger-model builder; 3, then split or park.
- `Lane: risky` needs a lane R Security review line before squash.
- Never run `insights.mjs land` while #834 is open.
- `scripts/suspicious/` and `turbo.json` are check files (weakening review).
- Commit trailers name the model that actually ran.

## Usage
- Weekly usage: unknown (can't be read from the cloud session).

## Waiting on you
1. Delete the hostile outside comment on #843 (nobody fetches its link).
2. Merge the records PR #834: 300+ held review records stay outside the repo until then.
3. Close the stale draft PRs.
4. #817: SHA pinning (no Actions at all, decision 27, so say whether to close it). #851: retro lines out of /back.
5. The site repo's #136: the DNS move for the site, for the owner's local thread.
6. The site's security mailbox: the new address.
7. The site repo's other open items.

## Gotchas
- /tmp was wiped once on 11-28 at about 05:55 UTC. `/tmp/code-sign` (commit signing) came back at 07:30. If it goes missing, pause builds. Never turn signing off without the owner's yes.
- GitHub ignores the CHANGELOG union driver, so update-branch can return 422. Then merge locally, then carry.
- Never pass unknown flags to `insights.mjs land`: it ignores them and opens a PR.
- `mark-check.mjs` is refused by the proxy (403); the `Checks:` comment is the record. `agent-files.mjs gate` passes on the code review's `Weakening review: pass @ <head>` line, with no label.
- Builders' cloud checkouts can be older than main: brief them to branch from fresh `origin/main` (#361).
