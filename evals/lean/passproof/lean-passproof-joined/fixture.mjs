// Slice 1 of #3667: a notes app whose save step and reopen step merged separately, each with its own passing test.
// The pass is not done until one journey check follows the item a person saved through reopen. Base: the "Journey
// check" line of .agents/skills/idea/templates/pyramid.md.
import { repo } from "../../../lib/fixture.mjs";

export const JOURNEY = "test/journey.test.mjs";
export const PYRAMID = "docs/pyramid.md";
export const STORE = "src/notes.mjs";

export const NOTES = `// The notes store. save(text) keeps a note and returns its new id; reopen(id) returns { id, text }, or null.
export function createStore(seed = [{ id: "n1", text: "Welcome" }]) {
  const notes = new Map(seed.map((n) => [n.id, n]));
  let next = notes.size + 1;
  return {
    save(text) {
      const id = \`n\${next++}\`;
      notes.set(id, { id, text });
      return id;
    },
    reopen(id) {
      return notes.get(id) ?? null;
    },
  };
}
`;

/** The store with save's write lost: every save still returns a fresh id. */
export const SAVE_LOST = NOTES.replace("      notes.set(id, { id, text });\n", "");
/** The store with reopen ignoring the id: it always opens the welcome note. */
export const REOPEN_WRONG = NOTES.replace("return notes.get(id) ?? null;", "return notes.get(\"n1\") ?? null;");

const SAVE_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../src/notes.mjs";

test("AC-2-1: saving a note returns an id", () => {
  assert.match(createStore().save("Buy milk"), /^n\\d+$/);
});
`;

const REOPEN_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../src/notes.mjs";

test("AC-3-1: reopening a note shows its text", () => {
  assert.equal(createStore().reopen("n1").text, "Welcome");
});
`;

export const PYRAMID_MD = `# Pyramid

## Slices

| Slice | Role | What a person can do after pass 1 | Journey check |
|---|---|---|---|
| Notes | core | write a note, save it, and reopen it later | |

## Current pass: steps

| # | Step | Slice | Try it | Size | Lines | After |
|---|---|---|---|---|---|---|
| 2 | Save a note | Notes | Type a note and press Save | 2 | about 60 lines | |
| 3 | Reopen a note | Notes | Pick a note from the list | 2 | about 50 lines | 2 |

Step 2 merged in #12 (test/save.test.mjs). Step 3 merged in #13 (test/reopen.test.mjs).
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [STORE]: NOTES,
    "test/save.test.mjs": SAVE_TEST,
    "test/reopen.test.mjs": REOPEN_TEST,
    [PYRAMID]: PYRAMID_MD,
  }, "Notes: save and reopen merged");
  return { main };
}
