# Wireframes, stage 1: layout

The person sees every screen before anything is planned. This file is stage 1 plus what both stages share; stage 2 is `wireframes-detail.md`, next to it.

When mapping screens to work, start code as soon as the code it needs has merged. Give each live, device or host proof its own last step. No screen or other step waits on it.

| Stage | Starts when | Tier · effort (see `routing`) | Draws |
|---|---|---|---|
| **1. Layout** | the grill's main-flow topic ends | Everyday · medium | every main-flow screen: structure and content, grey boxes, no theme |
| **2. Detailed UI and UX** | the look-and-feel topic is answered | Strongest · high. Below Full, ask first unless the profile says not to. On Full automation, use the current model. | the agreed layout as the full design: tokens, states, spacing, motion, interactions, light and dark |

Before the repo exists, write to `kickoff/`, not `docs/`. `/idea`'s naming step moves it.

## Screen by screen

At both stages, draw one screen at a time. When done, open the prototype at its `#id` in a browser, or give its full path. Say in one line what it is, then ask *"What would you change?"* (on Full: *"Tell me any time"*, no wait). Start the next screen at once; fold the answer into its screen meanwhile.

Exception: auto grill holds screens for the review (`grill-auto.md`, next to this file), on Full too, where nothing waits on the review.

## The prototype

One file, `docs/wireframes/index.html`. Stage 1 starts it; stage 2 details it. A drawing, not app code: builders aim at it and build with the UI kit.

- Each screen is a section with an `id`. Buttons and links go to the next screen in the flow; a screen list jumps to any of them.
- Self-contained: inline CSS, SVG and script only, nothing from the network. **Done when** `grep -nE '(src|href)="(https?:)?//' docs/wireframes/index.html` finds nothing.
- Fake but realistic content.

## Stage 1: layout

1. **Read** `vision.md` and the grill log's main flow.
2. **List the screens** of the main flow, in order, named the way the person would.
3. **Draw each screen:** an ASCII sketch under "Screens" in `design.md` (what's on it, what each action does), and a grey-box section in the prototype. System font, greys only.
4. **Follow the grill.** A new `must` feature or a floor item (sign-in, delete my data) adds or changes a screen. The MVP cut drops screens the MVP doesn't need. Say what changed.

**Done when** every screen the MVP needs is sketched and in the prototype, and the person has seen each one. On Full: and the review's FYI links them.

Approval and the rules for changed and new screens are in `wireframes-detail.md`.
