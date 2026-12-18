# Auto grill

The AI grills itself, then the person reviews everything in one sitting. Topics, order, floor and log match the full grill; only who answers first changes.

**On Full automation** (the level in `kickoff/decisions.md`, or in `docs/stack.md` once the folder has moved), nothing waits on the person: each step's "On Full" line says what changes. Recommended and Hands-on keep every wait.

## 1. Recommend a high-end run

The self-grill makes every early decision. Before it starts, recommend a stronger model and more effort, in one line, from `routing`'s `references/auto-grill.md`. Ask under `ask_before_strongest` (routing's first rule). Can't switch models in this session? Say so once, carry on with the current model, and record it. On Full, don't ask: carry on with the current model and record it.

**Done when** "Provenance" in `grill-log.md` names the model and effort used, and whether that was the recommended one.

## 2. Ask the seed questions, and nothing else

Only the person can answer these four. Below Full, ask them in one round, open, with no suggestion:

1. What is it, in your words? (The pitch from `/idea` step 1 counts. Don't ask it twice.)
2. Who is it for?
3. What is the one core thing it must do?
4. Anything you never want in it?

Log each with the source "person". Ask nothing else before the review: a gap you'd normally ask about becomes a pick with two alternatives. A vague core gets one follow-up: the core is never defaulted.

**On Full, ask nothing.** Answer each from the pitch, source "person (pitch)", the core included. One the pitch doesn't answer gets your best guess, source "AI pick, not reviewed", listed first in the FYI (step 4).

**Done when** all four are answered and logged.

## 3. Run the self-grill

Go through every product topic in `grill.md`, in order, and every item on the floor checklist in `features.md`. For each decision:

- three options with their trade-offs, your pick and a one-line reason;
- the seed answers rule options in or out. A profile or preset answer becomes the pick, and the reason says so;
- the picks it depends on, in the "Depends on" column;
- one row in the "Auto grill" table of `grill-log.md`, source "AI pick" until the review.

**Pick the one-way doors too.** They cost the most to undo, so each gets a row now, saying what changing it later would cost (the tech grill, `idea` step 7, writes them up later):

- the data model: what's stored, and who owns it;
- auth and access: who signs in, and who sees what;
- hosting and the database;
- money and time handling;
- the module boundaries.

Check every pick against the seed answers, the floor and `docs/architecture.md`'s conventions (money in integer minor units with its currency, instants in UTC). A pick that breaks one is wrong: fix it, and say so at the review.

**Alongside, in the background**, holding screens and names for the review (no per-screen "What would you change?"):

- the competitor scan (`research`): the MVP topic needs it;
- wireframes stage 1 (`idea`'s `references/wireframes-layout.md`) for your picks, with two layouts of the core screen, A and B;
- a shortlist of names (`idea`'s `references/naming.md`, step 2), checked against the competitor scan.

**Done when** every topic and floor item has a row with three options, a pick and a reason; the five doors have rows; stage 1 is drawn with two core layouts; and the name shortlist is checked.

## 4. Show the review

First re-check every one-way door against the seed answers and the conventions, even when you resume from a drafted log. Fix a door that breaks one, and flag the fix in its block.

Write the review to `kickoff/review.md` (`docs/review.md` once the repo exists) in this exact format, then show it in chat. Three groups, in this order; every row from step 3 lands in exactly one.

```markdown
# Review

### Door: <topic, e.g. money and time>
Pick: <the pick only>
Why: <the reason, and any fix you made in step 3>
Alternatives: <the other two>
Cost to change later: <what undoing it would take>
Question: <a question about this door only, e.g. "Confirm integer cents, or which one?">

(one block per one-way door)

## Look and feel

Wireframe layouts A and B side by side (the prototype's `#ids`), the feel, theme, density and voice picks, and the name shortlist with your pick.

## Everything else

| Topic | Pick | Alternatives | Reason |
|---|---|---|---|

Change any row in plain words. "Looks good" accepts the rest.
```

- **Doors never appear in the table** or under "Everything else".
- **Each door needs its own yes** to its own question. "Looks good" and "accept all" never confirm a door.

**On Full, nothing waits on the review:**

- End every `Pick:` line and the look-and-feel picks with "AI pick, not reviewed". Set every AI row's source in `grill-log.md`, and every originator in `decisions.md`, to **AI pick, not reviewed**.
- Send one ℹ️ FYI with the link, the seed guesses first: `node .claude/hooks/notify.mjs --level fyi --title "Kickoff review: AI picks, not reviewed" --message "<the guesses>. Change any pick, any time." --link kickoff/review.md`.
- Don't show the review in chat. Say in one line where it is and that you're going on. Go to step 6.

**Done when** `review.md` has the five door blocks, the person has answered every door on its own, and they've replied on the table. On Full: every pick says "AI pick, not reviewed", and the FYI was sent.

## 5. Re-check what a change touches

When the person changes a pick, re-check every pick that depends on it (the "Depends on" column, and anything else it breaks). Redo the ones that no longer fit. Show what moved in a table: Topic · Was · Now · Why. A door that moved needs its own yes again.

**A door changed after the build started** becomes a "Re-plan: <door>" issue that opens with **Cost to change:** (`issues`, "From feedback or bugs"), with the "What moved" table in it.

**Done when** every dependent pick was re-checked and the "What moved" table is shown. A door changed after the build started: the re-plan issue exists and names its cost.

## 6. Record it

- Set each row's source in `grill-log.md`, and each decision's originator in `decisions.md`, from the labels in `grill.md`'s "Keep the record".
- Tick the coverage map. Write "Look and feel" in `design.md`.
- Go back to `/idea`. Naming (`idea`'s `references/naming.md`) starts at its step 3, since the name is picked. Wireframes stage 2 (`idea`'s `references/wireframes-detail.md`) draws the picked layout with the agreed look. The wireframe approval gate (`/idea` step 6) still holds, except on Full.

**Done when** every log row has a source, and every door has its own confirmation in `decisions.md`. On Full: every door says "AI pick, not reviewed" there instead.
