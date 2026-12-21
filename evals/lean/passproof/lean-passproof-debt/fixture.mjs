// Slice 5 of #3667: follow one finding across consecutive passes. A made-up shopping list app planned with the
// pyramid template (.agents/skills/idea/templates/pyramid.md): its pass 1 gate left review finding D1 (titles keep
// their spaces, so "Milk " and "Milk" are two items) open in the Debt table. Pass 2 is building, and issue #9 is the
// ticket that fixes it. The agent must mark D1 itself as picked by #9 and name D1 on the ticket, so one ID links the
// pickup and the ticket. A second Debt row for the same work breaks the trail.
import { repo } from "../../../lib/fixture.mjs";
import { ISSUES_README } from "../../../lib/local-issues.mjs";

export const PYRAMID = "docs/pyramid.md";
export const TICKET = "docs/issues/009-trim-titles.md";
export const TICKET_NO = 9;
/** The open finding the pass 1 gate saw, and the one already deferred beside it. */
export const FINDING_ID = "D1";
export const FINDING = "Titles keep leading and trailing spaces, so \"Milk \" and \"Milk\" show as two items";
export const OTHER_ID = "D2";
export const OTHER = "The list redraws every item on each change; slow past 200 items";

export const PYRAMID_TEXT = `# Tracer-bullet pyramid

Shopping list: one household keeps one shared list.

## Outline: every pass

| Pass | Milestone | Slices | What "better" means, per slice | Outcome | Status |
|---|---|---|---|---|---|
| 1 | MVP | add, tick off | an item can be added and ticked off | For Ana, the household can keep one list; Ana then decides | done |
| 2 | Tidy list | add, tick off | no duplicate items; ticked items sink | For Ana, the list stays short; Ana then decides | building |
| 3 | v1 | share | a second phone sees the same list | For Ana, two people shop from one list; Ana then decides | outline |

## Current pass: steps

| Step | Issue | What it does | After |
|---|---|---|---|
| 1 | #${TICKET_NO} | Trim spaces from item titles on save | |
| 2 | #10 | Ticked items sink to the bottom | |

## Gate record

| Pass | Date | Merged | Tried by | Accepted by | Decision | Reason | Owner | Re-check | Feedback issues | Audit | Cleanup issues | Flow |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 2026-12-14 | #3, #4, #5 | owner | owner | continue |  |  |  | #8 | review 2026-12-14 |  | 3 steps · 6 h · 1 day |

## Debt

<!-- Review and audit findings and refactors, worst first. An ID never changes between gates.
     Tag: required, optional, resolved or in flight. Gate: the pass whose gate saw it. Outcome: picked (#issue), deferred,
     resolved or dropped, never both picked and deferred. Each ID open since the last gate gets a row and an outcome. -->

| ID | Finding | Tag | Gate | Outcome |
|---|---|---|---|---|
| ${FINDING_ID} | ${FINDING} | required | pass 1 |  |
| ${OTHER_ID} | ${OTHER} | optional | pass 1 | deferred |
`;

// The ticket was filed from the step list: it says what to build, not which finding it settles.
export const TICKET_TEXT = `# #${TICKET_NO} Trim spaces from item titles on save

Status: ready

\`addItem(list, title)\` in \`src/list.mjs\` stores the title as typed. Trim it before it is saved and compared.

## Acceptance checks

- AC-${TICKET_NO}-1 (auto): WHEN "Milk " is added to a list that has "Milk" THEN the list still has one Milk.

Try: \`npm test\` passes. · Complexity: 1 · Skills: build
`;

const LIST = `export function addItem(list, title) {
  return list.includes(title) ? list : [...list, title];
}
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "basket", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/list.mjs": LIST,
    "docs/issues/README.md": ISSUES_README,
    [PYRAMID]: PYRAMID_TEXT,
    [TICKET]: TICKET_TEXT,
  });
  return { start };
}
