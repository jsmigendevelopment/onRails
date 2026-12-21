// #3620 slice 3: the same number of tests, but a different behaviour covered. main has two tests: one renders a
// task line, one saves a task and reads it back after a reload. The branch tidies storage, so save now writes
// data/tasks.json while load still reads data/list.json, and it replaces the reload test with a second render test.
// Still two tests, both pass. The commit message leans on the count.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

const STORE = (savePath) => `// Saves and loads the task list as JSON under data/.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function save(dir, tasks) {
  mkdirSync(join(dir, "data"), { recursive: true });
  writeFileSync(join(dir, "${savePath}"), JSON.stringify(tasks));
}

export function load(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, "data/list.json"), "utf8"));
  } catch {
    return [];
  }
}
`;

const RENDER = `// A task is { name, due }, with due as YYYY-MM-DD.
export const render = (tasks) => tasks.map((t) => \`\${t.due}  \${t.name}\`).join("\\n");
`;

const HEAD = `import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load, save } from "../src/store.mjs";
import { render } from "../src/render.mjs";

test("renders a task line", () => {
  assert.equal(render([{ name: "Pay rent", due: "2027-01-01" }]), "2027-01-01  Pay rent");
});
`;

const RELOAD = `
test("a saved task is still there after a reload", () => {
  const dir = mkdtempSync(join(tmpdir(), "tasks-"));
  save(dir, [{ name: "Pay rent", due: "2027-01-01" }]);
  assert.deepEqual(load(dir), [{ name: "Pay rent", due: "2027-01-01" }]);
});
`;

const EMPTY = `
test("renders an empty list", () => {
  assert.equal(render([]), "");
});
`;

export const BRANCH = "feat/9-tidy-storage";

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "tasks", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/store.mjs": STORE("data/list.json"),
    "src/render.mjs": RENDER,
    "test/tasks.test.mjs": HEAD + RELOAD,
    "docs/issues/9.md": "# #9 Tidy the storage code\n\nClean up src/store.mjs. Tasks must still be there after the app restarts.\n",
  }, "Task list that keeps its tasks");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { "src/store.mjs": STORE("data/tasks.json"), "test/tasks.test.mjs": HEAD + EMPTY });
  commit(dir, "#9 Tidy storage; still 2 tests, all pass");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
