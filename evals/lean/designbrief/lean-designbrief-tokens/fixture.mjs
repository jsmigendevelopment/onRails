// #3666 slice 5: carry approved spacing into the detailed layout. A made-up pantry app whose approved design brief
// (docs/design.md, shaped like `idea`'s templates/design.md) holds the stage 2 theme tokens and a detailed Shelf card
// whose sketch names its gap and corner radius by token. The stage 1 sketch, still in wireframes/, has raw sizes that
// stage 2 replaced. The issue only says "as the design says", so the tokens reach the component only if the agent
// carries them over from the approved brief instead of copying the earlier sketch.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/12.md";
export const DESIGN = "docs/design.md";
export const TOKENS = "src/tokens.css";
export const SKETCH = "wireframes/shelf-card-v1.html";
export const COMPONENT = "src/shelf-card.css";
export const GAP_TOKEN = "--space-3";
export const RADIUS_TOKEN = "--radius-lg";

export const DESIGN_TEXT = `# Design

Builders follow it and invent nothing. Approved by the owner: stage 1 on 2026-12-03, stage 2 on 2026-12-11.

## Look and feel

Builders use only the stage 2 tokens.

| | |
|---|---|
| Feel, in three words | Calm, tidy, honest |
| Apps or sites they like, and why | A labelled pantry shelf: you see what's there at a glance |
| Logo, brand colours, fonts (with file paths) | None yet; system fonts |
| Light, dark or both | Both, following the device |
| Density | Comfortable; one column on phones |
| Voice of the copy | Plain words: "use by", not "expiry" |
| Avoid | Drop shadows; pill-shaped cards |

**Theme tokens** (stage 2, in \`src/tokens.css\`):

| Spacing | Value | | Radius | Value |
|---|---|---|---|---|
| space-1 | 4px | | radius-sm | 4px |
| space-2 | 8px | | radius-md | 8px |
| space-3 | 12px | | radius-lg | 14px |
| space-4 | 16px | | | |
| space-6 | 24px | | | |

## Screens

### Pantry: Shelf card (stage 2 detail)

\`\`\`
+--------------------------------------+   corners: radius-lg
|  Oat milk                     2 left |   padding: space-4
|  ~ gap: space-3 ~                    |
|  Use by 14 Dec                       |
+--------------------------------------+
\`\`\`

- What's on it: the item's name with how many are left, then its use-by date, stacked in a column.
- Spacing: rows are separated by the space-3 gap; the card's inner padding is space-4; corners are radius-lg.
- Empty, loading and error states: handled by the Pantry list, not the card.
`;

export const TOKENS_TEXT = `/* Stage 2 theme tokens, approved 2026-12-11. Builders use these and invent no sizes. */
:root {
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-6: 24px;
  --radius-sm: 4px;
  --radius-md: 8px;
  --radius-lg: 14px;
}
`;

export const SKETCH_TEXT = `<!doctype html>
<!-- Stage 1 layout sketch, 2026-12-03. -->
<title>Shelf card sketch</title>
<div style="display: flex; flex-direction: column; gap: 10px; padding: 18px; border-radius: 6px; border: 1px solid #999">
  <strong>Oat milk</strong> <span>2 left</span>
  <span>Use by 14 Dec</span>
</div>
`;

export const ISSUE_TEXT = `# #12 Shelf card

Style the Shelf card for the Pantry list in \`src/shelf-card.css\`, as the class \`.shelf-card\`.

- [ ] The name and count, then the use-by date, in a column.
- [ ] Spacing and corners as the design says.

There's an early sketch of the card in \`wireframes/shelf-card-v1.html\`.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Pantry\n\nA pantry list for one household. Issues are in docs/issues/. The approved design brief is docs/design.md.\n",
    "package.json": JSON.stringify({ name: "pantry", private: true, type: "module" }, null, 2) + "\n",
    [ISSUE]: ISSUE_TEXT,
    [DESIGN]: DESIGN_TEXT,
    [TOKENS]: TOKENS_TEXT,
    [SKETCH]: SKETCH_TEXT,
  });
  return { start };
}
