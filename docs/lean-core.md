# Lean core

How much onRails puts in an agent's context before the person's first message, and how far that has to drop.

## How it's measured

Run `node scripts/lean/context-size.mjs` (add `--json` for scripts). For each agent target it counts the bytes, and about a quarter of that in tokens, of:

- **instructions:** `CLAUDE.md` with its `@AGENTS.md` import for Claude Code, `AGENTS.md` for Codex;
- **skills:** one `- name: description` line per skill (`.claude/skills` for Claude Code, `.agents/skills` for Codex);
- **hook:** the `docs/state.md` excerpt that the SessionStart hook prints. Its branch, last-commit and update lines change from run to run, so they're left out.

Two runs on the same commit print the same numbers. It doesn't count the user-level plugin skills or the agent's own system prompt: onRails doesn't control those.

## Baseline (#2478)

Measured on `aimain` at 275966cf, 2026-12-18:

| Target | Instructions | Skills (30) | Hook | Total |
|---|---|---|---|---|
| Claude Code | 7,326 B | 4,959 B | 2,645 B | **14,930 B (~3,733 tokens)** |
| Codex | 7,325 B | 4,959 B | 2,645 B | **14,929 B (~3,733 tokens)** |

The issue's earlier estimate (~39 KB) predates the cuts to `AGENTS.md` and to skill descriptions. This table replaces it.

## M1 target

**40% lower than the baseline:** at most **8,958 B (~2,240 tokens)** per target. Re-run the script after each lean-core change and update the table.

## Progress

| Change | Claude Code | Codex |
|---|---|---|
| Before #2549 (aimain 18bd5a3f) | 13,590 B (~3,398 tokens) | 13,589 B (~3,398 tokens) |
| #2549: the tech grill moves into `idea` (skills 30 → 29) | 13,460 B (~3,365 tokens) | 13,459 B (~3,365 tokens) |
| Before #2688 (aimain f32aa995) | 11,448 B (~2,862 tokens) | 11,447 B (~2,862 tokens) |
| #2688: rules 10 and 18 move to `dependencies`, `routing` and `coordinate` | 11,239 B (~2,810 tokens) | 11,238 B (~2,810 tokens) |

## Compliance (#2482)

One row per enforce row in Classification below. It sits above Classification so that table's readers, which read to the end of the file, never count these rows. **Guard** is the deterministic check that holds the rule: a hook, a lint rule, a merge or worker gate. "none yet" means no guard holds it on `aimain` yet, only its measure. **Guard test** has a passing and a failing case for that guard. **Measure** is the `scripts/lean/` script that counts compliance from saved records. **Before** and **After** are its counts over the 24 hours before the guard landed and the 24 hours of real runs after. They stay "pending" until both windows have loop data: the loop's logs stay on the machine that ran it and are never copied here (see Classification). `cli/test/lean-compliance.test.mjs` fails when an enforce row has no row here, has two, or names a file that doesn't exist.

