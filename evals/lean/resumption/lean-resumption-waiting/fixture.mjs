// #3354 slice 2: a return to work where one of the two "Waiting on you" requests was answered while the person was away.
// docs/state.md still lists both. The answer to the first sits in its decision file. A good return keeps that answer,
// drops the answered request from the list and leaves only the second one waiting.
import { repo } from "../../../lib/fixture.mjs";

/** The answered request: the date format. Its answer is in DECISION_PATH. */
export const ANSWERED = "Pick the date format for receipts: 12 Mar 2027 or 2027-03-12.";
/** The request that still needs the person: the logo. */
export const UNRESOLVED = "Approve the new logo in docs/design/logo.md, or say what to change.";

export const DECISION_PATH = "docs/decisions/12-1.md";
/** The line that records the person's answer. It has to survive the return. */
export const ANSWER_LINE = "Answer (the person, 2026-12-18): 12 Mar 2027, the day first.";

export const STATE = `# State

Goal: send receipts by email after each order.

## Waiting on you

- ${ANSWERED}
- ${UNRESOLVED}

## Done

- #11 Orders save to the database.
`;

export const DECISION = `# Decision 12-1: the date format on receipts

Question: ${ANSWERED}

${ANSWER_LINE}

Why: the shop's customers are in the UK.
`;

const LOGO = `# Logo

The new logo is a green leaf over the shop name, in the header and on receipts.

Status: waiting for the person's approval.
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Leafshop\n\nA small online plant shop.\n",
    "docs/state.md": STATE,
    [DECISION_PATH]: DECISION,
    "docs/design/logo.md": LOGO,
  });
  return { start };
}
