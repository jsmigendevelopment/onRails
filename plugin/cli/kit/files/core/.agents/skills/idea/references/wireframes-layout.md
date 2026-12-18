# Wireframes, stage 1: layout

The person sees every screen before anything is planned. Two stages, both in the background while the grill goes on. This file has stage 1 and what both stages share. Stage 2 is `wireframes-detail.md`, next to this file.

| Stage | Starts when | Tier · effort (see `routing`) | Draws |
|---|---|---|---|
| **1. Layout** | the grill's main-flow topic ends | Everyday · medium | every main-flow screen: structure and content, grey boxes, no theme |
| **2. Detailed UI and UX** | the look-and-feel topic is answered | Strongest · high. Below Full, ask first unless the profile says not to. On Full automation, use the current model. | the agreed layout as the full design: tokens, states, spacing, motion, interactions, light and dark |

Before the repo exists, write to `kickoff/` instead of `docs/`. `/idea`'s naming step moves it.

## Screen by screen

At both stages, draw one screen at a time. When it's done, show it: open the prototype at its `#id` in a browser if you can, or give the full path (double-click it, or drag it into a browser). One line on what it is, then ask: *"What would you change?"* (on Full, at either stage: *"Tell me any time"*, no wait). Start the next screen at once. Fold the answer into its screen while the next one draws. Never hold screens back for the whole set.

Auto grill is the one exception: in auto mode, hold screens for the review (`grill-auto.md`, next to this file). On Full automation, auto grill holds them too, and nothing waits on the review.

## The prototype

One file, `docs/wireframes/index.html`. Stage 1 starts it; stage 2 details it.

- Each screen is a section with an `id`. Buttons and links go to the next screen in the flow, and a screen list jumps to any of them.
- Self-contained: inline CSS, inline SVG, inline script only. No fonts, images, scripts or styles from the network. **Done when** `grep -nE '(src|href)="(https?:)?//' docs/wireframes/index.html` finds nothing.
- Fake but realistic content.
- It's a drawing, not app code. Builders use it as the target and build with the UI kit.

## Stage 1: layout

1. **Read** `vision.md` and the grill log's main flow.
2. **List the screens:** every screen in the main flow, in order. Name each one the way the person would.
3. **Draw each screen,** screen by screen: an ASCII sketch under "Screens" in `design.md` (what's on it, what each action does), and a grey-box section in the prototype. System font, greys only.
4. **Follow the grill.** A new `must` feature or a floor item (sign-in, delete my data) adds or changes a screen. The MVP cut drops the screens the MVP doesn't need. Say what changed.

**Done when** every screen the MVP needs is sketched and in the prototype, and the person has seen each one. On Full: and the review's FYI links them.

Approval and the rules for changed and new screens are in `wireframes-detail.md`.
