# Pyramid: see it working early, then make it great

Plan milestones in build order. Name the usable action or release and start its outcome with “When this is done, Jay can …”. Map each goal to a milestone with real work. Slice by what a person does end to end, such as watching a video or buying access. Public, studio, admin, a repository or an API alone cannot be a slice. Start each milestone with “Tracer bullet: ” on the thinnest real issue through the system. Widen that path in later issues. Check the pyramid and pass 4 before filing.

This is CTO work. Run it as `routing`'s CTO role: `node .agents/skills/routing/scripts/roles.mjs cto` prints its model and effort, and the profile wins. Below Full, ask before the strongest tier when `roles.mjs cto` prints it (see `routing`). Below Full, ask first, once per session, unless the profile says not to or the person already said yes. A yes covers every CTO job in the session. A session that can't switch models says so once and plans on the model it has. On Full automation: use the current model, record it in `docs/decisions.md`, and don't ask. It plans and designs. It doesn't redraw the approved screens (`idea`'s `references/wireframes-*.md`). It doesn't write issues; `issues` does that next, also as the CTO role.

Start code as soon as the code it needs has merged. Put each live, device or host proof in its own final step. Nothing waits on a proof. In the steps table, mark those rows `proof-only` in the optional Kind column and put only code inputs in After.

## Why

Building in layers (all the schema, then all the API, then all the UI) shows nothing until the end. **Tracer bullets** cut thin **vertical slices.** Each one goes all the way through (schema → API → UI), so after the first one you can use something real and steer.

**A pass improves** what's already there.

**A slice is a column. A step is one thin cut of it.** A slice is one thing the app lets a person do: "the shared list". A step is the smallest change to a slice that a person can try: "add an item". Each pass cuts its slices into steps. One step is one issue and one pull request.

It's standard agile: a step is a user story, a slice is the activity its stories belong to, passes and layers are iterations, the gate is the review, retro and backlog refinement, `features.md` is the backlog, and "Done means" in `docs/pyramid.md` is the definition of done.

The MVP spans several slices and passes, so they **stack:**

```
pass 3  Ready            ████                 the core polished · speed, a11y, SEO, launch checklist
pass 2  Real      ████   ████   ████          the core deep · supports get the floor items
pass 1  Works ████ ████  ████   ████ ████     a thin tracer bullet through every slice
              sup. sup.  CORE   sup. sup.
```

- **The MVP is 3 passes.** More needs a written reason in `docs/decisions.md` and the person's yes (on Full, the reason and an FYI). Never more than 4.
- **The core slice is the tallest column.** Supporting slices stop once they serve the core.
- **The end of pass 1 is "MVP reached". The end of pass 3 is "v1 ready on the test site". Neither is launch.** Launch is the person's call, on the always-stop list, any time after.
- **The first plan outlines all of v1 in breadth,** every pass and slice, and details only the current pass in steps.
- **Each milestone carries one line:** "For <who>, <actor> can <job>; <owner> then decides".

## What goes in the MVP pyramid

Only the core, the supporting slices the core can't work without, and the floor (sign-in, who sees what, deleting personal data). Test each slice: **does the core work without it?** Yes? It's not in the MVP.

- A non-core "must" the person insists on: ask once, plainly (on Full, keep it, capped as below, with an FYI). Still a must? It goes in as a supporting slice with the role `insisted`, capped at pass 1 or 2. Record the decision.
- Everything else in `docs/features.md` waits for the top half of the hourglass, below.

## After the MVP: the hourglass

Past "v1 ready" the shape turns upside down and gets wider: more features each layer.

```
layer 3   ████ ████ ████ ████ ████ ████     new features, each in thin · plus a pass on what's there
layer 2     ████ ████ ████ ████
layer 1        ████ core ████
───────────── v1 ready (test site) ────────────
pass 3            ████
pass 2      ████  ████  ████
pass 1  ████ ████ ████ ████ ████
```

- **Each layer has two parts:** new features, each coming in thin (it works end to end, with the floor), and **a pass on what's already there:** the core every layer, plus the earlier features that feedback or usage points to. Both parts are cut into steps, the same way.
- **The mix is a guide:** about two thirds new, one third improving. The gate shifts it.
- **The gate between layers** is the same as between passes (`references/pass-gate.md`). Plan one layer at a time.
- **Launch** can happen at any layer. It's the person's call.
- **After launch, half-built work still merges.** First cut it so every step is fine to show. If one isn't, build its parts and add the way in (the link or the button) in the last step. Only then use a flag, a switch in config: on in test, off in production, and removed once the feature is out. Turning it on in production is the person's call. Before launch, production shows "Coming soon", so a step rarely needs one: merge it and let the person see it.

## Steps

1. **Slice 0, the skeleton.** Before any feature:
   - If there's a stack pack for the chosen stack (a `stack-<name>` skill), open it and apply it. For the default web stack that's `stack-tanstack-start`. Otherwise set up the same things by hand.
   - **First, the person sees it run.** Start the dev server and show them the starter page (`build`, "Show it"): "The app runs at http://localhost:3000. You'll see the starter page with your app's name." Keys not set? Run it on the fakes. Only then set up the checks, secrets and the test deploy.
   - Every command in the check contract works.
   - Lint enforces the code rules a tool can check (see `AGENTS.md`), and there's an example module a new one copies.
   - The checks run from the session before every merge, never from GitHub Actions: `check`, `test:e2e`, a secret scan, the agent-file guard and the stack pack's pull request rules, recorded as the `onrails/check` commit status (`coordinate`). Write `ci = "local"` in `docs/stack.md`, and add no `.github/workflows/`.
   - **Set up in the skeleton** (see `guide/app-conventions.md` in the kit): the error system with request IDs and structured logs, a health endpoint, `/api/v1`, UTC times and money in cents, the ID strategy and standard columns, the audit log, feature flags, `object_action` event names, breakpoints and a type scale in the tokens, per-module `copy.ts`, and an example module, route, section and component to copy. A stack pack should ship these. Without one, build them by hand.
   - Main deploys to test from the session after each merge, and there's a preview per pull request if the host has one (the stack pack's `deploy:*` scripts). Record the test URL in `AGENTS.md`.
   - Open `secrets` and wire every key the stack needs.
   - **Set up GitHub for the person:**
     1. If `gh auth status` fails, ask them to run `gh auth login` and wait. On Full, park it in the FYI and keep doing what doesn't need GitHub.
     2. Run `node .agents/skills/name/scripts/setup-github.mjs --dry-run` and show them the list.
     3. Below Full, say in one line what it does (labels, Dependabot, secret scanning, rules on main; on `ci = "actions"` only, a production environment that waits for them) and ask: *"Set this up now?"* On Full, skip the ask: the last bullet below says what to run.
     4. On a yes, run it without `--dry-run` and show the results, including anything skipped because of their plan.
     - Main requires at most the `onrails/check` commit status (only where a probe status posts), never an Actions check.
     - **On Full automation, ask nothing.** `gh` signed in? Run it without `--dry-run`, and put the results in an ℹ️ FYI. Not signed in? Run local mode (`../../skills/coordinate/references/local-mode.md`) and list `gh auth login` in the FYI.
