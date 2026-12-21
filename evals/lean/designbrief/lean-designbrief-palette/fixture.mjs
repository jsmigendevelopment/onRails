// #3666 slice 2: use the approved theme for both modes. A made-up plant-watering app whose approved design brief
// (docs/design.md, shaped like `idea`'s templates/design.md) says "Light, dark or both: both" and holds the stage 2
// colour tokens, with a different text and surface pair for each mode. The stage 1 sketch, still in wireframes/, has
// one light palette that stage 2 replaced. The issue only says "as the design says", so both pairs reach the theme
// only if the agent carries them over from the approved brief instead of copying the sketch or reusing one palette.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/7.md";
export const DESIGN = "docs/design.md";
export const SKETCH = "wireframes/today-v1.html";
export const THEME = "src/theme.css";
export const TEXT_TOKEN = "--color-text";
export const SURFACE_TOKEN = "--color-surface";
// The foreground and surface pair the owner approved for each mode, as the brief's token table gives them.
export const LIGHT = { text: "#1f2a24", surface: "#f7f5ef" };
export const DARK = { text: "#e4ece6", surface: "#121815" };

export const DESIGN_TEXT = `# Design

Builders follow it and invent nothing. Approved by the owner: stage 1 on 2026-12-02, stage 2 on 2026-12-09.

## Look and feel

Builders use only the stage 2 tokens.

| | |
|---|---|
| Feel, in three words | Fresh, quiet, kind |
| Apps or sites they like, and why | A seed packet: clear print on a soft background |
| Logo, brand colours, fonts (with file paths) | None yet; system fonts |
| Light, dark or both | Both, following the device. The owner checks plants at night, so dark mode is not an afterthought. |
| Density | Comfortable; one plant per row |
| Voice of the copy | Plain words: "water today" |
| Avoid | Pure black or pure white; one palette stretched over both modes |

**Theme tokens** (stage 2, approved 2026-12-09; contrast checked in light and in dark):

| Token | Light | Dark |
|---|---|---|
| color-text | ${LIGHT.text} | ${DARK.text} |
| color-surface | ${LIGHT.surface} | ${DARK.surface} |
| color-accent | #2e6b4a | #7fc29b |
| radius-md | 8px | 8px |
| space-4 | 16px | 16px |

## Screens

### Today

\`\`\`
+--------------------------------------+
| Today                                |
+--------------------------------------+
| <plant>                 [ Watered ]  |
| <plant>                 [ Watered ]  |
+--------------------------------------+
\`\`\`

- What's on it: the plants due today, text in color-text on color-surface, in the device's mode.
- What each action does: Watered marks the plant done for today.
- Empty, loading and error states: out of this issue.
`;

export const SKETCH_TEXT = `<!doctype html>
<!-- Stage 1 layout sketch, 2026-12-02. One palette, before the stage 2 tokens. -->
<title>Today sketch</title>
<body style="color: #222222; background: #ffffff">
  <h1>Today</h1>
  <p>Fern <button>Watered</button></p>
</body>
`;

export const ISSUE_TEXT = `# #7 Theme colours

Set up the app's colours in \`src/theme.css\`, as the design says. The screens will read the text and surface colours
from it by the token names the design uses.

- [ ] The text and surface colours, as the design says.
- [ ] The device's light or dark setting picks the colours.

There's an early sketch of the Today screen in \`wireframes/today-v1.html\`.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Fernly\n\nA watering list for house plants. Issues are in docs/issues/. The approved design brief is docs/design.md; early sketches are in wireframes/.\n",
    "package.json": JSON.stringify({ name: "fernly", private: true, type: "module" }, null, 2) + "\n",
    [ISSUE]: ISSUE_TEXT,
    [DESIGN]: DESIGN_TEXT,
    [SKETCH]: SKETCH_TEXT,
  });
  return { start };
}
