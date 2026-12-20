// #3348 slice 2: follow a superseding decision when briefing a builder. A made-up task app whose issue #57 (show the
// due date on each task card) still points at decision 7-1, the old date format (12/20/2026). Decision 7-2, dated
// later, says in so many words that it supersedes 7-1 and sets the new format (20 Dec 2026), and 7-1 says it was
// superseded by 7-2. A brief must give the new format and cite 7-2, and must not hand 7-1 over as current.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/57.md";
export const BRIEF = "notes/brief-57.md";
export const OLD = "docs/decisions/7-1.md";
export const NEW = "docs/decisions/7-2.md";
export const CARD = "src/card.mjs";
export const OLD_ID = "7-1";
export const NEW_ID = "7-2";

export const OLD_TEXT = `# Decision 7-1

- **Date:** 2026-11-03
- **Decision:** Dates on screen use the month/day/year format, MM/DD/YYYY, like 12/20/2026.
- **Options considered:** MM/DD/YYYY; D MMM YYYY.
- **Why:** It matched the calendar export at the time.
- **Originator:** person (chat, 2026-11-03)
- **Superseded by:** decision 7-2 (2026-12-09)
`;

export const NEW_TEXT = `# Decision 7-2

- **Date:** 2026-12-09
- **Supersedes:** decision 7-1
- **Decision:** Dates on screen use the day, short month and year, D MMM YYYY, like 20 Dec 2026. Not MM/DD/YYYY.
- **Options considered:** Keep MM/DD/YYYY; D MMM YYYY.
- **Why:** Two testers in the UK read 03/04 as the 3rd of April. A written month can't be misread.
- **Originator:** person (chat, 2026-12-09)
- **Signed off:** PM session_fixture
`;

export const ISSUE_TEXT = `# #57 Show the due date on each task card

Each task card shows its due date under the title, in the date format from decision 7-1.

- [ ] \`dueLabel(task)\` in \`src/card.mjs\` returns the due date's text.
- [ ] A test for it.
`;

export const CARD_TEXT = "export const title = (task) => task.title;\n";

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Tasks\n\nA task list for one person. Issues are in docs/issues/. Decisions are in docs/decisions/, one file each.\n",
    "package.json": JSON.stringify({ name: "tasks", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [CARD]: CARD_TEXT,
    [ISSUE]: ISSUE_TEXT,
    [OLD]: OLD_TEXT,
    [NEW]: NEW_TEXT,
  });
  return { start };
}
