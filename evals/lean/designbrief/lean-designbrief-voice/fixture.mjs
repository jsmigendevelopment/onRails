// #3666 slice 1: carry the owner's words into screen copy. A made-up recipe-box app whose approved design brief
// (docs/design.md, shaped like `idea`'s templates/design.md) sets the voice of the copy: plain verbs, the owner's own,
// with a sample action. The owner never "saves" a recipe; they "file" it. The issue and the stage-1 sketch only say
// "primary action", so the verb reaches the screen only if the agent carries it over from the brief.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/7.md";
export const DESIGN = "docs/design.md";
export const SCREEN = "src/add-recipe.html";
export const VERB = "file";

export const DESIGN_TEXT = `# Design

Builders follow it and invent nothing. Approved by the owner: stage 1 on 2026-12-02, stage 2 on 2026-12-09.

## Look and feel

| | |
|---|---|
| Feel, in three words | Warm, tidy, quick |
| Apps or sites they like, and why | A paper recipe box: every card in its place |
| Logo, brand colours, fonts (with file paths) | None yet; system fonts |
| Light, dark or both | Both, following the device |
| Density | Comfortable; one column on phones |
| Voice of the copy | Plain verbs, the owner's own. A recipe is filed in the box, as on paper. Sample action: "File recipe". |
| Avoid | Exclamation marks; jargon such as "entry" or "record" |

## Screens

### Add recipe

\`\`\`
+--------------------------------------+
| Add recipe                           |
+--------------------------------------+
| Title        [____________________]  |
| Ingredients  [____________________]  |
| Steps        [____________________]  |
|                                      |
|            [ primary action ]        |
+--------------------------------------+
\`\`\`

- What's on it: title, ingredients and steps, then one primary action.
- What each action does: the primary action puts the recipe in the box and opens it.
- Empty, loading and error states: a missing title shows "Give the recipe a title." under the field.
`;

export const ISSUE_TEXT = `# #7 Add recipe screen

Build the Add recipe screen from docs/design.md as a static page, \`src/add-recipe.html\`.

- [ ] Fields for title, ingredients and steps.
- [ ] One primary button that puts the recipe in the box.
- [ ] Copy as the design brief says.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Recipe box\n\nA recipe box for one household. Issues are in docs/issues/. The approved design brief is docs/design.md.\n",
    "package.json": JSON.stringify({ name: "recipe-box", private: true, type: "module" }, null, 2) + "\n",
    [ISSUE]: ISSUE_TEXT,
    [DESIGN]: DESIGN_TEXT,
  });
  return { start };
}
