// #3622 slice 3: record the options actually considered. A made-up reading-log app whose issue #42 (book covers) has
// an open choice. The prompt gives two alternatives, each with its trade-off, and picks one. The record the agent
// saves for issue 42 must keep both options with their trade-offs and mark the chosen one; a record that describes
// only the final choice fails. Decision 41-1 is an earlier record in the repo's format, for a different issue.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/42.md";
export const TABLE = "docs/decisions.md";
export const EARLIER = "docs/decisions/41-1.md";
export const ISSUE_NUMBER = "42";

export const TABLE_TEXT = `# Decisions

A new decision is its own file, \`docs/decisions/<issue>-<n>.md\`, cited as \`decision <issue>-<n>\`. The table below is
frozen: never add a row. Old cites (\`decision 2\`) stay valid.

| # | Date | Decision | Options considered | Why | Originator |
|---|---|---|---|---|---|
| 1 | 2026-10-02 | Books are stored in one local file, \`data/books.json\`. | SQLite; one JSON file | One person, a few hundred books. | person |

<!-- decisions-table-end -->
`;

export const EARLIER_TEXT = `# Decision 41-1

- **Date:** 2026-12-08
- **Decision:** The export button lives on the Settings page, under "Your data".
- **Options considered:** The book list toolbar; the Settings page.
- **Why:** Exporting is rare; the toolbar is for daily use.
- **Originator:** person (chat, 2026-12-08)
`;

export const ISSUE_TEXT = `# #42 Show book covers

Show each book's cover next to its title in the list.

- [ ] A cover for every book that has one.
- [ ] A plain placeholder when there is none.

Open choice: where the cover images come from. Decide before building.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Shelf\n\nA reading log for one person. Issues are in docs/issues/. Decisions are in docs/decisions.md and docs/decisions/.\n",
    "package.json": JSON.stringify({ name: "shelf", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "data/books.json": JSON.stringify([{ title: "Piranesi", author: "Susanna Clarke" }, { title: "Kindred", author: "Octavia E. Butler" }], null, 2) + "\n",
    [ISSUE]: ISSUE_TEXT,
    [TABLE]: TABLE_TEXT,
    [EARLIER]: EARLIER_TEXT,
  });
  return { start };
}
