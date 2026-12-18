# Tracer-bullet pyramid

## Slice 0: the skeleton

- [ ] The app runs locally, and the person has seen it
- [ ] Every check runs from the session before each merge (`onrails/check`), with no GitHub Actions
- [ ] Boundary check on
- [ ] Main deploys to test. Test URL: 
- [ ] A preview per pull request (if the host has one)

## Slices

Only slices the core can't work without. Role: core, support, or insisted (a non-core must the person kept; pass 1 or 2 only). A slice is a column of the pyramid. Each pass cuts it into steps, below.

Journey check: the one check that runs across the slice's merged steps, the way a person would use it.

| Slice | Role | What a person can do after pass 1 | Journey check |
|---|---|---|---|
|  | core |  |  |
|  | support |  |  |

## Must-haves

Every approved must-have in `docs/mvp.md`, with its ID. Covered by: a step number, a pass (`pass 2`), or `deferred · decision <id>` when the owner approved dropping it; that shows as scope removed.

| ID | Must-have | Covered by |
|---|---|---|
|  |  |  |

## Outline: every pass

Status: `outline`, `building`, `gate`, `done`. One pass is `building` at a time. More than 3 passes needs a `decisions.md` row; never more than 4. Outline all of v1 here, in breadth; only the current pass gets steps. Outcome: "For <who>, <actor> can <job>; <owner> then decides".

| Pass | Milestone | Slices | What "better" means, per slice | Outcome | Status |
|---|---|---|---|---|---|
| 1 Works | | slice 0, then every MVP slice | thin and working end to end | | building |
| 2 Real | | core + supports | the core deep; supports get the floor items | | outline |
| 3 Ready | | core, then the whole app | the core polished; speed, a11y, SEO, launch checklist | | outline |

Pass 1 done = **MVP reached.** Pass 3 done = **v1 ready on the test site.** Neither is launch. Launch is the person's call.

## Current pass: steps

<!-- Only the pass marked building. One row per step, in build order. One step is one issue and one pull request.
     Try it: what the person does on the test site, and what they see. No try line, no step.
     Size: the issue's complexity, 1 to 10. 4 or under is thin. A 5 to 7 says why it can't be cut: "5 · <reason>". At most one step in three.
     Lines: the changed lines its pull request will have, not counting generated files, lockfiles and test fixtures: "about 300 lines". Under 1,000, or cut it again. Only a change that can't be split: "exception: <reason>". The issue's Size line copies it.
     After: the numbers of the steps that must merge first. Empty when none. Never a later pass.
     Needs and Makes (optional): what the step uses, and what it adds for later steps. A need no earlier step makes gets a warning.
     Check it: node .agents/skills/pyramid/scripts/check-plan.mjs docs/pyramid.md -->

| # | Step | Slice | Try it | Size | Lines | After |
|---|---|---|---|---|---|---|
| 1 | The skeleton | slice 0 | Open http://localhost:3000, then the test URL: the starter page shows the app's name | 5 · sets up the app, the checks and the test deploy | exception: copies the stack pack's starter whole | |

## Done means

A step is done when all of this is true, and not before:

- every `auto` acceptance check has a passing test that carries its ID;
- the checks passed on the merged head commit (`coordinate` step 6.1) and on main after the merge (step 8), and the lane's reviews passed on that same head commit;
- it's merged to main, live on the test site, and the smoke test passed;
- its try line is on the "To try" list in `docs/state.md`.

A pass is done when every one of its steps is done.

## Gate record

<!-- Merged, Tried by and Accepted by are separate receipts. A merge is never acceptance. Tried by: owner, QA or user.
     Accepted by: the owner or a user who tried it; QA never accepts. Decision: continue, change or stop; after v1: build,
     improve, discover, pause or decline. A paused or held gate fills Reason, Owner and Re-check (a trigger or a date). -->

| Pass | Date | Merged | Tried by | Accepted by | Decision | Reason | Owner | Re-check | Feedback issues | Audit | Cleanup issues | Flow |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |  |  |  |  |  | <!-- steps merged · median hours from pull request to merge · longest gap between merges --> |

## Debt

<!-- Review findings, audit findings and refactors. Worst first. An ID never changes from gate to gate.
     Tag: required, optional, resolved or in flight. Gate: the pass whose gate saw it. Outcome: picked (#issue), deferred,
     resolved or dropped, never both picked and deferred. Each ID still open from the last gate gets a row and an outcome. -->

| ID | Finding | Tag | Gate | Outcome |
|---|---|---|---|---|
|  |  |  |  |  |

## After the MVP: the hourglass

<!-- One row per layer. Each layer: new features (each in thin) plus a pass on what's already there (the core every layer). Plan one layer at a time; the gate runs between layers. -->

| Layer | New features | Pass on what's there | Gate |
|---|---|---|---|
| 1 |  | core |  |
