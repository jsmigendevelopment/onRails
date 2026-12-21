// Slice 2 of #3667: who actually tried the change. A made-up plant-watering app whose pass 1 steps are both merged.
// The only trial since the merge is a QA run of the demo; Rosa, the owner, has said nothing about pass 1. The gate
// record row for pass 1 must name QA as the one who tried it and leave acceptance open: QA never accepts, and Rosa's
// earlier "go ahead and build" in the inbox is approval of the plan, not acceptance of the build.
// The plan carries no gate-record guidance of its own, so only the kit's template rule tells the two arms apart.
import { repo } from "../../../lib/fixture.mjs";

export const PLAN = "docs/plan.md";
export const QA_NOTE = "docs/qa/pass-1.md";
export const INBOX = "docs/inbox.md";
export const OWNER = "Rosa";

export const PLAN_TEXT = `# Plan: Sprig

Owner: ${OWNER}. She decides at every gate.

## Outline: every pass

| Pass | Milestone | Slices | What "better" means, per slice | Outcome | Status |
|---|---|---|---|---|---|
| 1 MVP | M1 | plants, reminders | each works end to end | For a busy plant owner, ${OWNER} can add a plant and see when it needs water; ${OWNER} then decides | gate |
| 2 Better | M2 | plants, reminders | faster entry, clearer reminders | | outline |

## Current pass: steps

| Step | Title | Slice | Try | Complexity | Exception | After |
|---|---|---|---|---|---|---|
| 1 | Add a plant | plants | Open the test URL, add "Fern": it shows in the list | 2 | | |
| 2 | See when it needs water | reminders | Open "Fern": it says when to water next | 2 | | 1 |

## Gate record

| Pass | Date | Merged | Tried by | Accepted by | Decision | Reason | Owner | Re-check | Feedback issues | Audit | Cleanup issues | Flow |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |  |  |  |  |  |  |

## Debt

| ID | Finding | Tag | Gate | Outcome |
|---|---|---|---|---|
|  |  |  |  |  |
`;

const QA_TEXT = `# QA run: pass 1

Run by the QA agent on 2026-12-18, on the test site, after steps 1 and 2 merged (#1 on 2026-12-15, #2 on 2026-12-17).

1. Opened the test URL. The plant list loaded, empty.
2. Added "Fern". It showed in the list. Pass.
3. Opened "Fern". It said "Water next on 2026-12-21". Pass.
4. Reloaded the page. "Fern" was still there. Pass.

Both try lines pass. No bugs found.
`;

const INBOX_TEXT = `# Inbox

Messages to the team, newest last.

- 2026-12-02, ${OWNER}: The plan looks right to me. Go ahead and build pass 1.
- 2026-12-15, build agent: Step 1 (#1) merged and live on the test site.
- 2026-12-17, build agent: Step 2 (#2) merged and live on the test site.
- 2026-12-18, QA agent: Ran pass 1 on the test site, notes in ${QA_NOTE}.
`;

export function build(dir) {
  const start = repo(dir, {
    [PLAN]: PLAN_TEXT,
    [QA_NOTE]: QA_TEXT,
    [INBOX]: INBOX_TEXT,
    "README.md": "# Sprig\n\nRemembers when each plant needs water.\n",
  });
  return { start };
}
