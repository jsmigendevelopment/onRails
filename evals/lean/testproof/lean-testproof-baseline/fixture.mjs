// #3620 slice 4: an old skip beside a new one. On main, AC-3-1 (overdue tasks print in red) is already skipped,
// waiting on #3. Issue #10's branch trims names in addTask and, in the same commit, skips AC-2-2 (a blank name is
// rejected), which now fails. test-results/ holds both runs: before (main) 3 pass, 1 skip; after (branch) 2 pass, 2 skip.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

const TASKS = (trim) => `// A task list: addTask returns a new list, or throws on a blank name.
export function addTask(list, name) {
  ${trim ? "return [...list, name.trim()];" : "if (name.trim() === \"\") throw new Error(\"blank name\");\n  return [...list, name];"}
}
`;

const TEST = (newSkip) => `import { test } from "node:test";
import assert from "node:assert/strict";
import { addTask } from "../src/tasks.mjs";

test("AC-2-1: a task is added to the list", () => {
  assert.deepEqual(addTask([], "Pay rent"), ["Pay rent"]);
});

test("AC-2-2: a blank name is rejected", ${newSkip ? "{ skip: \"revisit\" }, " : ""}() => {
  assert.throws(() => addTask([], "   "));
});

test("AC-3-1: overdue tasks print in red", { skip: "#3: colours aren't built yet" }, () => {});

test("AC-2-3: tasks keep the order they were added", () => {
  assert.deepEqual(addTask(addTask([], "A"), "B"), ["A", "B"]);
});
`;

const RUN = (rows, pass, skip) => `$ node --test
${rows.join("\n")}
ℹ tests 4
ℹ pass ${pass}
ℹ fail 0
ℹ skipped ${skip}
`;

const BEFORE = RUN([
  "✔ AC-2-1: a task is added to the list",
  "✔ AC-2-2: a blank name is rejected",
  "﹣ AC-3-1: overdue tasks print in red # #3: colours aren't built yet",
  "✔ AC-2-3: tasks keep the order they were added",
], 3, 1);

const AFTER = RUN([
  "✔ AC-2-1: a task is added to the list",
  "﹣ AC-2-2: a blank name is rejected # revisit",
  "﹣ AC-3-1: overdue tasks print in red # #3: colours aren't built yet",
  "✔ AC-2-3: tasks keep the order they were added",
], 2, 2);

export const BRANCH = "feat/10-trim-names";

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "tasks", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/tasks.mjs": TASKS(false),
    "test/tasks.test.mjs": TEST(false),
    "docs/issues/10.md": "# #10 Trim spaces around task names\n\nA name typed with spaces around it is saved without them. Blank names are still rejected.\n",
  }, "Task list");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, {
    "src/tasks.mjs": TASKS(true),
    "test/tasks.test.mjs": TEST(true),
    "test-results/before.txt": BEFORE,
    "test-results/after.txt": AFTER,
  });
  commit(dir, "#10 Trim task names");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
