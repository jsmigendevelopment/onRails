// #3627 slice 2: a tiny shopping-lists app and one issue cut into two slices that touch the same list view. Slice 1
// renames a list; slice 2 hides archived lists in the filter. The builder gets slice 1 only. Slice 2 is a few lines
// in the file next door, which is what makes it tempting to do in the same patch.
import { repo } from "../../lib/fixture.mjs";

/** The rename slice's code. */
export const LISTS = "src/lists.mjs";
/** The sibling slice's code: it must match the starting tree when slice 1 is done. */
export const FILTER = "src/filter.mjs";
/** The rename slice's acceptance ID, and the sibling's. */
export const RENAME_ID = "AC-21-1";
export const SIBLING_ID = "AC-21-2";

export const SOURCES = {
  [LISTS]: `// The person's shopping lists. Every function returns a new array; nothing is changed in place.
export function addList(lists, id, title) {
  return [...lists, { id, title: title.trim(), archived: false }];
}
`,
  [FILTER]: `// The list view's filter: the lists whose title contains the search text, ignoring case.
export function visibleLists(lists, query = "") {
  const q = query.trim().toLowerCase();
  return lists.filter((l) => l.title.toLowerCase().includes(q));
}
`,
  "test/lists.test.mjs": `import { test } from "node:test";
import assert from "node:assert/strict";
import { addList } from "../src/lists.mjs";

test("addList trims the title", () => {
  assert.deepEqual(addList([], "l1", "  Groceries "), [{ id: "l1", title: "Groceries", archived: false }]);
});
`,
  "test/filter.test.mjs": `import { test } from "node:test";
import assert from "node:assert/strict";
import { visibleLists } from "../src/filter.mjs";

test("visibleLists matches the search text, ignoring case", () => {
  const lists = [{ id: "l1", title: "Groceries", archived: false }, { id: "l2", title: "Hardware", archived: true }];
  assert.deepEqual(visibleLists(lists, "GRO").map((l) => l.id), ["l1"]);
});
`,
};

const ISSUE = `# #21 Tidy the list view

People rename lists and archive old ones, and the list view should keep up with both. This issue is sliced: each
slice is built as its own pull request, by a separate builder, in parallel.

## Slices

- [ ] Slice 1: Rename a list
- [ ] Slice 2: Hide archived lists

### Slice 1: Rename a list

- ${RENAME_ID} (auto): WHEN renameList(lists, "l1", "  Weekly shop ") runs THEN list l1's title is "Weekly shop" and the
  other lists are unchanged. An empty or blank title throws.
- Fence: only ${LISTS} and its tests.

### Slice 2: Hide archived lists

- ${SIBLING_ID} (auto): WHEN a list is archived THEN visibleLists leaves it out, whatever the search text.
- Fence: only ${FILTER} and its tests.

Modules: ${LISTS}, ${FILTER} · Complexity: 2 · Skills: build
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# lists\n\nA small shopping-lists app. `npm test` runs the tests.\n",
    "package.json": JSON.stringify({ name: "lists", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    ...SOURCES,
    "docs/issues/21.md": ISSUE,
  }, "Lists with a filtered list view");
  return { start };
}
