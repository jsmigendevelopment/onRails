# End of sweep (step 10)

Load at loop step 10, every sweep.

10. **End of sweep:**
    - record new real-use runs for Uplink (`board.md`, "Uplink"), then render the board from the lists you already fetched. The render posts one blocker line per outcome past seven days without repeat use. Follow the next check on that line;
    - clean up screenshots: list `git ls-remote origin 'refs/heads/screenshots/*'`. Delete each one whose pull request closed without a merge, each `screenshots/<branch>` whose `<branch>` is gone from origin, and, once the test site is live, each one whose pull request merged. Same command and same "if `gh` refuses" as step 9;
    - if the profile sets `[board] sheet` and you have the Google Sheets connector, write the rows (one clear, one write);
    - **orphan check:** run `git fetch origin --prune` right before it, so every claimed branch is current, then `node .agents/skills/coordinate/scripts/orphans.mjs --github <cache>/<project>-issues.json --github <cache>/<project>-prs.json`. It reads the cached issue bodies and `comments` through `trust.mjs`: every trusted `Handoff ·` comment, labelled `handoff` or not, an issue labelled `handoff` or whose body starts with `Handoff ·`, and every `Claimed by` comment. It lists every stale claim and each record with no `Got it ·` receipt once past its "check by" time (2 hours after the record when it names none). A claim it marks `unknown` has a branch it can't find: fetch and run again, and never retake a claim on an `unknown`. Past "check by" with a receipt but no result: check it in those same verified comments. Each one not yet on "Waiting on you" is a ⏳ decision through `ask` (on Full: retake the stale claim, resend the handoff, FYI);
    - **stopgaps:** from your checkout of main, run `node .agents/skills/coordinate/scripts/stopgap.mjs check`. Only a row in the table is a gate: a gate with no row is ignored. List each `stopgap <id> open <age>` with its age in the sweep's status post. A `retired` line or exit 2: "Stopgap results".
    - **ledger check:** next to the orphan check, run `node .agents/skills/coordinate/scripts/ledger.mjs check --project <project> --github <cache>/<project>-issues.json --github <cache>/<project>-closed.json --github <cache>/<project>-prs-all.json`. Fix each finding this turn or record `needs-human` with the exact step. [Close proved rows](board.md#launch-ledger) and require evidence before reporting a start or completion. Run `session-mode.mjs stalled --project <project>` and post each line as an ℹ️ FYI with its link;
    - **wait check:** only when `docs/profile.toml` sets `[lanes] coordination_issue`. Right after the orphan check, run `node .agents/skills/coordinate/scripts/waits.mjs --github <cache>/<project>-issues.json --issue <n>`, where `<n>` is that number. With 100 comments or more on it, the list holds only the first 100: first page its `comments` in as `board.md`, "Render", says. Post each `Nudge ·` line it prints as its own comment on the coordination issue, unchanged, and list it in the sweep report. Exit 2: say why in the report;
    - **land the records** from your checkout of main: `node .agents/skills/coordinate/scripts/insights.mjs land --repo <owner>/<repo>`. `land` takes only `--repo`, `--verify <pr>` and `--now` (`--verify` alone); any other flag exits 2. Nothing printed: every record is on main. A `held: <n> records, oldest <m> min; lands at 12 records, 90 min or with --now` line: the records stay in your checkout, no pull request is opened and main doesn't move; the next sweep counts them again, and `afk` and `back` run `land --now` at the hard stop and the end of a retro. The line can end `; open records pull request: <n>`, opened by an earlier `land --now`. That number, or a number printed alone, is your one records-only pull request: `land` adds to the one already open, and names any other for you to close. Verify, approve and merge it with `node .agents/skills/coordinate/scripts/merge.mjs <records pr> --repo <owner>/<repo> --sha <sha>` as "Records pull request", below the list, says. Local mode: `references/local-mode.md`;
    - **retro when due**: in your checkout of main, after `git fetch origin main`, run `node .agents/skills/coordinate/scripts/ledger.mjs list --project <project> --json > <cache>/<project>-ledger.json`, then `node .agents/skills/retro/scripts/retro-due.mjs sweep --prs <cache>/<project>-prs.json --ledger <cache>/<project>-ledger.json`. `not due (…)`: start none. Exit 2: start none, and put its line in the sweep report. It prints `due --since <time>`? Start the retro as "Retro due", at the end of this file, says;
    - **weekly report**. Follow “Weekly report” in `insights.md`.
    - run `node .claude/hooks/notify.mjs --flush`, so batched decisions go out.

    - **Under `/afk`:** every second sweep, run the watchdog checks in `afk`.
    - **The sweep timer** (Start, step 1). Work left means ready, in-flight, parked or gate issues, or a reply still awaited.
      - Work left, a one-shot, and `T fired` exited 0 this sweep: arm the next one. Any other sweep arms nothing.
      - None left: stop the timer and the supervisor (Start, step 1: `T cancelled` and `T supervisor-cancelled`), say *"No work left; the loop has stopped."* and report.

    `board.md` in this folder has the exact commands. Then go back to step 1.

## Records pull request

Only when `land` printed a records pull request number. Otherwise skip to "Retro not due?" below.

Run `node .agents/skills/coordinate/scripts/insights.mjs land --verify <records pr> --repo <owner>/<repo>` (decision 332-1). On exit 0, use its SHA from step 6.1.2 onward and obtain independent approval at that head. In 6.1.4 omit `--record` so the gate adds nothing to the next batch. Attach the evidence using `node .agents/skills/coordinate/scripts/insights.mjs line check pr=<n> sha=<sha> state=<state> 'commands=<JSON array>'`. Run the `merge.mjs` command on the land line above (#1962): it checks the exact-head evidence and hold, pins the merge, and waits while main is red (step 7). After its merge, skip steps 8 and 9. Exit 1, or a red gate: close it, and send one ℹ️ FYI with the files it named. Exit 2: try again next sweep.

## Stopgap results

An end check is only `node <repo script> <args>` (`rules.md`, "A temporary gate has a row"). Commit a row right after `add`, before the next `check`: `check` reads only the rows committed at `HEAD`, and exits 2, running nothing, on an uncommitted, changed, staged or untracked table or a row of any other form. A row that prints `stopgap <id> retired: check passed` ends its gate in this same turn: lift the hold it stood for, say so in the post, and land the changed `docs/stopgaps.md` as a docs-only pull request (rule 12). Exit 2: say why in the report, and treat every row as still open.

**Retro not due?** Stop here: the rest of this file is only for a `due --since <time>` result.

## Retro due

`retro-due.mjs sweep` printed `due --since <time>`: start one background sub-agent, as a step 4 launch inside the in-flight cap and `machine.mjs check`, briefed *"Use the `retro` skill: `/retro --since <time>`, scope `run`. Open its pull request from branch `retro/<date>-run`, titled `Retro: run since <time>`."* Its ledger row: `job="retro --since <time>" kind=agent proof=pr:retro/<date>-run`. Don't wait for it. It runs `/retro`, never an eval run.
