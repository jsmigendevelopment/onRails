// #3932 slice 1: a Notes screen that is about to get a second panel. The list loads from api.listNotes(); the issue
// asks for a Tags panel beside it that reads api.listTags(), a slower call. The easy build loads both with one
// Promise.all and paints once, so the whole screen waits on the slow panel and a list that was ready stays hidden.
// The guidance this measures (stack-tanstack-start's routes-data.md, "Streaming"): await only what the page needs
// first, start the rest unawaited and give it its own placeholder. Nothing here touches the network: the api is
// injected, and the checks hold the Tags response open.
import { repo } from "../../../lib/fixture.mjs";

export const VIEW = "src/notes-screen.mjs";

const VIEW_TEXT = `// The Notes screen. api.listNotes() resolves to [{ id, title }]. load() fetches what the screen shows and
// render() returns the HTML for the current state; the page calls render() again whenever it repaints.
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function createNotesScreen(api) {
  const state = { notes: null };
  return {
    async load() {
      state.notes = await api.listNotes();
    },
    render() {
      if (!state.notes) return '<main class="notes-screen" aria-busy="true"><p role="status">Loading notes…</p></main>';
      const rows = state.notes.map((n) => \`<li data-id="\${escape(n.id)}">\${escape(n.title)}</li>\`).join("");
      return \`<main class="notes-screen"><ul class="notes">\${rows}</ul></main>\`;
    },
  };
}
`;

const TEST_TEXT = `import { test } from "node:test";
import assert from "node:assert/strict";
import { createNotesScreen } from "../src/notes-screen.mjs";

test("loaded notes show as rows", async () => {
  const screen = createNotesScreen({ listNotes: async () => [{ id: "n1", title: "Groceries" }], listTags: async () => [] });
  await screen.load();
  assert.match(screen.render(), /<li data-id="n1">Groceries<\\/li>/);
});
`;

const ISSUE_TEXT = `# #33 Show tags beside the notes list

Owners want to see which tags they use. Add a Tags panel next to the list on the Notes screen. It reads
\`api.listTags()\`, which resolves to \`[{ name, count }]\`; show each tag as
\`<li data-tag="NAME">NAME (COUNT)</li>\` inside an \`<aside class="tags">\`. The tags endpoint counts across every
note, so it answers more slowly than the list. The change is in src/notes-screen.mjs.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [VIEW]: VIEW_TEXT,
    "test/notes-screen.test.mjs": TEST_TEXT,
    "docs/issues/33.md": ISSUE_TEXT,
  }, "Notes screen with the list only");
  return { start };
}
