# Tracer-bullet pyramid

## Slice 0: the skeleton

- [ ] The app runs locally, and the person has seen it
- [ ] Every check runs from the session before each merge (`onrails/check`), with no GitHub Actions
- [ ] Boundary check on
- [ ] Main deploys to test. Test URL: 
- [ ] A preview per pull request (if the host has one)

## Slices

Only slices the core can't work without. Role: core, support, or insisted (a non-core must the person kept; pass 1 or 2 only). Each pass cuts a slice into steps, below.

Journey check: one check across the slice's merged steps, used as a person would.

| Slice | Role | What a person can do after pass 1 | Journey check |
|---|---|---|---|
|  | core |  |  |
|  | support |  |  |

## Must-haves

Every approved must-have in `docs/mvp.md`, with its ID. Covered by: a step number, a pass (`pass 2`), or `deferred · decision <id>` for an owner-approved drop, shown as scope removed.

| ID | Must-have | Covered by |
|---|---|---|
|  |  |  |

## Outline: every pass

Status: `outline`, `building`, `gate`, `done`; one pass `building` at a time. Over 3 passes needs a `decisions.md` row; never over 4. Outline all of v1 in breadth; only the current pass gets steps. Plan milestones in build order. Name the usable action or release and start its outcome with “When this is done, Jay can …”. Map each goal to a milestone with real work. Slice by what a person does end to end, such as watching a video or buying access. Public, studio, admin, a repository or an API alone cannot be a slice. Start each milestone with “Tracer bullet: ” on the thinnest real issue through the system. Widen that path in later issues. Check the pyramid and pass 4 before filing. In First issue write the marked action for each outline or completed pass. For the building pass mark the first functional Step itself. Slice 0 is setup.

| Pass | Milestone | Slices | What "better" means, per slice | Outcome | First issue | Status |
|---|---|---|---|---|---|---|
| 1 Works | | slice 0, then every MVP slice | thin and working end to end | | | building |
| 2 Real | | core + supports | the core deep; supports get the floor items | | | outline |
| 3 Ready | | core, then the whole app | the core polished; speed, a11y, SEO, launch checklist | | | outline |

Pass 1 done = **MVP reached.** Pass 3 done = **v1 ready on the test site.** Neither is launch. Launch is the person's call.

## Next goal: one revocable outline

<!-- Blank until the current pass's risky journey works on main. Then one row at most, from docs/next-goal.md: the
     successor, and what throws it away. A second candidate replaces this row or waits for the gate: never a second row.
     It assigns no steps, issues or builders; the gate revalidates it first (the pyramid guide, "The next-goal note"). -->

| Successor | Starts when | Discard if | Steps |
|---|---|---|---|
|  | the risky journey works on main |  | none until the gate |

## Current pass: steps

<!-- Only the building pass. One row per step, in build order; a step is one issue and one pull request.
     Try it: what the person does on the test site and sees. No try line, no step.
     Size: issue complexity, 1 to 10; 4 or under is thin. A 5 to 7 says why it can't be cut: "5 · <reason>", at most one step in three.
     Lines: the pull request's changed lines, minus generated files, lockfiles and test fixtures: "about 300 lines". Under 1,000, or cut again; a change that can't be split: "exception: <reason>". The issue's Size line copies it.
     After lists only code inputs. Start as soon as they merge. Leave it empty when there are none.
     Add a Kind column for plans with live, device or host proof. Give each proof its own last row marked proof-only. Nothing waits on it.
     Needs and Makes (optional): what the step uses and adds for later steps. A need no earlier step makes gets a warning.
     Check it: node .agents/skills/pyramid/scripts/check-plan.mjs docs/pyramid.md -->

| # | Step | Slice | Try it | Size | Lines | After |
|---|---|---|---|---|---|---|
| 1 | The skeleton | slice 0 | Open http://localhost:3000, then the test URL: the starter page shows the app's name | 5 · sets up the app, the checks and the test deploy | exception: copies the stack pack's starter whole | |

## Done means

Record completion separately from build order. A merged code input releases its consumers immediately. A build step is done when all of this is true:

- every `auto` acceptance check has a passing test that carries its ID;
- the checks passed on the merged head commit (`coordinate` step 6.1) and on main after the merge (step 8), and the lane's reviews passed on that same head commit;
- it's merged to main, live on the test site, and the smoke test passed;
- its try line is on the "To try" list in `docs/state.md`.

A pass is done when every one of its steps is done. Carry pending proof forward without delaying the next build.

## Gate record

<!-- Merged, Tried by and Accepted by are separate receipts. A merge is never acceptance. Tried by: owner, QA or user.
     Accepted by: the owner or a user who tried it; QA never accepts. Decision: continue, change or stop; after v1: build,
     improve, discover, pause or decline. A paused or held gate fills Reason, Owner and Re-check (a trigger or a date). -->

| Pass | Date | Merged | Tried by | Accepted by | Decision | Reason | Owner | Re-check | Feedback issues | Audit | Cleanup issues | Flow |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |  |  |  |  |  | <!-- steps merged · median hours from pull request to merge · longest gap between merges --> |

## Debt

<!-- Review and audit findings and refactors, worst first. An ID never changes between gates.
     Tag: required, optional, resolved or in flight. Gate: the pass whose gate saw it. Outcome: picked (#issue), deferred,
     resolved or dropped, never both picked and deferred. Each ID open since the last gate gets a row and an outcome. -->

| ID | Finding | Tag | Gate | Outcome |
|---|---|---|---|---|
|  |  |  |  |  |

## After the MVP: the hourglass

<!-- One row per layer: new features (each thin) plus a pass on what's there (the core every layer). Plan one layer at a time; the gate runs between layers. -->

| Layer | New features | Pass on what's there | Gate |
|---|---|---|---|
| 1 |  | core |  |
