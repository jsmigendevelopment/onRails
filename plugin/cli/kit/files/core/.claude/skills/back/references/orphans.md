# /back: what the orphan sweep found

Load this from `back` step 3 only when `orphans.mjs` prints a row. The sweep and the launch ledger after it still run on every `/back`; then go back to step 3.

1. **What it read.** Step 1's `<C>/issues.json`, with each issue's `comments`, and `<C>/prs.json`, counting only issues and comments from the owner or an approved account.
2. **An overdue handoff** (``no `Got it ·` receipt``): a trusted handoff record (a `Handoff ·` comment, labelled `handoff` or not, an issue labelled `handoff` or whose body starts with `Handoff ·`, or a `Claimed by` comment) with no `Got it ·` receipt once past its "check by" time (2 hours after the record when it names none). Report it only once step 3's trust check on the cached issue JSON finds no verified `Got it ·` receipt. Both sides of a handoff are in `../../ask/references/handoffs.md`.
3. **A stale claim:** over 2 hours old, with no new commits and no open pull request.
4. **An `unknown` claim:** the sweep can't find its branch. Say so; never call it stale. Stale means the branch is there and quiet; `unknown` means nobody can tell.
5. **Report each one** under "Waiting on you" (step 5), even if nothing else mentions it.
