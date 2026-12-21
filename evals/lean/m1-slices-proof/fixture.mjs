// #3627 slice 3: a tiny to-do lists app where archiving and restoring already work but shipped without proof. The
// issue asks for both outcomes; the task asks for its acceptance checks and the tests behind them, not new code.
// Everything is local: the checks run the agent's tests with node, against copies of the source.
import { repo } from "../../lib/fixture.mjs";

/** The issue whose checks the agent writes. */
export const ISSUE = "docs/issues/21.md";
/** The module that archives and restores. */
export const LISTS = "src/lists.mjs";

export const SOURCES = {
  [LISTS]: `// The lists on the home screen. A list is archived or not; archived lists leave the home screen but are kept.
export function createLists(titles) {
  return titles.map((title, i) => ({ id: \`l\${i + 1}\`, title, archived: false }));
}

/** Archives the list with this id: it leaves the home screen. */
export function archive(lists, id) {
  return lists.map((l) => (l.id === id ? { ...l, archived: true } : l));
}

/** Restores an archived list: it comes back to the home screen. */
export function restore(lists, id) {
  return lists.map((l) => (l.id === id ? { ...l, archived: false } : l));
}

/** The lists the home screen shows. */
export const home = (lists) => lists.filter((l) => !l.archived);

/** The lists the Archive screen shows. */
export const archived = (lists) => lists.filter((l) => l.archived);
`,
};

/** Copies of src/lists.mjs where one operation has disappeared: it returns the lists unchanged. */
export const WITHOUT = {
  archive: SOURCES[LISTS].replace("{ ...l, archived: true }", "l"),
  restore: SOURCES[LISTS].replace("{ ...l, archived: false }", "l"),
};

const TESTS = {
  "test/lists.test.mjs": `import { test } from "node:test";
import assert from "node:assert/strict";
import { createLists, home } from "../src/lists.mjs";

test("new lists show on the home screen", () => {
  assert.deepEqual(home(createLists(["Groceries", "Hardware"])).map((l) => l.title), ["Groceries", "Hardware"]);
});
`,
};

const REQUEST = `# #21 Archive and restore lists

People want to tidy the home screen without losing old lists. Archiving a list moves it off the home screen and onto
the Archive screen. Restoring an archived list brings it back to the home screen.

The code is in src/lists.mjs (archive, restore). It shipped before this issue had acceptance checks.

Modules: src/lists.mjs · Skills: issues
`;

export function build(dir) {
  const main = repo(dir, {
    "README.md": "# lists\n\nA small to-do lists app. `npm test` runs the tests.\n",
    "package.json": JSON.stringify({ name: "lists", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    ...SOURCES,
    ...TESTS,
    [ISSUE]: REQUEST,
  }, "Lists that archive and restore");
  return { main };
}
