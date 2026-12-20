# The pass gate: between one pass and the next

A pass is done when every issue in its milestone is merged. Steps 1 and 2 need no person: they start at once, and the loop builds what they find (**gate work**). New scope waits for steps 3 and 4, with the person.

## The next goal's issues

As the pass ends, alongside steps 1 and 2, the CTO (`routing`'s CTO role) revalidates the note in `docs/next-goal.md` (the pyramid guide, "The next-goal note") against main: prerequisites merged, contract versions holding, discard condition not met? Then cut the next pass into steps in `docs/pyramid.md` and have `issues` write them at once, in the next pass's milestone, so the first issue of the next pass exists the day the last one merges. They wait until step 4 marks the pass `building`. Invalid, or no note? Say why in the Gate record; step 4 plans from the outline.

### Revalidate, or discard

Check the note's parts against main in this order. The first that fails discards the whole note:

| Part | Discard when |
|---|---|
| Prerequisites | one is unmerged, reverted or re-scoped, so the goal no longer stands on it |
| Contract versions | main has moved past a version the note builds on |
| Discard condition | steps 1 to 3 have met it |

A discarded note is stale: write no issue from it, start no builder from it, and don't patch it into shape. Neither the note nor the outline authorizes work; only issues written from a valid note are work, and they wait for `building`. Record one line in the Gate record:

- `Next goal: valid · prerequisites #401, #412 merged · lists-api v2 holds · discard condition not met · issues #431 to #436 written`
- `Next goal: discarded · prerequisite · #412 was re-scoped, so sharing no longer stands on it · no issues written`
- `Next goal: discarded · contract version · main is on lists-api v3, the note builds on v2 · no issues written`
- `Next goal: discarded · discard condition · the audit found a gap in the core · no issues written`

## Steps

1. **A fresh audit.** Start a fresh agent on the "Pass-gate audit" row in `routing`'s Jobs table: *"Read `.agents/docs/pyramid/references/pass-gate.md` and audit pass <N>."* You, the auditor, read only `docs/pyramid.md`, `docs/design.md`, `docs/wireframes/index.html`, `docs/decisions.md` and the code on main, edit nothing, and check the code against this pass's plan and wireframes for:
   - **Gaps:** a planned step, screen, state or acceptance check the code lacks.
   - **Drift:** a screen, schema or API that differs from the design or wireframe.
   - **Shortcuts:** a stub, hard-coded value, skipped error or empty state, or missing test.

   Report one line per finding, under 40 lines: `[gap|drift|shortcut] <what> · <file or screen> → <fix>`. The issue writer makes each an issue labelled `gate`. **Done when** every finding is an issue, or the report says clean.
2. **Cleanup.** Collect the debt: "nice to have" findings in the pass's merged code reviews, the audit's drift and shortcuts, and refactors builders noted. Pick every gap, then the worst first, up to one cleanup issue per five issues in the pass that ended (about 20%). List the rest under "Debt" in `docs/pyramid.md`. **Done when** the picked items are issues labelled `gate` in the next pass's milestone. At the MVP's last gate, use the first hourglass layer's milestone, `layer-1`; create it if missing.
3. **The person tries it** (on Full, `qa`: below), any time, without holding up steps 1 and 2. Give them the test URL and the "To try" list from `docs/state.md`: one line per step, what to do and what they'll see. Ask: *"What feels wrong, missing or slow?"* Sort each point:
   - **Wrong or slow, in what's built:** gate work. `issues` makes it an issue labelled `gate` ("From feedback or bugs"); the loop builds it now.
   - **Missing:** new scope. Add a row to `docs/features.md` for step 4's re-plan, never a `gate` issue.
   - **A changed one-way door:** a "Re-plan: <door>" issue with its **Cost to change:** (`issues`, "From feedback or bugs").

   **Done when** they say they've tried enough and every point is a `gate` issue, a `features.md` row or a re-plan issue.
4. **Re-plan.** Run it as `routing`'s CTO role: `node .agents/skills/routing/scripts/roles.mjs cto` prints its model and effort, and the profile wins. Below Full, ask first (see `routing`): it needs the person's go, not the end of the gate work. Read the flow numbers first: `gh pr list --state merged --limit 200 --json id,number,title,author,createdAt,mergedAt,additions,deletions,headRefName | node .agents/skills/ask/scripts/edit-data.mjs > <tmp>/merged.json`, then `node .agents/skills/coordinate/scripts/flow.mjs --github <tmp>/merged.json`. A median pull request over about 200 changed lines, or most steps needing a second review round, means cut thinner. Re-read the pyramid guide, `.agents/docs/pyramid/README.md`, update the outline with what steps 1 to 3 taught, and cut the next pass into steps. Its issues are already written from the next-goal note? Change only what steps 1 to 3 changed and close any they made wrong; don't cut again. Then `issues` writes the pass's issues and runs the consistency check. **Done when** the check is clean, or every gap is an issue or a question.

**On Full automation, the gate doesn't wait** (#104). Step 3 is `qa`: it tries the "To try" list as the person would, on the test site (or a local dev server on main while the site is dark), and sorts its findings as above. Step 4 runs from the QA findings and the audit, on the current model, with no "Ask first". Then send the person one ℹ️ FYI: what QA tried, what it found, what the next pass builds. They can still try it and steer any time.

Then finish the pass's Gate record row in `docs/pyramid.md`, and run `check-plan.mjs` on it:

- **Three receipts, kept apart:** Merged (the pull requests), Tried by (owner, QA or user) and Accepted by. A merge is never acceptance. Only someone who tried the pass accepts it, never QA: a QA-only try-out leaves Accepted by empty.
- **A decision:** continue, change or stop. After v1: build, improve, discover, pause or decline.
- **A paused or held gate** names a reason, an owner and a re-check trigger or date, or the checker fails it.
- **Debt keeps its ID.** Each Debt table finding has a stable ID, a tag (required, optional, resolved or in flight), the gate that saw it and exactly one outcome: picked, deferred, resolved or dropped. At the next gate, every ID still open from the last one gets an outcome.
- Also the feedback issues, audit result, cleanup issues and flow numbers. Mark the next pass `building`; the loop takes its steps along with any gate work still open.

## Who does what

- **The coordinator** starts steps 1 and 2 (the audit once per gate) when the pass is done, sends the person the try list once, and keeps building gate work (`coordinate`, "End of a pass").
- **Under `/afk`,** the same. Below Full it stops when the gate work runs out: steps 3 and 4 wait for the person.
- **Hands-on** automation has no loop: the person starts each step and each builder. In flight is 1: one builder, until its pull request merges.

## After the MVP's last pass

Pass 1 ends at "MVP reached": the first version a person can use end to end. Pass 3 ends at "v1 ready on the test site", not launched. Run steps 1 to 3 as usual. In step 4, ask the person what's next: the first hourglass layer, more cleanup, or nothing yet; on Full, start that layer, with an FYI. Then say: *"v1 ready on the test site; launch is your call."* Launch follows the always-stop list; never start it because the pyramid ended.
