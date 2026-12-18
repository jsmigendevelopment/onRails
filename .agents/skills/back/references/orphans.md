# /back: what the orphan sweep found

Load this from `back` step 3 only when `orphans.mjs` prints a row: an overdue handoff, a stale claim or an `unknown` claim. The sweep itself and the launch ledger after it run on every `/back`, as step 3 says. Then go back to step 3.

1. **What it read.** Both lists step 1 saved: `<C>/issues.json`, whose issues carry their `comments`, and `<C>/prs.json`. It counts issues and comments from the owner or an approved account only.
2. **An overdue handoff** (``no `Got it ·` receipt``): a trusted handoff record with no `Got it ·` receipt once past its "check by" time, or 2 hours after the record when it names none. A record is a `Handoff ·` comment, labelled `handoff` or not, an issue labelled `handoff` or whose body starts with `Handoff ·`, or a `Claimed by` comment. A missing receipt is only reported after step 3's trust check on the cached issue JSON finds no verified `Got it ·` receipt. Both sides of a handoff are in `../../ask/references/handoffs.md`.
3. **A stale claim:** a claim over 2 hours old with no new commits and no open pull request.
4. **An `unknown` claim:** the sweep can't find its branch. Say so, and never call it stale: stale means the branch is there and quiet, `unknown` means nobody can tell.
5. **Report each one** under "Waiting on you" (step 5), even if nothing else mentions it.
