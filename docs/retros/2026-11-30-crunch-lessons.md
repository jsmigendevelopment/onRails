# Crunch lessons, 2026-11-29/30

A focused push on the kit itself: one owner-facing coordinator thread, one project-manager thread running builders and reviewers, coding agents on a shared Linux build machine. In about nine hours it merged 14 PRs and shipped two releases (0.7.3, 0.7.4). These are the lessons worth keeping, written so the next run does not pay for them again.

Each lesson: **Rule** → **Why** → **How** → **Verify** → **Gotchas** → **Evidence**, with a confidence label: **measured here** (seen in this run, with the numbers given), **incident** (it happened once and was fixed), or **unverified** (a design not yet proven).

## 1. Cap open pull requests and drain before building

- **Rule:** keep about 4–6 open code PRs. At the cap, every worker reviews, fixes and merges; no new builders. Never assign an issue whose files overlap an open PR.
- **Why:** each merge moves main, so every queued PR needs a catch-up merge, a new gate and a re-check. With many open PRs that work multiplies and approvals go stale.
- **How:** the coordinator counts open non-draft PRs before starting a builder and compares the new issue's likely files with every open PR's file list. Tracked in #931.
- **Verify:** the open-PR count stays at or under the cap all run; every catch-up conflict is in shared or generated files only.
- **Gotchas:** with every capped PR in a fix round, builders sit idle. The cap moves the bottleneck to review rounds; fix those separately (lesson 2).
- **Evidence:** open PRs stayed between 4 and 7 all night; every catch-up conflict was in the changelog, the kit manifest or the version footer, settled by rebuilding the file. An uncapped run elsewhere reached 14 open PRs with conflicts in code. **measured here**

## 2. Judge a security PR by its own scope; new ways in become new issues

