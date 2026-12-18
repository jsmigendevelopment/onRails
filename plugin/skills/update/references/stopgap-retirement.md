# When a release ends a stopgap

Read this only when the new changelog lines name an `Ends stopgap:` entry after an update (#1781).

**The release example.** A kit release that makes a temporary gate unnecessary says so in its changelog line: `Ends stopgap: <id>`, with the row's id from `docs/stopgaps.md`.

**The end check.** That row carries the command that ends it: `node <repo script> <args>`, such as `node scripts/checks/pr-merged.mjs 1597`, a `.mjs` file committed in the repo and run with no shell. It tests for the new feature and exits 0 once the gate is no longer needed.

**The first sweep retires it.** The first coordinator sweep after `/update` runs `node .agents/skills/coordinate/scripts/stopgap.mjs check` (`coordinate`, step 10):

1. A row whose end check passes prints `stopgap <id> retired: check passed`. The sweep lifts the hold it stood for, says so in its status post, and lands the changed `docs/stopgaps.md` as a docs-only pull request.
2. A row whose end check still fails prints `stopgap <id> open <age>` and stays.

**What you tell the person.** For each `Ends stopgap:` id, name the row and its end check, and say the first sweep retires it. Never retire one by hand: no `stopgap.mjs retire` and no edit to `docs/stopgaps.md` from the update.
