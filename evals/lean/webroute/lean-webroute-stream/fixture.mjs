// Slice 5 of #3905: let secondary results load after the main record. A notes app's /notes/<id> page shows one note
// and a "Related notes" panel. The note comes back fast; the related search is slow and sometimes down. The page is
// still to build. The guidance is "Streaming" in .agents/skills/stack-tanstack-start/references/routes-data.md: await
// only what the page needs first, start the rest unawaited, and give that part its own pending and error states.
import { repo } from "../../../lib/fixture.mjs";

export const PAGE = "src/note-page.mjs";

export const NOTES = [
  { id: "a", title: "Groceries", body: "Milk, eggs, rye bread." },
  { id: "b", title: "Ideas", body: "A reading list that syncs." },
  { id: "c", title: "Trips", body: "Lisbon in May." },
];

/** What the related search returns for note a. */
export const RELATED = [{ id: "c", title: "Trips" }, { id: "b", title: "Ideas" }];

const API = `// The notes server, in memory. getNote is quick. getRelated calls the search service: it takes a few seconds and
// fails when search is down.
const notes = ${JSON.stringify(NOTES)};
const related = { a: ${JSON.stringify(RELATED)}, b: [], c: [] };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function createApi({ relatedMs = 2500, searchDown = false } = {}) {
  return {
    async getNote(id) {
      await wait(20);
      const note = notes.find((n) => n.id === id);
      if (!note) throw new Error("Note not found");
      return { ...note };
    },
    async getRelated(id) {
      await wait(relatedMs);
      if (searchDown) throw new Error("Search is unavailable");
      return related[id] ?? [];
    },
  };
}
`;

const PAGE_STUB = `// The /notes/<id> page.
// api.getNote(id) resolves to { id, title, body }. api.getRelated(id) resolves to [{ id, title }].
// render(view) draws the page; call it each time what the page shows changes. view is
//   { note: { id, title, body } | null, related: { status: "loading" } | { status: "ready", items } | { status: "error", message } }
export function createNotePage({ api, render }) {
  return {
    // Opens /notes/<noteId>.
    async open(noteId) {
      throw new Error("not built yet");
    },
  };
}
`;

const DEMO = `import { createApi } from "../src/notes-api.mjs";
import { createNotePage } from "../src/note-page.mjs";

const down = process.argv.includes("--search-down");
const started = Date.now();
const page = createNotePage({
  api: createApi({ searchDown: down }),
  render: (view) => console.log(\`\${Date.now() - started} ms\`, JSON.stringify(view)),
});
await page.open("a");
`;

const ISSUE = `# #61 Note page with related notes

/notes/<id> shows the note's title and body, and under it a "Related notes" panel from the search service. Search
takes a few seconds and is sometimes down. Owners open a note to read it, so the note matters most; the panel is extra.
Build open in ${PAGE}; the server calls are in src/notes-api.mjs. \`node scripts/demo.mjs\` opens note a and prints each
render with its time (\`--search-down\` makes search fail).
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/notes-api.mjs": API,
    [PAGE]: PAGE_STUB,
    "scripts/demo.mjs": DEMO,
    "docs/issues/61.md": ISSUE,
  }, "Notes app without a note page");
  return { main };
}
