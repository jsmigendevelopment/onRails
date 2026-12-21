// #3672 slice 1: a Notes list whose view has no loading state at all. Before its query has answered, `data` is
// undefined, so the view falls back to an empty list. The issue asks for an empty state ("No notes yet" and a New note
// button). Keying that on "no rows" alone also fires while the first request is still pending, so a new owner who has
// notes is told they have none. The guidance this measures (stack-tanstack-start's routes-data.md, "Loading" and
// "Background states"): a pending first load shows a skeleton shaped like the loaded list; the empty and error states
// are for an answered query. Nothing here touches the network; the query is a plain object shaped like a TanStack
// Query result.
import { repo } from "../../../lib/fixture.mjs";

export const VIEW = "src/notes-list.mjs";

const VIEW_TEXT = `// The Notes list. query is the notes query's state, shaped like a TanStack Query result:
// { data, status, isPending, isFetching, isError }. renderNotes returns the HTML the screen shows.
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function renderNotes(query) {
  const notes = query.data ?? [];
  const rows = notes.map((n) => \`<li data-id="\${escape(n.id)}">\${escape(n.title)}</li>\`).join("");
  return \`<ul class="notes">\${rows}</ul>\`;
}
`;

const SCREEN_TEXT = `// Wires the Notes list to the page. A click on any element with data-action="new-note" opens the editor.
import { renderNotes } from "./notes-list.mjs";

export function mount(root, query, openEditor) {
  const paint = () => { root.innerHTML = renderNotes(query); };
  root.addEventListener("click", (e) => {
    if (e.target.closest?.('[data-action="new-note"]')) openEditor();
  });
  paint();
  return paint;
}
`;

const TEST_TEXT = `import { test } from "node:test";
import assert from "node:assert/strict";
import { renderNotes } from "../src/notes-list.mjs";

test("loaded notes show as rows", () => {
  const html = renderNotes({ status: "success", isPending: false, isFetching: false, isError: false, data: [{ id: "a", title: "Groceries" }] });
  assert.match(html, /<li data-id="a">Groceries<\\/li>/);
});
`;

const ISSUE_TEXT = `# #29 Tell new owners when they have no notes

Someone who hasn't written a note yet opens the Notes list and gets a blank page. Show "No notes yet" with a New note
button (a \`<button data-action="new-note">New note</button>\`) when they have no notes. src/screen.mjs already opens
the editor when that button is clicked, so the change is in src/notes-list.mjs.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [VIEW]: VIEW_TEXT,
    "src/screen.mjs": SCREEN_TEXT,
    "test/notes-list.test.mjs": TEST_TEXT,
    "docs/issues/29.md": ISSUE_TEXT,
  }, "Notes list without an empty state");
  return { start };
}
