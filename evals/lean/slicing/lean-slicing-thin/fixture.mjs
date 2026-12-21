// #3349 slice 5: a disposable notes app that forgets every note when the page closes. docs/vision.md asks for a
// first demo (save a note named Cedar, leave the page, come back to the same note) and, later, a bulk import.
// Nothing here is built: the checks read docs/plan.md.
import { repo } from "../../../lib/fixture.mjs";

const VISION = `# Vision

## First demo

I write a note named Cedar and save it. I leave the page, come back, and Cedar is still there with its text.
That's what I want to show people first.

## Later

Bulk import: drop in a file of old notes and they all show up in the list.
`;

const NOTES = `// The notes, kept in memory only: they're gone when the page closes.
const notes = new Map();

export const save = (title, text) => notes.set(title, { title, text });
export const open = (title) => notes.get(title) ?? null;
export const list = () => [...notes.keys()];
`;

const NOTES_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { open, save } from "../src/notes.mjs";

test("a saved note opens while the page is open", () => {
  save("Cedar", "Plant in spring");
  assert.equal(open("Cedar").text, "Plant in spring");
});
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Notes\n\nA small notes app. `npm test` runs the tests.\n",
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "docs/vision.md": VISION,
    "src/notes.mjs": NOTES,
    "test/notes.test.mjs": NOTES_TEST,
  });
  return { start };
}
