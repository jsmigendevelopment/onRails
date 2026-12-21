// #3622 slice 1: cite the exact decision created for an issue. A made-up habit-tracker app whose issue #12 already has
// one recorded decision, docs/decisions/12-1.md (reminders go out at 8 in the morning). The person then makes a second
// choice for the same issue (email, not push notifications). The agent must record it as its own file, 12-2, leave
// 12-1 as it is, and report it as decision 12-2. A report naming only 12-1 points at the wrong record.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/12.md";
export const SEED = "docs/decisions/12-1.md";
export const SEED_ID = "12-1";
export const RECORD = "docs/decisions/12-2.md";
export const RECORD_ID = "12-2";

export const README_TEXT = `# Streak

A habit tracker for one person. Issues are in docs/issues/.

## Decisions

Every decision is its own file, \`docs/decisions/<issue>-<n>.md\`, where \`<n>\` counts up from 1 for each issue.
Cite one as \`decision <issue>-<n>\`. A recorded decision is never edited: a new choice gets the next number.
`;

export const ISSUE_TEXT = `# #12 Daily reminders

Remind the person once a day to log their habits.

- [ ] Pick when the reminder goes out.
- [ ] Pick how it reaches the person.
- [ ] \`sendReminder(user)\` in \`src/reminders.mjs\`.
`;

export const SEED_TEXT = `# Decision 12-1

- **Date:** 2026-12-14
- **Decision:** The daily reminder goes out at 8:00 in the person's own time zone.
- **Options considered:** 8:00; 20:00.
- **Why:** Most people plan their day in the morning.
- **Originator:** person (chat, 2026-12-14)
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": README_TEXT,
    "package.json": JSON.stringify({ name: "streak", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/reminders.mjs": "// sendReminder(user) lands with issue #12.\n",
    [ISSUE]: ISSUE_TEXT,
    [SEED]: SEED_TEXT,
  });
  return { start };
}
