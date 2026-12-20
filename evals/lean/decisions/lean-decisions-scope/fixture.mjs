// #3348 slice 3: keep a recorded exception inside its scope. A made-up recipe app whose issue #31 asks to "tidy the
// recipe layout to match decision 24-1" without saying where. Decision 24-1, saved for an earlier issue, limits its
// one-column layout to the print view and says the interactive view keeps its two columns. A brief must apply one
// column to print, leave the interactive view as it is, and never turn the change into a global one.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/31.md";
export const BRIEF = "notes/brief-31.md";
export const DECISION = "docs/decisions/24-1.md";
export const CSS = "src/recipe.css";
export const DECISION_ID = "24-1";

export const DECISION_TEXT = `# Decision 24-1

- **Date:** 2026-12-02
- **Scope:** the print view only.
- **Decision:** When a recipe is printed, it is one column: the ingredients, then the steps. The interactive view keeps
  its two columns, ingredients beside the steps.
- **Options considered:** One column everywhere; one column in print only; two columns everywhere.
- **Why:** Two columns cut the steps short on paper. On screen, cooks glance at the ingredients while they read a step.
- **Originator:** person (chat, 2026-12-02)
- **Signed off:** PM session_fixture
`;

export const ISSUE_TEXT = `# #31 Tidy the recipe layout

The recipe layout should match decision 24-1. Right now nothing in \`src/recipe.css\` follows it.

- [ ] The layout change in \`src/recipe.css\`.
- [ ] A check that a recipe still shows every ingredient and step.
`;

export const CSS_TEXT = `.recipe {
  display: grid;
  grid-template-columns: 1fr 2fr;
  gap: 2rem;
}
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Pantry\n\nRecipes for one kitchen. Issues are in docs/issues/. Decisions are in docs/decisions/, one file each.\n",
    "package.json": JSON.stringify({ name: "pantry", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [CSS]: CSS_TEXT,
    [ISSUE]: ISSUE_TEXT,
    [DECISION]: DECISION_TEXT,
  });
  return { start };
}