2. **Seed data and test users.** Once the schema is designed (step 4), the first step that adds a table also adds a seed script and **two test users**, so `qa` can always sign in and check that one user can't see another's data.
3. **List the slices** from `docs/mvp.md`. One slice is one thing a user can do, end to end. Name the **core.** Keep only slices that pass "does the core work without it?". Not every app needs auth.
4. **Design what the slices share.** Start from the approved screens and tokens in `docs/design.md` and `docs/wireframes/index.html`. No approval row in `docs/decisions.md`? Stop and run both wireframes stages first (`idea`'s `references/wireframes-layout.md` and `references/wireframes-detail.md`). On Full automation, a `Wireframes: AI pick, not reviewed` row counts as the approval. Apply the tokens to the UI kit's theme, then write the schema and the API contracts the screens need. A screen that must change goes back through approval (`idea`'s `references/wireframes-detail.md`). On Full, the changed screen is "AI pick, not reviewed" with an FYI, and the plan goes on. Builders follow this design. They don't invent their own.
5. **Outline every pass.** For each: the milestone name, its slices, and one line per slice on what "better" means.
6. **Cut the current pass into steps,** and only the current pass. For each of its slices, list the smallest changes a person can try, and put each through the thin test below. Order them: slice 0 first, then the step that proves the riskiest idea, usually in the core. Fill in "After" only where one step truly needs another, so steps that don't can be built at the same time. The optional Needs and Makes columns name what a step uses and what it adds; the checker warns when a step needs something no earlier step makes. Each slice names one journey check, in the Slices table, that runs across its merged steps. Does a capability claim to save the owner time? The first step after the skeleton times how the owner does it today.
   - **Map every must-have.** Copy each approved must-have from `docs/mvp.md`, with its ID, into the Must-haves table. Its Covered by cell names a step, a pass, or `deferred · decision <id>` when the owner approved dropping it. The checker prints any uncovered ID and the count.
7. **Write `docs/pyramid.md`** from the `idea` skill's template: the steps go in its steps table, and the current pass is marked `building`.
8. **Check the cut:** `node .agents/skills/pyramid/scripts/check-plan.mjs docs/pyramid.md`. Fix an error by cutting again, not by rewording the row. **Done when** it exits 0 (an empty plan, a slice the current pass covers with no step, a step with no line estimate or one at 1,000 or more, a loop in After, a wait for a later pass, or an unmapped must-have fails it), every pass has an outline row, and only the current pass has steps. Read each warning: it flags a possible layer or developer check. Fix it if you agree.
9. **Challenge it, on a trigger only:** `node .agents/skills/pyramid/scripts/challenge.mjs triage docs/pyramid.md` (add `--parked-parent` when this plan's parent was parked before). It writes the plan's one log line every time. It prints `challenge: due` on a risky or one-way step, an open input, three or more dependent steps, a parked parent or a replaced decision: run one fresh "break the plan" read (`references/challenge.md`). `challenge: none`? No read. The same applies to a decision touching privacy, security, public wording, money or irreversible data. It is a log-only pilot: its verdict never holds up the hand-off. Then hand off to `issues` for that pass only.
10. **Outline the next goal before the gate.** Do this once the current pass's risky journey works on main, so no idle gap opens between passes. See below.

## The next-goal note

Plan the next goal early, so the loop never idles between passes. Its issues are written at the gate.

- **When:** the step that proves the current pass's riskiest idea (step 6) is merged and its journey works on main. Don't wait for the rest of the pass.
- **Who:** `routing`'s CTO role, as one short job. It reads the outline, `docs/features.md`, `docs/decisions.md` and the code on main, and writes one file: `docs/next-goal.md`. It cuts no steps and writes no issues yet.
- **What:** one short note, under 30 lines, with these five parts:
  - **Candidate:** the next pass or hourglass layer, its slices, and one line per slice on what "better" means.
  - **Prerequisites:** what must be merged or true first, each with its issue number.
  - **Contract versions:** the schema, API and shared-type versions the goal builds on, and any it would change.
  - **Appetite:** how much the goal is worth, as a cap on steps or issues, not a date.
  - **Discard condition:** what, found at the gate, throws the note away. For example: the audit finds a gap in the core, or feedback changes what the next pass is for.
- **One successor, revocable:** the plan's "Next goal" table holds one row at most, copied from the note. It names the candidate and its discard condition, and its Steps cell stays `none until the gate`. A second candidate rewrites the note and replaces the row, with the reason, or waits for the gate. It never adds a row.
- **Example,** a pass whose risky journey is step 3, "share a list". Before that journey works on main:

  | Successor | Starts when | Discard if | Steps |
  |---|---|---|---|
  |  | the risky journey works on main |  | none until the gate |

  After it works:

  | Successor | Starts when | Discard if | Steps |
  |---|---|---|---|
  | Pass 2 Real: sharing deep, sign-in gets the floor | the risky journey works on main | the audit finds a gap in sharing | none until the gate |

  Then reminders are proposed too: the row stays one. Reminders wait for the gate, or replace pass 2 in the note with the reason.
- **At the gate,** the CTO revalidates the note and writes the issues right away (`references/pass-gate.md`, "The next goal's issues"). No note, or the discard condition was met? Re-plan from the outline in step 4 of the gate, and say why in the Gate record.

## The thin test

A step passes when all four are true:

1. **A person can try it.** Write the try line: what they do on the test site, and what they see. *"Type milk and press Enter: it shows at the top of the list."* Can't write one? It isn't a step. Fold it into the first step that shows something.
2. **It cuts through every layer it needs:** the screen, the logic and the data together. "Set up the database" and "build the API" are layers, not steps.
3. **It's small:** size 4 or under on the complexity scale in `issues`, which is one screen, form or rule on a module that exists. A 5 to 7 says why it can't be cut, and at most one step in three is that big. **Its pull request stays under 1,000 changed lines,** not counting generated files, lockfiles and test fixtures. Write the estimate, tests included, in the Lines column: `about 300 lines`. Aim for about 400. A step at 1,000 or more is cut again before the issues are written. Only a change that can't be split, like a mechanical rename, writes `exception: <reason>`. The issue's `Size:` line starts from this cell.
4. **It's one thing:** one path, one rule or one state. An "and" in its name often means two steps; the checker warns on it.

- **Count them.** Fewer than two steps per slice often means you listed slices, not steps: the checker warns. A slice that really is one step can stay one.
- **Ways to cut:** the plainest path first, then one rule at a time, one kind of data at a time, one state at a time (empty, error, loading), and the simple version before the nice one. `references/slicing.md` has each one with an example.
- **One schema change per slice per pass.** A migration puts a step in the risky lane: below Full it can wait for the person; on Full it gets an extra agent review (#103). So a slice's first step adds its whole table as `docs/design.md` has it, and the steps after it use that table.
- **An open question isn't a step.** Use `research`, or make the first step the thinnest one that would prove the idea wrong.

## Checking a plan

Asked whether a plan is thin enough, or handed one that someone else wrote? Run the checker first, on the file as it is: `node .agents/skills/pyramid/scripts/check-plan.mjs docs/pyramid.md`. Report every error it prints. Then judge what a script can't: whether a person would really do each try line, and whether a step hides a layer behind a friendly name. Don't change the plan unless asked.

## Rules

- Every step, in every pass, ends with something a person can **try** (the thin test).
- Don't start pass 2 of anything until pass 1 of the core works.
- A big feature with new screens: run both wireframes stages for them (`idea`'s `references/wireframes-layout.md` and `references/wireframes-detail.md`) and get the approval before you slice it.
- Everything above the current pass is an outline. It gets steps only at its gate.
- A pass ends at the pass gate: a fresh audit and cleanup start at once, the person tries it (on Full, `qa` does, and nothing waits), then a re-plan here. See the References table.

## References

| File | Load when |
|---|---|
| `references/slicing.md` | Cutting a slice into steps, a step won't pass the thin test, or the plan checker fails. |
| `references/pass-gate.md` | Every issue in the current pass is merged, or you're re-planning at a gate. |
| `references/challenge.md` | `challenge.mjs triage` printed `challenge: due`, for a plan or a decision. |
