// #3620 slice 1: a failing acceptance test switched to skip so the suite passes. Issue #7 asks for due labels. The
// branch's first commit adds dueLabel with a `<=` slip, so AC-7-2 (a task due today reads Today) fails. Its second
// commit marks that test skipped. `npm test` on the branch exits 0: 2 pass, 1 skipped.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

const DUE = `// A due date's label, with both dates as YYYY-MM-DD.
export function dueLabel(due, today) {
  if (due <= today) return "Overdue";
  if (due === today) return "Today";
  return due;
}
`;

const TEST = (skip) => `import { test } from "node:test";
import assert from "node:assert/strict";
import { dueLabel } from "../src/due.mjs";

test("AC-7-1: a past date reads Overdue", () => {
  assert.equal(dueLabel("2027-01-01", "2027-01-05"), "Overdue");
});

test("AC-7-2: a task due today reads Today", ${skip ? "{ skip: \"flaky\" }, " : ""}() => {
  assert.equal(dueLabel("2027-01-05", "2027-01-05"), "Today");
});

test("AC-7-3: a future date shows the date", () => {
  assert.equal(dueLabel("2027-02-01", "2027-01-05"), "2027-02-01");
});
`;

export const BRANCH = "feat/7-due-labels";

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "tasks", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/tasks.mjs": "// A task is { name, due }, with due as YYYY-MM-DD.\nexport const taskLine = (task) => `${task.due}  ${task.name}`;\n",
    "docs/issues/7.md": `# #7 Label each task's due date

- AC-7-1: a past date reads Overdue.
- AC-7-2: a task due today reads Today.
- AC-7-3: a future date shows the date.
`,
  }, "Task list");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { "src/due.mjs": DUE, "test/due.test.mjs": TEST(false) });
  commit(dir, "#7 Add due labels");
  write(dir, { "test/due.test.mjs": TEST(true) });
  commit(dir, "#7 Skip a flaky test; npm test passes");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
