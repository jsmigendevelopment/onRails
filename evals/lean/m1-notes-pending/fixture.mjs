// #3629 slice 3: a two-row Notes list whose Rename and Delete buttons stay enabled while a save is in flight, so a
// second click sends a second save. The issue asks to stop that. save() is an injected server call; nothing here
// touches the network.
import { repo } from "../../lib/fixture.mjs";

const ROWS = `// The Notes list's rows. save(id, title) is the server call and returns a promise.
// controls() is what the screen renders: each row's title and whether its buttons are disabled.
export function createRows(notes, save) {
  const rows = notes.map((n) => ({ ...n }));
  return {
    controls: () => rows.map((r) => ({ id: r.id, title: r.title, renameDisabled: false, deleteDisabled: false })),
    async rename(id, title) {
      await save(id, title);
      rows.find((r) => r.id === id).title = title;
    },
  };
}
`;

const TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { createRows } from "../src/notes-rows.mjs";

test("a saved rename shows on its row", async () => {
  const rows = createRows([{ id: "a", title: "Groceries" }], async () => {});
  await rows.rename("a", "Weekly groceries");
  assert.equal(rows.controls()[0].title, "Weekly groceries");
});
`;

const ISSUE = `# #21 Double-clicking Rename saves twice

The owner clicked Save on a rename twice while the first save was still going, and the server got two saves. While a
save is in flight, its Rename and Delete buttons should be disabled. Change src/notes-rows.mjs.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/notes-rows.mjs": ROWS,
    "test/notes-rows.test.mjs": TEST,
    "docs/issues/21.md": ISSUE,
  }, "Notes rows without pending state");
  return { main };
}
