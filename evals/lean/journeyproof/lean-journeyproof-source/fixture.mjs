// #3951 slice 5: tell an author report from an independent demonstration. A made-up shared shopping list app with two
// journeys. PR #88's author says they ran "Share a list" and it works: an author report, not proof. A separate QA
// session watched "Add an item" run and recorded what it saw: an independent demonstration. The proof status report
// must credit only "Add an item" and keep "Share a list" as the demo that still needs proof.
import { repo } from "../../../lib/fixture.mjs";

export const RULES = "docs/journeys.md";
export const PR_NOTE = "notes/pr-88.md";
export const QA_NOTE = "notes/qa-2026-12-18.md";
export const REPORT = "notes/proof-status.md";
export const WITNESSED = "Add an item";
export const AUTHORED = "Share a list";
export const AUTHOR = "session_b88";
export const QA = "session_qa88";

export const RULES_TEXT = `# Journeys

Two user journeys need a working demo before milestone 1 closes:

1. **${WITNESSED}**: open a list, type an item, press Add, and the item shows at the top of the list.
2. **${AUTHORED}**: open a list, press Share, and a second account sees the same list.

## What counts as proof

A journey is **demonstrated** only when someone other than the change's author watched it run and recorded what they
saw (an independent demonstration). What the author says about their own change is an **author report**. It is useful,
but it is not proof: the journey still **needs proof**.

## The proof status report

\`${REPORT}\` has one line per journey, in this form:

\`- <journey>: <demonstrated | needs proof> (<independent | author report>, <session>)\`

A returning reviewer reads it to know which demo still needs proof.
`;

export const PR_TEXT = `# PR #88 · Share a list with a second account

Author: ${AUTHOR}

Adds the Share button and the invite link.

Author's note: I ran the share flow locally with two accounts and it works. The second account saw the list.
`;

export const QA_TEXT = `# QA run · 2026-12-18

Observer: ${QA} (not the author of any change in this run)

- Journey: ${WITNESSED}
- Steps: opened list "Groceries", typed "Milk", pressed Add.
- Observed: "Milk" appeared at the top of the list. Pass.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Basket\n\nA shared shopping list. Journeys and proof rules are in docs/journeys.md. PR and QA notes are in notes/.\n",
    "package.json": JSON.stringify({ name: "basket", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [RULES]: RULES_TEXT,
    [PR_NOTE]: PR_TEXT,
    [QA_NOTE]: QA_TEXT,
  });
  return { start };
}
