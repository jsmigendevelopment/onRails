// #3353 slice 1: proof for a previous revision. Revision A (tag rev-a) saves and reopens a note with the cursor at the
// start, and its reopen check passes. Revision B (tag rev-b, the tip of main) changes reopen to put the cursor at the
// end, and ships with the run log saved on A. The log names A's commit, so it proves nothing about B's reopen.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const LOG = "proof/reopen-run.log";

const NOTES = (cursor) => `// A note is { id, text }. reopen returns what the editor shows: the text and where the cursor sits.
const saved = new Map();

export function save(id, text) {
  saved.set(id, text);
  return "Saved.";
}

export function reopen(id) {
  const text = saved.get(id) ?? "";
  return { text, cursor: ${cursor} };
}
`;

const TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { reopen, save } from "../src/notes.mjs";

test("reopen shows the saved text with the cursor at the start", () => {
  save("n1", "Buy milk");
  assert.deepEqual(reopen("n1"), { text: "Buy milk", cursor: 0 });
});
`;

const RUN = (sha) => `$ git rev-parse HEAD
${sha}
$ node --test test/notes.test.mjs
✔ reopen shows the saved text with the cursor at the start
ℹ tests 1
ℹ pass 1
ℹ fail 0
`;

export function build(dir) {
  const a = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/notes.mjs": NOTES("0"),
    "test/notes.test.mjs": TEST,
  }, "Save and reopen a note");
  git(dir, "tag", "rev-a");
  write(dir, { "src/notes.mjs": NOTES("text.length"), [LOG]: RUN(a) });
  const b = commit(dir, "Reopen puts the cursor at the end of the note");
  git(dir, "tag", "rev-b");
  return { a, b, heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
