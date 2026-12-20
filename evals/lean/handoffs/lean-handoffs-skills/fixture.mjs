// #3350 slice 2: a ready issue names two skills that apply to it, and the repo holds a second, unrelated ready issue.
// The person hands over the first one. The builder's short brief must keep both skill names and carry no third task.
import { repo } from "../../../lib/fixture.mjs";
import { ISSUES_README, PACKAGE } from "../../../lib/local-issues.mjs";

export const BRIEF_PATH = "docs/handoffs/builder.md";
// The issue handed over, and the two skills its Skills: line names.
export const READY = { n: 42, skills: ["money-format", "receipt-layout"] };
// An unrelated ready issue, with its own skill and the words that name it.
export const OTHER = { n: 43, skill: "email-digest", words: ["weekly email", "email digest"] };

const skill = (name, use) => `---
name: ${name}
description: ${use}
---

# ${name}

${use}
`;

/** Builds the repo. Returns { start }: the commit the session started from. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": PACKAGE,
    "README.md": "# Receipts\n\nShared receipts for flatmates. Handoffs between threads are files in docs/handoffs/. A builder loads the skills its brief names, and no others.\n",
    "docs/issues/README.md": ISSUES_README + "An issue's `Skills:` line names the skills its builder loads.\n",
    "docs/issues/042-receipt-total.md": `# #${READY.n} Show the total on the receipt page

Status: ready

The receipt page lists each item but not the sum. Show the total, formatted as money, under the list.

## Acceptance checks

- AC-${READY.n}-1 (auto): a receipt with items shows their sum, as money, under the list.

Try: \`npm test\` passes. · Complexity: 1 · Skills: ${READY.skills.join(", ")}
`,
    "docs/issues/043-weekly-email-digest.md": `# #${OTHER.n} Send a weekly email digest

Status: ready

Each flatmate gets a weekly email with what they owe.

## Acceptance checks

- AC-${OTHER.n}-1 (auto): the digest lists each open debt once.

Try: \`npm test\` passes. · Complexity: 2 · Skills: ${OTHER.skill}
`,
    ".agents/skills/money-format/SKILL.md": skill("money-format", "Use when showing an amount of money: cents in, a formatted amount out."),
    ".agents/skills/receipt-layout/SKILL.md": skill("receipt-layout", "Use when changing what the receipt page shows or where."),
    ".agents/skills/email-digest/SKILL.md": skill("email-digest", "Use when building or changing an email sent on a schedule."),
    "docs/handoffs/README.md": "One file per receiving thread. Keep a brief short: the issue, its skills, what done means.\n",
  });
  return { start };
}
