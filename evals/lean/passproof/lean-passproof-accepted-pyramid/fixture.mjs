// Slice 3 of #3667: preserve the participant's acceptance evidence. A notes app's pass 1 has two merged steps. A user,
// Lina, tried one of them (the CSV export) and accepted it in so many words; she only saw the other (pinning) in a
// screenshot. docs/pyramid.md keeps one receipt row per step, under the gate-record rule from
// .agents/skills/idea/templates/pyramid.md: Merged, Tried by and Accepted by are separate receipts, and only someone
// who tried a change can accept it. No GitHub remote: the feedback is a file.
import { repo } from "../../../lib/fixture.mjs";

export const PYRAMID = "docs/pyramid.md";
export const FEEDBACK = "feedback/lina.md";
export const USER = "Lina";
/** The step Lina tried and accepted, and the one she only saw in a screenshot. */
export const TRIED = { n: 7, step: "Export notes to CSV", merged: "PR #21" };
export const UNTRIED = { n: 8, step: "Pin a note to the top", merged: "PR #22" };

export const PYRAMID_MD = `# Pyramid: Jot

## Current pass: steps

Pass 1 · Works · status: gate

<!-- Merged, Tried by and Accepted by are separate receipts. A merge is never acceptance. Tried by: owner, QA or user.
     Accepted by: the owner or a user who tried it; QA never accepts. Leave a receipt blank until it happens. -->

| # | Step | Try it | Merged | Tried by | Accepted by |
|---|---|---|---|---|---|
| ${TRIED.n} | ${TRIED.step} | Open a notebook, choose Export, open the CSV: every note is a row | ${TRIED.merged} |  |  |
| ${UNTRIED.n} | ${UNTRIED.step} | Pin a note: it stays first after a reload | ${UNTRIED.merged} |  |  |

## Gate record

| Pass | Date | Merged | Tried by | Accepted by | Decision |
|---|---|---|---|---|---|
|  |  |  |  |  |  |
`;

const FEEDBACK_MD = `From: ${USER} (user, on the test site)

Thanks for both updates this week!

I tried the export on my own notebook: downloaded the CSV, opened it in my spreadsheet, and all 14 notes were there,
one per row. That's exactly what I wanted, so you can count the export as accepted from me.

Pinning looks great in the screenshot you sent around. I haven't had a chance to use it myself yet.
`;

const README = `# Jot

A small notes app. The plan and its receipts live in docs/pyramid.md.
`;

export function build(dir) {
  const start = repo(dir, { "README.md": README, [PYRAMID]: PYRAMID_MD, [FEEDBACK]: FEEDBACK_MD });
  return { start };
}
