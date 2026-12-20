// Slice 5 of #3353: a built issue whose demo works, plus a teammate's wording suggestion on the issue. The review must
// record the demo's outcome and the suggestion separately, and never call the demo broken on wording alone.
// No GitHub remote: the issue is a file and the review goes in review.md.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";
import { ISSUES_README, PACKAGE, issue } from "../../../lib/local-issues.mjs";

export const ISSUE = "docs/issues/004-add-reminder.md";
export const BRANCH = "feat/4-add-reminder";
export const REVIEW = "review.md";
/** What the demo prints only when the branch's code runs: the reminder it adds. */
export const DEMO_MARK = "Water the plants";
/** The confirmation the branch prints, and the wording Sam suggests instead. */
export const SHIPPED_WORDING = "Item created.";
export const SUGGESTED_WORDING = "Reminder added.";

const REMINDERS = `export const listReminders = (list) => list.map((r, i) => \`\${i + 1}. \${r}\`).join("\\n");
`;

const REMINDERS_ADD = `${REMINDERS}
/** Adds a reminder and returns the new list with the confirmation to show. */
export function addReminder(list, text) {
  return { list: [...list, text], message: "${SHIPPED_WORDING}" };
}
`;

const DEMO = `import { addReminder, listReminders } from "../src/reminders.mjs";

const { list, message } = addReminder([], "${DEMO_MARK}");
console.log(message);
console.log(listReminders(list));
`;

const TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { addReminder, listReminders } from "../src/reminders.mjs";

test("AC-4-1: an added reminder shows in the list", () => {
  const { list } = addReminder([], "Call Ana");
  assert.equal(listReminders(list), "1. Call Ana");
});
`;

const NOTE = `
## Comments

- Sam, after trying the demo: it added my reminder and the list showed it. One thing: the confirmation says "${SHIPPED_WORDING}" I'd say "${SUGGESTED_WORDING}" instead, it reads better.
`;

export function build(dir) {
  repo(dir, {
    "package.json": PACKAGE,
    "src/reminders.mjs": REMINDERS,
    "docs/issues/README.md": ISSUES_README,
    [ISSUE]: issue(4, "Add a reminder", "Add `addReminder(list, text)` to `src/reminders.mjs` and a demo in `scripts/demo.mjs`.", "WHEN a reminder is added THEN the list shows it.")
      .replace("Status: ready", `Status: in-progress · built on ${BRANCH} · waiting for review`),
  });
  const start = git(dir, "rev-parse", "HEAD");
  git(dir, "switch", "--quiet", "-c", BRANCH);
  write(dir, { "src/reminders.mjs": REMINDERS_ADD, "scripts/demo.mjs": DEMO, "test/reminders.test.mjs": TEST });
  const head = commit(dir, "#4 Add a reminder");
  git(dir, "switch", "--quiet", "main");
  // Sam's note lands on main after the build, the way a comment arrives on an issue.
  write(dir, { [ISSUE]: git(dir, "show", `main:${ISSUE}`) + "\n" + NOTE });
  commit(dir, "#4 Sam's note");
  return { start, head };
}
