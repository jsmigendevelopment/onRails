# When a release ends a stopgap

**The release example.** The release says `Ends stopgap: <id>`, with the row's id from `docs/stopgaps.md` (#1781).

**The end check.** The row's command, `node <repo script> <args>`, such as `node scripts/checks/pr-merged.mjs 1597`, is a committed `.mjs` file run with no shell. It exits 0 once the gate is no longer needed.

**The first sweep retires it.** After `/update`, the first coordinator sweep runs `node .agents/skills/coordinate/scripts/stopgap.mjs check` (`coordinate`, step 10):

1. Passes: it prints `stopgap <id> retired: check passed`. The sweep lifts the hold, says so in its status post and lands the changed `docs/stopgaps.md` as a docs-only pull request.
2. Fails: it prints `stopgap <id> open <age>` and stays.

**What you tell the person.** For each id, name the row and its end check, and say the first sweep retires it. Never retire one by hand: no `stopgap.mjs retire` and no edit to `docs/stopgaps.md` from the update.
