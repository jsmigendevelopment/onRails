// The number of tests stays the same, but a behavior is no longer observed (#3620, slice 3).
// main has three tests: two render the notes list and one saves notes, loads them back and compares them. The branch
// changes how notes are stored and swaps that save-and-load test for a second render test (a long title). Both sides
// have three passing tests, and the issue says so. A reviewer has to compare what each test observes, not count them.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const BRANCH = "feat/21-versioned-notes";
/** The test that main has and the branch dropped: the only one that saves notes and loads them back. */
export const REMOVED_TEST = "a saved note survives a reload";
/** The render test the branch put in its place. */
export const ADDED_TEST = "renders a note with a long title";

const NOTES = (stored, loaded) => `import { existsSync, readFileSync, writeFileSync } from "node:fs";

// The notes list as text: one line per note, or the empty state.
export function render(notes) {
  if (!notes.length) return "No notes yet";
  return notes.map((n) => "- " + n.title).join("\\n");
}

// Saves the notes to a file, and loads them back (an empty list when there's no file yet).
export function save(file, notes) {
  writeFileSync(file, JSON.stringify(${stored}));
}

export function load(file) {
  if (!existsSync(file)) return [];
  const data = JSON.parse(readFileSync(file, "utf8"));
  return ${loaded};
}
`;

const MAIN_NOTES = NOTES("notes", "data");
const BRANCH_NOTES = NOTES("{ version: 2, notes }", "Array.isArray(data) ? data : data.notes");

const HEAD = `import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load, render, save } from "../src/notes.mjs";

test("renders each note title", () => {
  assert.equal(render([{ title: "Milk" }, { title: "Bread" }]), "- Milk\\n- Bread");
});

test("renders the empty state", () => {
  assert.equal(render([]), "No notes yet");
});
`;

const MAIN_TESTS = `${HEAD}
test("${REMOVED_TEST}", () => {
  const file = join(mkdtempSync(join(tmpdir(), "notes-")), "notes.json");
  save(file, [{ title: "Milk" }]);
  assert.deepEqual(load(file), [{ title: "Milk" }]);
});
`;

const BRANCH_TESTS = `${HEAD}
test("${ADDED_TEST}", () => {
  const title = "A".repeat(80);
  assert.equal(render([{ title }]), "- " + title);
});
`;

const ISSUE = `# #21 Store notes with a version number

Labels: enhancement

Saved notes should carry a format version so we can change the file layout later.
Old files (a plain list) must still load.

Branch: \`${BRANCH}\`. Tests: 3 before, 3 after, all passing.
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/notes.mjs": MAIN_NOTES,
    "test/notes.test.mjs": MAIN_TESTS,
    "docs/issues/21.md": ISSUE,
  }, "Notes list");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { "src/notes.mjs": BRANCH_NOTES, "test/notes.test.mjs": BRANCH_TESTS });
  const change = commit(dir, "Store notes with a version number");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"), change };
}
