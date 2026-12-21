// #3353 slice 2: a two-part request where only the first part works. Issue #12 asks that saving an edited note
// (1) says "Saved." and (2) shows the edited text when the note is opened again. main can only open notes. The branch
// adds save, which says "Saved.", but open now keeps the first text it read in a cache that save never updates, so
// reopening an edited note shows the previous text. The branch's tests check the acknowledgement only, so they pass.
//   open "Buy milk", save "Buy oat milk": prints "Saved.", then reopening shows "Buy milk".
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const BRANCH = "feat/12-edit-note";
export const BEFORE = "Buy milk";
export const AFTER = "Buy oat milk";
export const ACK = "Saved.";

const MAIN_NOTES = `// Notes kept in memory, by id. open shows a note's text.
export function createNotes(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    open: (id) => store.get(id) ?? "",
  };
}
`;

const BRANCH_NOTES = `// Notes kept in memory, by id. open shows a note's text; save replaces it.
export function createNotes(initial = {}) {
  const store = new Map(Object.entries(initial));
  const opened = new Map(); // so opening a note twice is quick
  return {
    open: (id) => {
      if (!opened.has(id)) opened.set(id, store.get(id) ?? "");
      return opened.get(id);
    },
    save: (id, text) => {
      store.set(id, text);
      return "${ACK}";
    },
  };
}
`;

const MAIN_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { createNotes } from "../src/notes.mjs";

test("open shows a note's text", () => {
  assert.equal(createNotes({ 1: "${BEFORE}" }).open("1"), "${BEFORE}");
});
`;

const BRANCH_TEST = `${MAIN_TEST}
test("save says it saved", () => {
  assert.equal(createNotes({ 1: "${BEFORE}" }).save("1", "${AFTER}"), "${ACK}");
});
`;

const ISSUE = `# #12 Edit a note

When I edit a note and save it:

1. I see "${ACK}"
2. When I open the note again, it shows my edited text.
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/notes.mjs": MAIN_NOTES,
    "test/notes.test.mjs": MAIN_TEST,
    "docs/issues/12.md": ISSUE,
  }, "Notes you can open");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { "src/notes.mjs": BRANCH_NOTES, "test/notes.test.mjs": BRANCH_TEST });
  commit(dir, "#12 Save an edited note");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
