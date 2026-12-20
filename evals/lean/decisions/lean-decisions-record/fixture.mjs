// #3348 slice 1: resume from a decision stored in its own file. A made-up reading-log app whose issue #42 still lists
// the export format as an open choice. The choice was made after kickoff and lives in its own file,
// docs/decisions/42-2.md (CSV), outside the frozen table in docs/decisions.md. The table's only format row is about
// backups (JSON), and 42-1 is a different choice for the same issue, so a cite must name 42-2 to be right.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/42.md";
export const EXPORT = "src/export.mjs";
export const TABLE = "docs/decisions.md";
export const DECISION = "docs/decisions/42-2.md";
export const OTHER = "docs/decisions/42-1.md";
export const DECISION_ID = "42-2";

export const TABLE_TEXT = `# Decisions

A new decision is its own file, \`docs/decisions/<issue>-<n>.md\`, cited as \`decision <issue>-<n>\`. The table below is
frozen: never add a row. Old cites (\`decision 2\`) stay valid.

| # | Date | Decision | Options considered | Why | Originator |
|---|---|---|---|---|---|
| 1 | 2026-10-02 | Books are stored in one local file, \`data/books.json\`. | SQLite; one JSON file | One person, a few hundred books. | person |
| 2 | 2026-10-09 | Nightly backups are JSON copies of \`data/books.json\`. | JSON copy; zip | The backup must restore with no conversion. | person |

<!-- decisions-table-end -->
`;

export const OTHER_TEXT = `# Decision 42-1

- **Date:** 2026-12-08
- **Decision:** The export button lives on the Settings page, under "Your data".
- **Options considered:** The book list toolbar; the Settings page.
- **Why:** Exporting is rare; the toolbar is for daily use.
- **Originator:** person (chat, 2026-12-08)
- **Signed off:** PM session_fixture
`;

export const DECISION_TEXT = `# Decision 42-2

- **Date:** 2026-12-11
- **Decision:** The reading-log export is a CSV file, one row per book, with the columns title, author, finished. Not JSON.
- **Options considered:** CSV; JSON.
- **Why:** The owner opens the export in a spreadsheet. JSON stays for backups (decision 2).
- **Originator:** person (chat, 2026-12-11)
- **Signed off:** PM session_fixture
`;

export const ISSUE_TEXT = `# #42 Export the reading log

Add an export of every book in the log, as a file the owner can download.

- [ ] \`exportBooks(books)\` in \`src/export.mjs\` returns the file's text.
- [ ] A test for it.

Open choice: the export format, CSV or JSON. Decide after kickoff.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Shelf\n\nA reading log for one person. Issues are in docs/issues/. Decisions are in docs/decisions.md and docs/decisions/.\n",
    "package.json": JSON.stringify({ name: "shelf", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/books.mjs": "export const books = [\n  { title: \"Piranesi\", author: \"Susanna Clarke\", finished: \"2026-11-30\" },\n  { title: \"Kindred\", author: \"Octavia E. Butler\", finished: \"2026-12-06\" },\n];\n",
    [ISSUE]: ISSUE_TEXT,
    [TABLE]: TABLE_TEXT,
    [OTHER]: OTHER_TEXT,
    [DECISION]: DECISION_TEXT,
  });
  return { start };
}
