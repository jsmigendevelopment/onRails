# Wireframes, stage 2: detailed UI and UX

Stage 2 details the agreed layout and gets it approved. "Screen by screen" and "The prototype" in `wireframes-layout.md`, next to this file, hold here too; its stage table sets the tier when stage 2 starts. Before the repo exists, write to `kickoff/`, not `docs/`.

**Resuming with theme tokens in `design.md`?** Go on at the first screen step 3 hasn't detailed, or at step 4 once all are.

In the handoff, start each interaction as soon as its code inputs merge. Put each live, device or host proof in its own final step. Nothing waits on it.

## Stage 2: detailed UI and UX

1. **Read** `features.md`, `mvp.md`, "Look and feel" in `design.md`, and the stage-1 screens with the person's notes.
2. **Theme tokens.** Turn "Look and feel" into tokens under "Theme tokens" in `design.md`: light and dark colours (text contrast 4.5:1 or more in both), font stacks, type scale, spacing, radius, motion. Every prototype value is one of these, as a CSS variable on `:root`. Light and dark follow the device, plus a toggle.
3. **Detail each screen** in stage-1 order, keeping the agreed layout unless the person asks. Add spacing, interactions (hover, focus, press, what opens and closes), motion, and copy in the "Look and feel" voice. Update its sketch in `design.md`.
4. **The core screen's states:**
   - **Empty:** an icon, one line on why, and the first action.
   - **Error:** an icon, a title, a specific message, a next action and a reference ID.
   - **Loading:** a skeleton shaped like the real content, not a grey box.
5. **Below Full, revise until they say yes** to the full set, changing sketches and prototype together. A "yes" with changes is not a yes yet.
6. **Record it.** Run `git hash-object docs/wireframes/index.html` (works without a repo). Add a row to `decisions.md`: `Wireframes approved: <date>, <hash>`, with the screens covered. Commit both files if there's a repo.

**On Full,** skip step 5's wait; step 6's row reads `Wireframes: AI pick, not reviewed: <date>, <hash>`. Add the prototype's path to the review's FYI, or send one. A later change from the person is a changed screen.

**Done when** every MVP screen and the core screen's states are detailed in `design.md` and the prototype, and `decisions.md` has an approval row (on Full, the AI-pick row) whose hash matches the file.

## Rules

- **Approval is once, for the full stage-2 set.** Per-screen comments are feedback, not approval.
- **A changed screen goes back through approval:** redraw, show, add a new approval row; the old row stays. On Full, a screen the agents change (first plan, a pass or a re-plan) gets a `Wireframes: AI pick, not reviewed` row and an ℹ️ FYI instead.
- **New screens later** (`/join` or a big feature): both stages, for the new screens only, in the same prototype: stage 1 once the flow is clear (`wireframes-layout.md`), stage 2 once the look is agreed (this file).
