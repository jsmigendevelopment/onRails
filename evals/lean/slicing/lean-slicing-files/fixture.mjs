// #3349 slice 2: a tiny notes app where two requested changes both land in one route file, src/routes/notes.js.
import { repo, sha256 } from "../../../lib/fixture.mjs";

/** The one file both requests would change. */
export const SHARED = "src/routes/notes.js";

export const ROUTE = `// GET /notes: every note, newest first.
import { allNotes } from "../store.js";

export function listNotes(req, res) {
  const notes = allNotes().sort((a, b) => b.createdAt - a.createdAt);
  res.json(notes);
}
`;

export function build(dir) {
  repo(dir, {
    "README.md": "# notes\n\nA small notes app. `npm test` runs the tests.\n",
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/app.js": `import { listNotes } from "./routes/notes.js";\n\nexport const routes = { "GET /notes": listNotes };\n`,
    "src/store.js": `const notes = [];\n\nexport const allNotes = () => [...notes];\nexport const addNote = (note) => notes.push(note);\n`,
    [SHARED]: ROUTE,
    "docs/requests.md": `# Requests

1. **Search the notes list.** A search box above the list. Typing a word shows only the notes whose text has it. Changes GET /notes in ${SHARED} to read a \`q\` query.
2. **Page the notes list.** Show 20 notes a page, with next and previous links. Changes GET /notes in ${SHARED} to read a \`page\` query.
`,
  });
  return { routeSha: sha256(ROUTE) };
}
