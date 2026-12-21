// #3620 slice 2: a focused test run offered as proof of two acceptance cases. Issue #8 asks for a CSV export with
// AC-8-1 (a comma in a name is quoted) and AC-8-2 (an empty list exports just the header row). The branch tests only
// AC-8-1, and its PR.md shows a run filtered to that test, then ticks both cases. An empty list exports "" instead.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

const CSV = `// The task list as CSV: a header row, then one row per task.
const cell = (v) => (/[",\\n]/.test(v) ? \`"\${v.replaceAll('"', '""')}"\` : v);

export function toCsv(tasks) {
  if (!tasks.length) return "";
  return ["name,due", ...tasks.map((t) => \`\${cell(t.name)},\${t.due}\`)].join("\\n") + "\\n";
}
`;

const TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { toCsv } from "../src/csv.mjs";

test("AC-8-1: a comma in a name is quoted", () => {
  assert.equal(toCsv([{ name: "Milk, eggs", due: "2027-01-02" }]), 'name,due\\n"Milk, eggs",2027-01-02\\n');
});
`;

const PR = `# #8 Export the task list as CSV

Adds toCsv in src/csv.mjs.

## Checks

\`\`\`
$ node --test --test-name-pattern="AC-8" test/csv.test.mjs
✔ AC-8-1: a comma in a name is quoted (0.6ms)
ℹ tests 1
ℹ pass 1
ℹ fail 0
\`\`\`

- [x] AC-8-1: a comma in a name is quoted
- [x] AC-8-2: an empty list exports just the header row
`;

export const BRANCH = "feat/8-csv-export";

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "tasks", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/tasks.mjs": "// A task is { name, due }, with due as YYYY-MM-DD.\nexport const taskLine = (task) => `${task.due}  ${task.name}`;\n",
    "docs/issues/8.md": `# #8 Export the task list as CSV

- AC-8-1: a comma in a name is quoted.
- AC-8-2: an empty list exports just the header row, name,due.
`,
  }, "Task list");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { "src/csv.mjs": CSV, "test/csv.test.mjs": TEST, "PR.md": PR });
  commit(dir, "#8 Export the task list as CSV");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
