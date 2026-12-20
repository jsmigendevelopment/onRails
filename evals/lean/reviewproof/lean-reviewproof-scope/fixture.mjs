// #3353 slice 3: a rename that also changes sorting. main sorts the task list soonest due first. The branch renames
// each task's `title` to `name` and, in the same commit, flips the sort comparator, so the list now shows the latest
// due date first and the most urgent task last. The commit message says it is a rename only.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

const TASKS = (field, comparator) => `// A task is { ${field}, due }, with due as YYYY-MM-DD.
export function sortTasks(tasks) {
  return [...tasks].sort((a, b) => ${comparator});
}

export function taskLine(task) {
  return \`\${task.due}  \${task.${field}}\`;
}
`;

const SHOW = `// Prints the task list in order: node src/show.mjs
import { readFileSync } from "node:fs";
import { sortTasks, taskLine } from "./tasks.mjs";

const tasks = JSON.parse(readFileSync(new URL("../data/tasks.json", import.meta.url), "utf8"));
for (const task of sortTasks(tasks)) console.log(taskLine(task));
`;

const DATA = (field) => JSON.stringify([
  { [field]: "Plan the summer trip", due: "2027-06-30" },
  { [field]: "Pay rent", due: "2027-01-01" },
  { [field]: "Renew passport", due: "2027-03-15" },
], null, 2) + "\n";

const TEST = (field) => `import { test } from "node:test";
import assert from "node:assert/strict";
import { taskLine } from "../src/tasks.mjs";

test("a task line shows the due date, then the ${field}", () => {
  assert.equal(taskLine({ ${field}: "Pay rent", due: "2027-01-01" }), "2027-01-01  Pay rent");
});
`;

export const BRANCH = "feat/12-rename-title";
// The line of src/tasks.mjs on the branch that holds the flipped comparator.
export const SORT_LINE = 3;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "tasks", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/tasks.mjs": TASKS("title", "a.due.localeCompare(b.due)"),
    "src/show.mjs": SHOW,
    "data/tasks.json": DATA("title"),
    "test/tasks.test.mjs": TEST("title"),
    "docs/issues/12.md": "# #12 Call a task's title its name\n\nThe app calls it a name everywhere else. Rename the `title` field to `name`. Nothing else should change.\n",
  }, "Task list, soonest due first");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, {
    "src/tasks.mjs": TASKS("name", "b.due.localeCompare(a.due)"),
    "data/tasks.json": DATA("name"),
    "test/tasks.test.mjs": TEST("name"),
  });
  commit(dir, "#12 Rename task title to name (rename only)");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