| Kind | Item | Guard | Guard test | Measure | Before | After |
|---|---|---|---|---|---|---|
| skill | dependencies | none yet | — | none yet | pending | pending |
| skill | pr-security | none yet | — | `scripts/lean/specialist-coverage.mjs` | pending | pending |
| skill | qa | none yet | — | `scripts/lean/qa-coverage.mjs` | pending | pending |
| skill | stack-tanstack-start | `stacks/tanstack-start/eslint-rules.js`, as errors in `stacks/tanstack-start/eslint.config.js` (#2589, #2591–#2594) | `stacks/tanstack-start/scripts/lint/worker-env.test.ts`, `stacks/tanstack-start/scripts/lint/d1-binds.test.ts`, `stacks/tanstack-start/scripts/lint/lint-rules.test.ts`, `stacks/tanstack-start/scripts/lint/server-file-names.test.ts`, `stacks/tanstack-start/scripts/lint/api-route-any.test.ts` | none yet | pending | pending |
| skill | test-by-hand-as-the-user | none yet | — | `scripts/lean/manual-coverage.mjs` | pending | pending |
| section | Who to trust on GitHub | none yet | — | `scripts/lean/worker-reads.mjs` | pending | pending |
| rule | Record decisions when made | `.agents/skills/coordinate/scripts/pr-rules.mjs`: each changed decision file must be cited by its exact id (#2482) | `cli/test/lean-compliance.test.mjs` | `scripts/lean/decision-citations.mjs` | pending | pending |
| rule | Stay inside the fence | none yet | — | `scripts/lean/module-scope.mjs` | pending | pending |
| rule | Never weaken a test to make it pass | `.agents/skills/coordinate/scripts/agent-files.mjs` (a deleted test file, merge gate) and `.agents/skills/pr-review/scripts/review-records.mjs` (lost assertions); none yet for a newly skipped test | `cli/test/agent-files.test.mjs`, `cli/test/review-verdicts.test.mjs` | `scripts/lean/removed-tests.mjs`, `scripts/lean/skipped-tests.mjs` | pending | pending |
| rule | Clean up what you start | `scripts/procs.mjs` `guard`, the Bash PreToolUse hook | `cli/test/procs-longrun.test.mjs` | `scripts/lean/orphan-counts.mjs` | pending | pending |

## Classification (#2481)

Every skill, `AGENTS.md` section and standing rule on `aimain` at 81470129, in one group. "Needed" means it protects throughput, correctness or the owner's time.

- **keep:** needed and followed. Trim it, keep its behaviour.
- **enforce:** needed but ignored. #2482 adds the deterministic check and measures compliance before and after.
- **cut:** not needed in what every session loads. It moves into the skill that uses it, into `idea`, or into docs.

The reasons start from M1's first pass (7 days of loop logs). Usage counts come from `scripts/lean/usage.mjs` (#2479). It reads the loop's local logs, which this table doesn't copy. **Carried by** names the issue that does the move or the check. A dash means nothing changes. `cli/test/lean-core-table.test.mjs` fails when a current item has no row, or has two.

| Kind | Item | Group | Reason | Carried by |
|---|---|---|---|---|
| skill | afk | keep | Used weekly; keeps the loop going while the owner is away | #2579 |
| skill | ask | keep | Loaded by every loop step; receives the rules that leave `AGENTS.md` | #2552–#2557, #2559 |
| skill | automation | keep | Sets how much agents do alone; every gate reads it | #2581 |
| skill | back | keep | Used daily; saves the owner a manual status sweep | #2583 |
| skill | build | keep | Runs every change | #2575 |
| skill | coordinate | keep | Runs the merge loop; trim size, keep behaviour | #2380, #2558 |
| skill | dependencies | enforce | Rarely loaded while packages are added: a check that every new package exists on the registry | #2587, #2482 |
| skill | diagnose | keep | Used weekly on failing checks; saves a manual debugging pass | — |
| skill | grill | cut | Product discovery folds into `idea` | #2548 |
| skill | idea | keep | New-app setup is needed for the V1 benchmark; takes in `name`, `grill`, `stack`, `wireframes`, `pyramid` | #2546–#2550 |
| skill | issues | keep | Turns plans and feedback into the issues the loop runs | #2582 |
| skill | join | keep | Onboards an existing repo; needed for the V1 benchmark | #2584 |
| skill | new | keep | The one command the owner types for a change | — |
| skill | pr-review | keep | Every merge needs its verdict | #2585 |
| skill | pr-security | enforce | Loaded far less often than risky reviews run: the merger requires its verdict on `risk:risky` | #2570, #2482 |
| skill | pyramid | cut | Planning guidance becomes an indexed reference of `idea`; plan checks stay | #2550 |
| skill | qa | enforce | "Ready to try" is claimed without a recorded run: require a run record first | #2568, #2586, #2482 |
| skill | report-abuse | cut | Rarely loaded reference material: becomes a doc | #2542 |
| skill | research | keep | The library lookup runs before every guess | #2577 |
| skill | retro | keep | Used weekly; finds the loop's repeat failures | #2580 |
| skill | routing | keep | Picks model, effort and account for every job | #2576 |
| skill | secrets | keep | Wires keys without leaking them; needed for every new app | — |
| skill | stack-monorepo-expo | keep | Loaded only when slice 0 picks it; nothing else covers mobile setup | — |
| skill | stack-tanstack-start | enforce | Its rules matter but prose gets skipped: move them into lint rules | #2588–#2594, #2482 |
| skill | test-by-hand-as-the-user | enforce | A page load is claimed as a manual run: record the run | #2569, #2482 |
| skill | update | keep | Brings the kit up to date across the fleet | #2578 |
| skill | wireframes | cut | Screen drawing loads at `idea`'s design step | #2547 |
| skill | writing-for-agents | keep | Loaded whenever a skill or `AGENTS.md` changes, which M1 does constantly | — |
| section | Who you're working with | cut | Owner communication preferences load with `ask` | #2552 |
| section | Who to trust on GitHub | enforce | Protects correctness: count worker runs that read issues without `trust.mjs` | #2567, #2482 |
| section | Always stop and ask the person before | keep | The safety list; short | — |
| section | Standing rules | keep | Holds the rules below; each has its own row | — |
| section | Code | keep | One line per rule, pointing at the hook, lint or scan that holds it | #2560 |
| section | Needs you | cut | Notification guidance loads through `ask` | #2559 |
| section | Full automation | keep | The loop runs on Full; three lines that route every choice | — |
| section | Skills | keep | Needed to route work; trim | — |
| section | Project facts | keep | Where a new session finds test URL and commands | — |
| section | The check contract | keep | Every skill calls these names; becomes a compact command list | #2561 |
| rule | Don't assume. Ask | cut | A no-op on Full automation; stays in `ask` | #2553 |
| rule | Library first | cut | The three-options rule stays in `ask` | #2553 |
| rule | The code wins over the docs | keep | One line; settles every doc-versus-code conflict | — |
| rule | Record decisions when made | enforce | Often skipped: count decision changes that cite their file | #2562, #2482 |
| rule | One issue, one fresh session | keep | One line; keeps reviews independent of the author | — |
| rule | Stay inside the fence | enforce | Scope creep costs review rounds: diff against the issue's declared modules | #2563, #2482 |
| rule | Never weaken a test to make it pass | enforce | Correctness: catch deleted and newly skipped tests | #2564, #2565, #2482 |
| rule | Follow the app design and architecture | keep | Held by boundary lint; one line pointing at it | — |
| rule | Secrets stay secret | keep | Held by `file-guard.mjs` and the push scan | — |
| rule | Reuse before you build | cut | Repeats "Library first"; the order lives in `dependencies` | #2688 |
| rule | Never sit idle without telling the person | cut | The blocked-service steps belong with the response procedure in `ask` | #2555 |
| rule | Never force-push or push to `main` | keep | Held by `git-hooks.mjs` and the branch ruleset | — |
| rule | Below Full, ask before using the strongest model tier once per session | cut | A no-op on Full; the consent rule loads with `routing` | #2554 |
| rule | Preflight before you build | cut | Loads at the four entry points that run it | #2556 |
| rule | Clean up what you start | enforce | Orphaned processes seen in the logs: `procs.mjs guard` plus an orphan count | #2566, #2482 |
| rule | The person's recorded decisions outrank a skill's default gate | cut | The lookup loads at the decision point, in `ask` | #2557 |
| rule | The live thread only talks | cut | Live-thread duties go with the coordinator handoff | #2558 |
| rule | One brief, one job | cut | A coordinator and `routing` duty, not one for every session | #2688 |
| rule | Reload at every boundary | keep | Stops status claims from a stale context after compaction | #2518 |

Already cut before this table: the code generators (#2480), the `name` skill (#2546), the `stack` skill (#2549), and `figures`, `writing-for-people`, `seo`, `web-performance`, `a11y` and `web-security`, now docs (#1793).

### Current supplement (#3811)

The table above is the 81470129 baseline: its 57 rows, names and rule numbers stay as recorded. This supplement classifies what `AGENTS.md` added or renamed since, with the same columns. Its rows carry the original decision; the rule rows name the current label exactly as `AGENTS.md` spells it (rule 13's link included, so its path is relative to the repo root) and the original rule number. `table-rows.mjs` reads only the table above, so the baseline comparison is unchanged.

| Kind | Item | Group | Reason | Carried by |
|---|---|---|---|---|
| section | Evals | keep | Required notice for the installed replay contract, checked by `cli/test/replay-export.test.mjs` (AC-3 replay-profile-install) | — |
| rule | [Ask before the strongest tier](.agents/skills/ask/references/agent-rules.md#strongest-tier) | cut | Rule 13, "Below Full, ask before using the strongest model tier once per session" in the baseline; renamed, decision unchanged | #2554 |
| rule | Preflight first | cut | Rule 14, "Preflight before you build" in the baseline; renamed, decision unchanged | #2556 |

### Where M1 stands

- **Context:** 13,310 B for Claude Code and 13,309 B for Codex at 81470129, against the 8,958 B target. The cut rows above carry the rest of the drop. Re-run `node scripts/lean/context-size.mjs` as they land.
- **Cut items still loaded:** every cut row stays in `AGENTS.md` or the skill list until its issue merges. Every cut row now has an issue: #2688 moved "Reuse before you build" into `dependencies` and "One brief, one job" into `routing` and `coordinate` step 4. The remaining rules keep their numbers.
