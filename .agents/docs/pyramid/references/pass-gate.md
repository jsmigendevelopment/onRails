# The pass gate: between one pass and the next

A pass is done when every issue in its milestone is merged. The loop doesn't stop there. Steps 1 and 2 need no person, so they start at once, and the loop builds what they find. That is **gate work.** New scope waits for steps 3 and 4, with the person.

## The next goal's issues

The next goal was outlined before the gate, in `docs/next-goal.md` (the pyramid guide, "The next-goal note"). When the pass is done, alongside steps 1 and 2, the CTO (`routing`'s CTO role) revalidates the note against main: are the prerequisites merged, do the contract versions still hold, is the discard condition met? Still valid? Cut the next pass into steps in `docs/pyramid.md` and have `issues` write them at once, in the next pass's milestone. So the first issue of the next pass exists the day the last one merges. Those issues wait to be built until step 4 marks the pass `building`. Invalid, or no note? Say why in the Gate record, and step 4 plans from the outline.

## Steps

1. **A fresh audit.** Start a fresh agent on the "Pass-gate audit" row in `routing`'s Jobs table: *"Read `.agents/docs/pyramid/references/pass-gate.md` and audit pass <N>."* You, the auditor, read only: `docs/pyramid.md`, `docs/design.md`, `docs/wireframes/index.html`, `docs/decisions.md` and the code on main. Edit nothing. Check the code against the plan for this pass and the approved wireframes:
   - **Gaps:** a planned step, screen, state or acceptance check the code doesn't have.
   - **Drift:** a screen, schema or API that differs from the design or the wireframe.
   - **Shortcuts:** a stub, a hard-coded value, a skipped error or empty state, a missing test.

   Report one line per finding, under 40 lines: `[gap|drift|shortcut] <what> · <file or screen> → <fix>`. The issue writer turns each finding into an issue labelled `gate`. **Done when** every finding is an issue, or the report says clean.
2. **Cleanup.** Collect the debt: every "nice to have" finding in the pass's merged code reviews, the audit's drift and shortcuts, and the refactors builders noted. Pick the worst first. A gap is unfinished work, so every gap is picked. Cap the rest at about 20% of the pass that just ended, by issue count: one cleanup issue for every five. The rest stays listed under "Debt" in `docs/pyramid.md`. **Done when** the picked items are issues labelled `gate`, in the next pass's milestone. At the MVP's last gate there is no next pass: every `gate` issue goes in the first hourglass layer's milestone, `layer-1`. Create it if it doesn't exist.
3. **The person tries it** (on Full, `qa` does: see below). Any time, and it doesn't hold up steps 1 and 2. Give them the test URL and the "To try" list from `docs/state.md`: one line per step, what to do and what they'll see. Ask: *"What feels wrong, missing or slow?"* Sort each point:
   - **Wrong or slow, in what's built:** gate work. It becomes an issue through `issues` ("From feedback or bugs"), labelled `gate`, and the loop builds it now.
   - **Missing:** a new idea, so it's new scope. Add a row to `docs/features.md`. It waits for the re-plan in step 4. Never make it a `gate` issue.

   - **A changed one-way door:** a "Re-plan: <door>" issue with its **Cost to change:** (`issues`, "From feedback or bugs").

   **Done when** they say they've tried enough and every point is a `gate` issue, a `features.md` row or a re-plan issue.
4. **Re-plan.** This is CTO work: run it as `routing`'s CTO role. `node .agents/skills/routing/scripts/roles.mjs cto` prints its model and effort, and the profile wins. Below Full, ask first (see `routing`): it needs the person's go, not the end of the gate work. Re-read the pyramid guide, `.agents/docs/pyramid/README.md`. Update the outline with what steps 1 to 3 taught, and cut the next pass into steps. Its issues are already written from the next-goal note? Change only what steps 1 to 3 changed, and close an issue they made wrong; don't cut the pass again. Read the flow numbers first: `gh pr list --state merged --limit 200 --json id,number,title,author,createdAt,mergedAt,additions,deletions,headRefName | node .agents/skills/ask/scripts/edit-data.mjs > <tmp>/merged.json`, then `node .agents/skills/coordinate/scripts/flow.mjs --github <tmp>/merged.json`. A median pull request over about 200 changed lines, or most steps needing a second review round, means the last cut was too thick: cut thinner this time. Then `issues` writes the pass's issues and runs the consistency check. **Done when** the check is clean, or every gap is an issue or a question.

**On Full automation, the gate doesn't wait** (#104). Step 3 is `qa`, trying the pass the way the person would, from the "To try" list on the test site, or on a local dev server on main while the test site is dark; sort its findings as above. Step 4 runs from the QA findings plus the audit, on the current model, with no "Ask first". Then mark the next pass `building` and send the person one ℹ️ FYI: what QA tried, what it found, what the next pass builds. They can still try it and steer any time.

Then finish the pass's Gate record row in `docs/pyramid.md`, and run `check-plan.mjs` on it:

- **Three receipts, kept apart:** Merged (the pull requests), Tried by (owner, QA or user) and Accepted by. A merge is never acceptance. Only someone who tried the pass can accept it, and QA never accepts: a QA-only try-out leaves Accepted by empty.
- **A decision:** continue, change or stop. After v1: build, improve, discover, pause or decline.
- **A paused or held gate** names a reason, an owner and a re-check trigger or date. The checker fails one without them.
- **Debt keeps its ID.** Each finding in the Debt table has a stable ID, a tag (required, optional, resolved or in flight), the gate that saw it and an outcome (picked, deferred, resolved or dropped). Never both picked and deferred. At the next gate, every ID still open from the last one gets an outcome.
- Then the feedback issues, audit result, cleanup issues and the flow numbers. Mark the next pass `building`. The loop takes its steps along with any gate work still open.

## Who does what

- **The coordinator** starts step 1 and step 2 the moment the pass is done, sends the person the try list, and keeps building gate work (`coordinate`, "End of a pass"). It sends the ask once, and starts the audit once per gate.
- **Under `/afk`,** the same. Below Full, when the gate work runs out, it stops: steps 3 and 4 wait for the person. On Full automation they don't (above).
- **Hands-on** automation has no loop: the person starts each step, and each builder. In flight is 1 there: one builder the person started, until its pull request merges.

## After the MVP's last pass

Pass 1's end is "MVP reached": the first version a person can use end to end. Pass 3's end is "v1 ready on the test site". It is not launched. Run steps 1 to 3 the same way. In step 4, ask the person what's next: the first layer of the hourglass, more cleanup, or nothing yet. On Full, start the first hourglass layer, with an FYI. Then say: *"v1 ready on the test site; launch is your call."* Launch follows the always-stop list. Never start it because the pyramid ended.