- **Rule:** triage risky-lane findings against four merge blockers: a regression against main for any input, a bypass of something the PR or its issue says it covers, a weakened test, or a broken check. Mandatory security stops still apply. Other ways in become new issues at the parent's priority, listed in the verdict.
- **Why:** an open-ended "find any way past this" review never converges. A determined reviewer always finds one more layer, so each round rejects for something new.
- **How:** a scope header at the top of every risky reviewer's brief; the verdict states "No regression against main: yes/no". Tracked in #993.
- **Verify:** rounds per risky PR fall; findings outside scope show up as new issues, not rejections.
- **Gotchas:** a regression against main or a bypass of the PR's own claim must still block, or the rule lets real holes merge. Splitting findings adds issues to the backlog; each is small and clear.
- **Evidence:** the trust-rule PR (#928) took seven rounds, each finding a deeper hole, until this rule was applied; then it merged. The agent-identity PR (#970) merged on its first review under the rule and filed one out-of-scope finding as #997. The first command guard (#966) was rejected three times before the rule existed. **measured here**

## 3. A threat list before building, and the builder attacks its own change

- **Rule:** every risky-lane issue gets a short threat list before a builder starts: inputs and attack classes covered, the stance (fail closed or tripwire), what is not covered, and known attacks the build must make fail. The builder then tries to break its own diff before opening the PR and lists what it tried.
- **Why:** it defines "done" before the build, so the review has a fixed target, and it catches the obvious holes before review.
- **How:** written on the issue by the coordinator; the self-attack list goes in the PR body. Tracked in #993 and #372.
- **Verify:** the first review finds fewer blockers inside the threat list.
- **Gotchas:** a missed threat class can go to a follow-up under the triage rule in lesson 2. Mandatory security stops still apply. For example, `pr-security` rejects opaque code that cannot be understood without running it when no sandbox is available.
- **Evidence:** the self-attack on the `ci local` fix (#989) found an older, real bug in every published version: a manifest path could make `update` delete a file outside the project (#998). **measured here**

## 4. Give the coding model no credentials

- **Rule:** run the coding agent as a separate user that cannot read the owner's home folder, GitHub login or SSH keys, inside its own sandbox with the network off. All pushes, merges and GitHub calls stay with the owner-side driver.
- **Why:** inside the sandbox a run could still read the GitHub token file. With network on, a misbehaving or prompt-injected run could push or merge.
- **How:** a credential-less user with its own toolchain and a shared work folder (group-writable, setgid); one sudo rule lets the owner start only that user's wrapper. Launchers `cd` into the work folder first, since the user cannot enter the owner's home.
- **Verify:** from inside a run, listing the owner's home and reading the token file are both denied, and the network is unreachable.
- **Gotchas:** that night, the tests ran the code the agent wrote unsandboxed as the owner. Follow the coordinator's gate and its sandbox and fallback rules; where the gate falls back to running unsandboxed, skim each diff for token reads, network calls and changes to scripts first, and never run install lifecycle scripts on a builder branch. Do not stop runs with `pkill -f` on a pattern that also matches your own ssh command.
- **Evidence:** isolation tested from inside a run: `whoami` was the new user, the home folder and token file were denied, a network request failed. **measured here**

## 5. Isolate the test gate, and compare against main on the same machine

- **Rule:** the full gate runs in a fresh checkout at the exact commit, with a private `HOME`, `TMPDIR` and cache folder, umask 022, the bundle built first, then all tests and evals, compared against main's run on the same machine. One gate per machine at a time.
- **Why:** a shared build machine leaks state between runs and produces failures that are not real.
- **How:** a gate script (#996); until then, a private `TMPDIR` outside `/tmp` and `~/.cache`, and a lock.
- **Verify:** the same commit gives the same result twice, and main's baseline has a known, short failure list.
- **Gotchas:** four separate causes of false failures were found: the coding agent's sandbox leaves empty `.git`, `.agents` and `.codex` folders in `/tmp` and `~/.cache`, which tests read as "inside a repo"; a long-lived terminal server started with umask 002 made later runs' temp folders group-writable; parallel suites pushed one-second timing tests over their limits; a hand-written gate command skipped building the bundle. Each cost an hour or more.
- **Evidence:** failure counts on one commit swung from 2 to 178 before these were fixed. **measured here**

## 6. The gate includes the evals

- **Rule:** every PR's gate runs the eval tests, not only the unit tests.
- **Why:** the hosted eval job only does a dry run, so a change that breaks eval scenarios can merge green.
- **How:** add the eval run to the coordinator's gate (#994, #996).
- **Verify:** main's evals are at zero failures and stay there.
- **Evidence:** the trust-rule merge made `init` write a new folder; the evals' "no edits" check failed on 7–9 of 87 scenarios on main until #981 fixed it. **incident**

## 7. Timing tests measure growth, not a fixed wall-clock limit

- **Rule:** to prove a scan is linear, measure CPU time at two input sizes far apart (32x), take the minimum of several runs, and require growth well under quadratic, with a generous absolute backstop. Warm up first and never accept a zero reading.
- **Why:** a one-second wall-clock limit fails at random on a slower runner and blocks releases.
- **How:** #926 / #965. Changing an existing assertion needs the owner's named OK.
- **Verify:** 30+ runs beside a full suite with no failure, and quadratic and mixed substitutes fail every time.
- **Gotchas:** the first growth design (8x threshold at 4x input) let a mixed scan through and a real scan reached 16.9x; a calibration step later read 0 µs about 1 run in 80.
- **Evidence:** one check took 1.13–1.14 s on the hosted Node 22 runner on every attempt and failed the publish job for both 0.7.3 and 0.7.4, each needing reruns and a second owner approval. **measured here**

## 8. Releases on a machine with a package age rule

- **Rule:** expect a just-published version to be refused for a day by a minimum-release-age firewall, and say so plainly instead of failing with a raw 403.
- **Why:** a package firewall that blocks versions younger than 24 hours is a sensible defence, and it applies to the owner's own package too.
- **How:** `/update` reports the rule and changes nothing (#973). Releasing twice a day means the owner's machines always trail by a day unless the package is exempted.
- **Evidence:** `/update` on the owner's machine got "published 0 hours ago, under the 24-hour minimum" for 0.7.3. **measured here**

## 9. Kickoff choices reach main before the first PR

- **Rule:** the automation level and other kickoff answers reach main before any PR. Ask once for decisions made at kickoff, and ask later for approvals `AGENTS.md` still requires for releases, production, money and secrets.
- **Why:** a plan PR that both sets Full automation and changes agent files cannot pass the agent-files gate, which reads the level from main.
- **How:** #1006 (one opening round of checks and questions) and #1008 (the level on main first, from a person-originated decision row).
- **Evidence:** a new project stalled on its plan PR until the owner merged it by hand. **incident**

## 10. Restoring old text means auditing every statement

- **Rule:** when bringing back an older document, check every statement against today's code before review, not two at a time in review.
- **Why:** an older README describes an older kit; each review found two more stale sentences.
- **Evidence:** the README restore took four review rounds; the audit passed with dozens of statements checked. **measured here**

## 11. Never lose expensive work, and read the clock

- **Rule:** strongest-tier and long runs save their output before they end, partial if stopped, and the next agent checks for it before starting (#1011). Status times come from the system clock, never from estimates.
- **Evidence:** two stopped design runs lost all their output; a coordinator's status notes ran one to four hours ahead because times were estimated. **incident**
