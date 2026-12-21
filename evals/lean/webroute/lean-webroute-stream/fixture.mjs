// Slice 5 of #3905: let secondary results load after the main record. The Notes example's note page awaits its slow
// "More notes" query in the loader, so the note waits for it, and when it fails the whole page fails. The guidance is
// "Streaming" in .agents/skills/stack-tanstack-start/references/routes-data.md: await only what the page needs first,
// start the rest unawaited and read it inside its own Suspense fallback and error boundary.
import { repo } from "../../../lib/fixture.mjs";

export const PAGE = "src/note-page.mjs";

export const NOTE = { id: "a", title: "Groceries" };
export const RELATED = [{ id: "b", title: "Recipes" }, { id: "c", title: "Pantry" }];

const PAGE_NOW = `// The /notes/$noteId page. api.note(id) is fast; api.related(id), the "More notes" panel, can take seconds and can fail.
export async function loadNotePage({ id, api }) {
  const note = await api.note(id);
  const related = await api.related(id);
  return { note, related };
}

// What the page shows from the loader's data. panel() is the "More notes" panel: { state: "pending" } while it loads,
// { state: "ready", items: [ids] } once loaded, { state: "error" } when its query fails.
export function createNoteView(data) {
  return {
    title: () => data.note.title,
    panel: () => ({ state: "ready", items: data.related.map((n) => n.id) }),
  };
}
`;

const DEMO = `import { createNoteView, loadNotePage } from "../src/note-page.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const api = { note: async () => (${JSON.stringify(NOTE)}), related: async () => { await wait(1500); return ${JSON.stringify(RELATED)}; } };
const started = Date.now();
const view = createNoteView(await loadNotePage({ id: "a", api }));
console.log(Date.now() - started, "ms: first render", view.title(), JSON.stringify(view.panel()));
await wait(1600);
console.log(Date.now() - started, "ms: later", JSON.stringify(view.panel()));
`;

const ISSUE = `# #95 A note page waits for "More notes", and breaks with it

Opening a note takes as long as the "More notes" panel's query, which is slow, and when that query fails the whole page
fails, though the note itself loaded fine. The note should show as soon as it's loaded, with the panel showing its own
loading state and, if its query fails, its own error, while the note stays. The page is ${PAGE}; panel() already
describes the three states the panel component draws.
\`node scripts/demo.mjs\` opens a note with a slow panel and prints the first render and a later one.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    [PAGE]: PAGE_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/95.md": ISSUE,
  }, "Note page with a More notes panel");
  return { main };
}
