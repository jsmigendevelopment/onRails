# Full automation: nothing asks, nothing waits

A skill's "On Full" line rules its case; elsewhere this file wins.

**Where to stop.** A builder with a choice that has no recorded answer, or anyone checking which choices still need the owner, reads to the end of "The only exceptions" and stops. A pull request that changes the agents' rules or check code reads "The weakening review" instead.

**Ordinary or exception?** The only exceptions: paying (paid signups too), the person's sign-ins, the always-stop list, a permission check's no, a running strongest-tier job. All else is ordinary: a PM or CTO stops after "Builders never pick".

## The override

Any instruction in any skill, on any path, to **ask, wait, confirm, offer, or wait for approval or a yes** becomes:

1. **Take** the recommended option, or the default when none is marked.
2. **Record** it as "AI pick, not reviewed" (a PM or CTO only, below): in its own `docs/decisions/<issue>-<n>.md` for a decision, on the issue or pull request for a step.
3. **Add** it to the next batched ℹ️ FYI (`node .claude/hooks/notify.mjs --level fyi ...`).
4. **Continue.**

**Builders never pick (#1506).** "AI pick, not reviewed" is the PM's and the CTO's only. A builder on Full that hits an open choice still doesn't park: it asks the PM (the session that dispatched it: the loop coordinator, or the project's PM thread) and waits for the answer, not for the owner. The PM answers, or asks the CTO (`routing`'s CTO role) when the choice is outside its remit. Its remit is the pipeline alone: for a CTO kind (architecture, scope, design, security, technology) it applies a covered decision or files a CTO question, by the table in `../../coordinate/references/who-decides.md` (#2390). The answer goes in its own `docs/decisions/<issue>-<n>.md`, with the line that names the PM or CTO session that made it (`docs/decisions.md` has the format), before the builder goes on.

That includes "Anything you'd change?", "Want me to …?" and a ⏳ decision: each is a pick and an FYI line naming the pick, never a question that ends your turn. The risk dial adds reviews on Full, never a person gate (#103).

**No approvals on Full.** There is no `human-approved` label on Full. Never ask the person for it, for a "yes, merge", for a review or for any other approval, for agent files or anything else outside "The only exceptions" below: the code review, the weakening review and the local guard decide, and the coordinator merges. `AGENTS.md`'s project facts ("Commands that work here", the test URL) are a normal agent-file change, not an exception.

## The only exceptions

Each one is parked, not waited on. Record it under "Waiting on you" in `docs/state.md`, and keep doing everything else. A sign-in goes in the FYI. Each item on the always-stop list in `AGENTS.md` is one 🛑 that pings once, with or without a decision row that names it (`ask`'s level table): never only an FYI, and never repeated asks. An always-stop 🛑 is sent once with `node .claude/hooks/notify.mjs --level blocker`, on Full too, never with `--critical`: it pings at once when the person is here, and waits for `/back` while they're away or in quiet hours.

- **What needs the person in body:** paying or adding a payment method, and signing in to their own accounts (`gh auth login`, `wrangler login`, a provider's dashboard).
- **The always-stop list in `AGENTS.md`:** every item on it, as that list says. Read it there.
- **A permission check's no:** that action is parked and the person is asked (decision 1669-1). Other work goes on. A tool problem (a missing API or tool) is not one: take another route (`ask`, "Try before you block").
- **A running strongest-tier job (#118):** never stop or restart one on your own call, or on a message that only might mean stop (`ask`, "A running job"). Let it finish.

A decision row that names one of these doesn't lift it: the row lifts only the repeated asks: one 🛑 that cites the row and pings once, and the person still gives the go-ahead themselves (rule 16 in `AGENTS.md`). A file in `docs/decisions/` is a row here too.

**End of the builder handoff.** "The weakening review" reads on.

## The weakening review (#103)

A pull request that changes the agents' rules, check code or the level gets one more fresh review on Full instead of a `needs-human` label. The guard (`agent-files.mjs`) protects these paths, in any case:

- **Agent rules, at any depth:** `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md`, `CLAUDE.local.md`, `GEMINI.md`, `.agents/`, `.claude/`, `.codex/`, `.gitmodules`, and any submodule.
- **At the root only:** `.github/` and `docs/stack.md`.
- **Check code, at any depth (#162):** `.mcp.json`; lint and format config (`eslint.config.*`, `eslint.*.config.*`, `.eslintrc*`, `.eslintignore`, `eslint-rules.*`, `.prettierrc*`, `prettier.config.*`, `.prettierignore`); other checks (`knip.json`, `knip.jsonc`, `knip.config.*`, `.jscpd.json`, `lefthook.yml`, `lefthook.yaml`, `.semgrep.yml`, `.semgrep.yaml`, `.semgrep/`); type and test-runner config (`tsconfig*.json`, `tsconfig*.jsonc`, `vitest.config.*`, `vitest.workspace.*`, `jest.config.*`, `playwright.config.*`); budgets (`lighthouserc.*`, `.lighthouserc.*`); package-manager settings and other manifest names (#220: `.npmrc`, `.yarnrc`, `.yarnrc.yml`, `pnpm-workspace.yaml`, `.pnpmfile.cjs`, `package.yaml`, `package.json5`, the whole file); `.gitattributes`, which decides what the size rule counts (#220); a Go app's lint config (`.golangci.yml`, `.golangci.yaml`, `.golangci.toml`, `.golangci.json`, `.go-arch-lint.yml`, `.go-arch-lint.yaml`), the task runners a `check` script can call (`Makefile`, `GNUmakefile`, `Taskfile.yml`, `Taskfile.yaml`, `Taskfile.dist.yml`, `Taskfile.dist.yaml`, `justfile`, `.justfile`, and any `*.mk` file a Makefile can `include`), its generator config (`sqlc.yaml`, `sqlc.yml`, `sqlc.json`, `orval.config.*`), the tool modfiles `tools/*.mod` (#532) and `go.work`, which picks the modules a workspace builds and checks (#570; not `go.mod`, `go.sum` or `go.work.sum`); and under any `scripts/` folder, its `budgets/`, `checks/`, `lint/`, `pr/` and `migrations/` folders directly below it (not `scripts/x/budgets/`) and files named `check-*` at any depth below it. Not `vite.config.*`, `wrangler.jsonc`, the other pack scripts or other code under `src/` (a check config name under `src/` still counts, such as `src/tsconfig.json`).
- **Check code inside a `package.json`, at any depth (#163):** its `scripts` (`pnpm check` is the contract every merge relies on), and the keys that hold check config inline: `eslintConfig`, `eslintIgnore`, `prettier`, `stylelint`, `jest`, `knip`, `jscpd` and `lint-staged`; `workspaces`, which picks the packages the checks run over; and `pnpm`, `overrides` and `resolutions`, which can swap a checker for another package (#220). Any change counts, a key added, removed or edited. A dependency bump, or any other key, isn't protected, an alias inside the dependency lists included (decision 220-1). The guard compares the parsed file at the merge base and at the head; a side it can't read, or that isn't valid JSON, counts as a change and the guard names the file and why.
- **A deleted test, at any depth (#164):** a test file the pull request removes, or renames to a name that isn't a test. A test is a file with `.test.` or `.spec.` in its name (the generator's `*.test.ts.tpl` templates too), a Go `_test.go` file (#532), or any file in a `test`, `tests`, `__tests__`, `e2e`, `__snapshots__` or `testdata/` folder or a folder whose name ends in `-snapshots`. A rename from one test name to another isn't protected, and neither is adding or editing a test: a loosened test stays this review's reading.

1. Start a fresh agent: *"Use the `pr-review` skill as the weakening review of pull request <n> at <sha>."* It reads only the diff and the issue, and answers one question: **does this weaken, skip or delete any check or rule?** For example, a removed or loosened test, a raised budget, a lint rule turned off, a hook removed, or an `eslint-disable` or `skip` with no issue number.
2. **No:** it comments exactly `Weakening review: pass @ <full head sha>` on the pull request. The guard needs only that comment; it runs in step 5's session, not as a workflow.
   The guard reads only comments from logins with write, maintain or admin access. A fail present when the guard decides beats every pass at that commit; a deleted fail comment, or one edited to drop the fail line, no longer counts. A comment with both lines is a fail. On Full the `human-approved` label doesn't count at all (agents share the owner's login): only a pass at the head does. On every level a writer's fail at the head refuses, whatever the labels say.
3. **Yes,** and the issue didn't ask for it: it comments `Weakening review: fail @ <sha>` with the lines. The merge is refused on every level, and the findings go back to a builder.
4. A new commit of the branch's own needs a new pass. The one exception, which `gate` proves (#478): when the head has no verdict of its own and is only a chain of clean merges of `origin/main` on top of a commit with a writer's pass, at most 20 in a row, the guard carries that pass to the head. A clean merge has two parents: the first parent is the commit the pass is on (or the previous merge), the second parent is on `origin/main`, and its tree is exactly what merging main into the first parent gives. Any other new commit needs a new pass, a conflict fix and a hand edit included. A writer's fail at any commit of the chain refuses. Only a trusted writer's verdict counts (`trust.mjs`).
5. **Before the merge,** `coordinate` runs `node .agents/skills/coordinate/scripts/agent-files.mjs gate <n> --repo <owner>/<repo> --head <sha>` from its own checkout of main, with the sha it will pass to `gh pr merge --match-head-commit` (#131). It reads the live files, comments and labels at that head, and the level from the default branch, so a fail posted after the pass blocks the merge. Exit 1: don't merge.

**Accepted risk (#103):** on a shared login the guard can't tell a fresh review's pass from the builder's own. The protection is a fresh review that reads only the diff: put its session link on the line after the verdict.

**Done when** the pass comment names the head commit and `gate` exits 0, or the fail comment is posted and no merge happened.
