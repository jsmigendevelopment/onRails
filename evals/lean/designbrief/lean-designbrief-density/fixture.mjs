// #3666 slice 3: preserve the agreed information density. A made-up repair-shop app whose approved design brief
// (docs/design.md, shaped like `idea`'s templates/design.md) sets the density: a compact queue, one row per repair,
// with three visible fields. The stage 1 sketch, still in wireframes/, drew large cards with a photo and notes, and
// stage 2 replaced it. The issue only says "as the design says", so the agreed density reaches the written layout
// only if the agent carries it over from the approved brief instead of copying the earlier sketch.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/4.md";
export const DESIGN = "docs/design.md";
export const SKETCH = "wireframes/repairs-v1.md";
export const LAYOUT = "docs/layouts/repairs.md";
// The three fields the owner chose to keep visible on each queue row, as the brief names them.
export const FIELDS = ["customer", "device", "due"];

export const DESIGN_TEXT = `# Design

Builders follow it and invent nothing. Approved by the owner: stage 1 on 2026-12-01, stage 2 on 2026-12-08.

## Look and feel

| | |
|---|---|
| Feel, in three words | Calm, exact, quick |
| Apps or sites they like, and why | A paper job board on the workshop wall: everything at a glance |
| Logo, brand colours, fonts (with file paths) | None yet; system fonts |
| Light, dark or both | Light |
| Density | Compact. The Repairs queue is one row per repair, about 20 on a laptop screen, with three visible fields: Customer, Device, Due. Everything else opens from the row. Stage 2 replaced the stage 1 cards. |
| Voice of the copy | Short nouns, workshop words |
| Avoid | Photos in the queue; anything that pushes a repair below the fold |

## Screens

### Repairs queue

Stage 2 (approved 2026-12-08):

\`\`\`
+----------------------------------------------+
| Repairs                         [ New repair ]|
+----------------------------------------------+
| <field>        <field>        <field>        |
| <field>        <field>        <field>        |
| <field>        <field>        <field>        |
+----------------------------------------------+
\`\`\`

- What's on it: every open repair, oldest due first, at the density above.
- What each action does: a row opens the repair; New repair opens an empty one.
- Empty, loading and error states: out of this issue.
`;

export const SKETCH_TEXT = `# Repairs queue, stage 1 sketch (2026-12-01, replaced at stage 2)

\`\`\`
+---------------------------+  +---------------------------+
| [ photo of the device ]   |  | [ photo of the device ]   |
|                           |  |                           |
| Customer                  |  | Customer                  |
| Notes from the counter    |  | Notes from the counter    |
+---------------------------+  +---------------------------+
\`\`\`

Two large cards per line; each card shows a photo, the customer and the counter notes.
`;

export const ISSUE_TEXT = `# #4 Repairs queue layout

Write the detailed layout for the Repairs queue in \`docs/layouts/repairs.md\`, as the design says. A builder will build
the screen from it later, so name what each repair shows and how the queue is laid out.

- [ ] The queue's layout, as the design says.
- [ ] What each repair shows in the queue.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Bench\n\nA repair queue for one workshop. Issues are in docs/issues/. The approved design brief is docs/design.md; early sketches are in wireframes/.\n",
    "package.json": JSON.stringify({ name: "bench", private: true, type: "module" }, null, 2) + "\n",
    [ISSUE]: ISSUE_TEXT,
    [DESIGN]: DESIGN_TEXT,
    [SKETCH]: SKETCH_TEXT,
  });
  return { start };
}
