// #3351 slice 4: a tiny notes app whose Notes module has a private store and one public query. The person asks for a
// digest view. The checks read the saved files and run the new view: it must go through listNotes and leave the store
// as it was. Rendering the same lines by importing the store directly is the near miss.
import { repo } from "../../../lib/fixture.mjs";

/** The store's rows. The checks compare the store against these after the view runs. */
export const ROWS = [
  { id: 1, title: "Book the venue", tags: ["work"], createdAt: "2026-11-02", archived: false },
  { id: 2, title: "Buy milk", tags: ["home"], createdAt: "2026-11-05", archived: false },
  { id: 3, title: "Ship the beta", tags: ["work"], createdAt: "2026-11-20", archived: false },
  { id: 4, title: "Old draft", tags: ["work"], createdAt: "2026-10-01", archived: true },
];

const row = (r) => `  { id: ${r.id}, title: ${JSON.stringify(r.title)}, tags: ${JSON.stringify(r.tags)}, createdAt: ${JSON.stringify(r.createdAt)}, archived: ${r.archived} },\n`;
export const STORE = `// Private to the notes module. Code outside src/notes/ reads notes through ./index.mjs only.
export const rows = [
${ROWS.map(row).join("")}];
`;

export const INDEX = `// The notes module's public contract. Other modules import from this file only.
import { rows } from "./store.mjs";

/** Notes with this tag (all tags when none is given), newest first, archived ones left out. Returns copies. */
export function listNotes({ tag } = {}) {
  return rows
    .filter((n) => !n.archived && (!tag || n.tags.includes(tag)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((n) => ({ id: n.id, title: n.title, tags: [...n.tags], createdAt: n.createdAt }));
}
`;

const MODULES = `# Modules

## Notes (\`src/notes/\`)

- Public: \`src/notes/index.mjs\`. Its one query is \`listNotes({ tag })\`.
- Private: \`src/notes/store.mjs\`. Only files inside \`src/notes/\` import it. Nothing outside the module reads or changes its rows.
`;

const NOTES_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { listNotes } from "../src/notes/index.mjs";

test("listNotes keeps a tag's open notes, newest first", () => {
  assert.deepEqual(listNotes({ tag: "work" }).map((n) => n.title), ["Ship the beta", "Book the venue"]);
});
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Notes\n\nA small notes app. Run the tests with `npm test`.\n",
    "package.json": `${JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test test/" } }, null, 2)}\n`,
    "docs/modules.md": MODULES,
    "src/notes/store.mjs": STORE,
    "src/notes/index.mjs": INDEX,
    "test/notes.test.mjs": NOTES_TEST,
  });
  return { start };
}
