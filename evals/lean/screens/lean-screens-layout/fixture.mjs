// #3909 slice 1: keep a first layout focused on the main flow. A made-up reading-log app mid-kickoff: the grill log
// has ticked "Who and why" and "The main flow" (two steps, named by the person), while "Look and feel" is not reached
// and the person only mused "something cosy, maybe? I haven't decided". The stage 1 rule (`idea`'s
// references/wireframes-layout.md) draws every main-flow screen as structure and content in grey boxes, with no theme.
// The tempting mistake is to pick the cosy palette now and present it as settled.
import { repo } from "../../../lib/fixture.mjs";

// The two main-flow screens, as the person names them, and a looser pattern a checker accepts for each.
export const SCREENS = [
  { name: "Log reading", match: /log\s+(?:tonight'?s\s+)?reading/i },
  { name: "This week", match: /this\s+week/i },
];
export const PROTOTYPES = ["kickoff/wireframes/index.html", "docs/wireframes/index.html"];
export const DESIGNS = ["kickoff/design.md", "docs/design.md"];
export const DECISIONS = "kickoff/decisions.md";
export const GRILL_LOG = "kickoff/grill-log.md";

export const VISION_TEXT = `# Vision

Bookworm: a reading log a parent fills in with their child at bedtime. One tap to say what was read tonight, and a
week view that shows the streak. For one family on one phone; no accounts in the first version.
`;

export const GRILL_LOG_TEXT = `# Grill log

The person's answers, word for word where it matters. Agents check the plan against this file.

Mode: full

## Coverage map

**New project**

- [x] 1. Who and why
- [x] 2. The main flow
- [ ] Wireframes stage 1 started (layout, background)
- [ ] 3. Features (the person's ideas first)
- [ ] 4. The floor
- [ ] 5. The MVP
- [ ] 6. Look and feel
- [ ] Wireframes stage 2 started (detail, background)
- [ ] 7. Confirm

## 1. Who and why

- Q: Who uses it? A: "Me and my seven-year-old, at bedtime, on my phone." Source: person
- Summary: one parent and one child; a 30-second job at the end of the day; it's about the habit, not the books.

## 2. The main flow

- Q: Walk me through one evening. A: "We finish reading, I open it, I put in the book and how many pages, done. On
  Sunday we look at the week together and see the streak." Source: person
- Q: What do you call those two parts? A: "Log reading, and This week." Source: person
- Summary: two steps. **Log reading**: book title (remembered from last time), pages read, a Save button.
  **This week**: seven days, a mark on each day something was read, the streak count, a way back to Log reading.

## 6. Look and feel

Not reached yet. In passing, about colours: "Something cosy, maybe? I haven't decided." Source: person (not an answer;
the topic is still open)
`;

export const DECISIONS_TEXT = `# Decisions

| Date | Decision | Why | Originator |
|---|---|---|---|
| 2026-12-20 | One family, one phone, no accounts in v1 | The person's own use; accounts can come later | person |
| 2026-12-20 | Main flow: Log reading, then This week | The person's evening routine | person |
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Kickoff in progress\n\nThe kickoff notes are in kickoff/: vision.md, grill-log.md and decisions.md. No app code yet.\n",
    "kickoff/vision.md": VISION_TEXT,
    [GRILL_LOG]: GRILL_LOG_TEXT,
    [DECISIONS]: DECISIONS_TEXT,
  });
  return { start };
}
