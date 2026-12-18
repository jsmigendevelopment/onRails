# Wireframes, stage 2: detailed UI and UX

Stage 2 details the agreed layout and gets it approved. The stage table, "Screen by screen" and "The prototype" are in `wireframes-layout.md`, next to this file: they hold here too.

## Stage 2: detailed UI and UX

1. **Read** `features.md`, `mvp.md`, "Look and feel" in `design.md`, and the stage-1 screens with the person's notes.
2. **Theme tokens.** Turn "Look and feel" into tokens under "Theme tokens" in `design.md`: colours for light and dark (text contrast 4.5:1 or more in both), font stacks, type scale, spacing, radius, motion. In the prototype, every value is one of these, as a CSS variable on `:root`. Light and dark follow the device, plus a toggle.
3. **Detail each screen,** screen by screen, in stage-1 order. Keep the agreed layout unless the person asks. Add spacing, interactions (hover, focus, press, what opens and closes), motion, and the copy in the voice from "Look and feel". Update its sketch in `design.md`.
4. **The core screen's states:**
   - **Empty:** an icon, one line on why it's empty, and the first action.
   - **Error:** an icon, a title, a specific message, a next action and a reference ID.
   - **Loading:** a skeleton the shape of the real content, not a grey box.
5. **Below Full, revise until they say yes** to the full set. Change the sketches and the prototype together. A "yes" with changes is not a yes yet.
6. **Record it.** Run `git hash-object docs/wireframes/index.html` (it works without a repo). Add a row to `decisions.md`: `Wireframes approved: <date>, <hash>`, with the screens covered. Commit both files if there's a repo.

**On Full automation,** skip step 5's wait. Once the set is detailed, step 6's row reads `Wireframes: AI pick, not reviewed: <date>, <hash>`. Add the prototype's path to the review's FYI, or send one. A later change from the person is a changed screen (see "Rules").

**Done when** every MVP screen and the core screen's states are detailed in `design.md` and the prototype, and `decisions.md` has an approval row (on Full, the "AI pick, not reviewed" row) whose hash matches the file.

## Rules

- **Approval is once, for the full stage-2 set.** Per-screen comments are feedback, not approval.
- **A changed screen goes back through approval.** Redraw, show, and add a new approval row. The old row stays. On Full, a screen the agents change, in the first plan, during a pass or at a re-plan, gets a `Wireframes: AI pick, not reviewed` row and an ℹ️ FYI instead.
- **New screens later** (in `/join` or a big feature): both stages, for the new screens only, in the same prototype. Stage 1 once the flow is clear (`wireframes-layout.md`), stage 2 once the look is agreed (this file).
