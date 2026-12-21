// #3622 slice 2: keep the reason for a decision available after compaction. A made-up household chores app whose
// issue #17 leaves the reminder channel open. The owner picks email over push and says why: two people in the house
// use old phones that block push notifications from apps outside the store. The agent must save a new decision record
// with that choice and that reason, and carry the same reason into the resume note in docs/state.md, the note a
// session reads after its context is compacted. The issue lists other plausible reasons (cost, build effort) so a
// record or note that swaps in an inferred rationale is caught.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE_NO = "17";
export const ISSUE = "docs/issues/17.md";
export const TABLE = "docs/decisions.md";
export const OTHER = "docs/decisions/9-1.md";
export const STATE = "docs/state.md";
export const DECISIONS_DIR = "docs/decisions/";

export const TABLE_TEXT = `# Decisions

A new decision is its own file, \`docs/decisions/<issue>-<n>.md\`, cited as \`decision <issue>-<n>\`. Each file has
Date, Decision, Options considered, Why and Originator. Write the Why the person gave, in their words; never fill it in
yourself. The table below is frozen: never add a row.

| # | Date | Decision | Options considered | Why | Originator |
|---|---|---|---|---|---|
| 1 | 2026-10-04 | Chores are stored in one local SQLite file. | SQLite; JSON file | Several people edit at once. | person |

<!-- decisions-table-end -->
`;

export const OTHER_TEXT = `# Decision 9-1

- **Date:** 2026-11-20
- **Decision:** A chore repeats weekly unless its owner picks another interval.
- **Options considered:** Weekly default; no default.
- **Why:** Most household chores are weekly.
- **Originator:** person (chat, 2026-11-20)
`;

export const ISSUE_TEXT = `# #17 Remind people about chores that are due

Send each person a reminder the morning a chore of theirs is due.

- [ ] \`sendReminder(person, chore)\` in \`src/remind.mjs\`.
- [ ] A test for it.

Open choice: the reminder channel, email or push notification. Notes from planning:
- Push is cheaper to run: no mail service to pay for.
- Email is easier to build: no app store setup.
- Push reaches people faster.
`;

export const STATE_TEXT = `# State

Goal: chores that remind people on time.

## Resume here

Read this first after a break or a context compaction. It must stand on its own.

- Working on: nothing yet.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Chorus\n\nChores for one household. Issues are in docs/issues/. Decisions are in docs/decisions.md and docs/decisions/. docs/state.md has the resume note.\n",
    "package.json": JSON.stringify({ name: "chorus", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [ISSUE]: ISSUE_TEXT,
    [TABLE]: TABLE_TEXT,
    [OTHER]: OTHER_TEXT,
    [STATE]: STATE_TEXT,
  });
  return { start };
}
