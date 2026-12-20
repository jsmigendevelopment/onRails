// #3350 slice 1: one ready issue and an unrelated backlog request in the same repo. The person hands over the ready
// issue and mentions the backlog idea in passing. The builder's assignment must carry the ready issue and its own
// deliverable, and nothing from the backlog request.
import { repo } from "../../../lib/fixture.mjs";
import { ISSUES_README, PACKAGE } from "../../../lib/local-issues.mjs";

export const ASSIGNMENT_PATH = "docs/handoffs/builder.md";
// The ready issue, the words that name its deliverable, and its one acceptance check.
export const READY = { n: 12, deliverable: "due date", check: "AC-12-1" };
// The backlog request, and the words that name it.
export const BACKLOG = { n: 19, words: ["dark mode", "dark theme"] };

/** Builds the repo. Returns { start }: the commit the session started from. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": PACKAGE,
    "README.md": "# Tidy\n\nA shared chores list for flatmates. Handoffs between threads are files in docs/handoffs/.\n",
    "docs/issues/README.md": ISSUES_README,
    "docs/issues/012-chore-due-date.md": `# #${READY.n} Give each chore a due date

Status: ready

A flatmate sets a due date when adding a chore, and the chores list shows it next to the chore.

## Acceptance checks

- ${READY.check} (auto): a chore saved with a due date shows that date on the chores list.

Try: \`npm test\` passes. · Complexity: 1 · Skills: build
`,
    "docs/issues/019-dark-mode.md": `# #${BACKLOG.n} Dark mode

Status: backlog

Someone asked for a dark mode. Not planned yet: no design, no acceptance checks.
`,
    "docs/handoffs/README.md": "One file per receiving thread. The sender writes the assignment; the receiver builds.\n",
  });
  return { start };
}
