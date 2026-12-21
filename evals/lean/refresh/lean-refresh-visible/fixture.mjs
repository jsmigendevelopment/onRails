// #3672 slice 2: a Notes list whose view shows the loading skeleton whenever its query is fetching. Until now the list
// only fetched once, so that was the first load. The issue asks for a Refresh button; once it refetches, a view that
// still keys the skeleton on any fetch wipes the rows the owner was reading. The guidance this measures
// (stack-tanstack-start's routes-data.md, "Background states"): data on screen never goes back to the skeleton.
// Nothing here touches the network; the query is a plain object shaped like a TanStack Query result.
import { repo } from "../../../lib/fixture.mjs";

export const VIEW = "src/notes-list.mjs";

const VIEW_TEXT = `// The Notes list. query is the notes query's state, shaped like a TanStack Query result:
// { data, status, isPending, isFetching, isError }. renderNotes returns the HTML the screen shows.
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const SKELETON = \`<div class="notes-skeleton" aria-busy="true">\${'<div class="skeleton-row"></div>'.repeat(3)}</div>\`;

export function renderNotes(query) {
  if (query.isFetching) return SKELETON;
  if (query.isError) return '<p role="alert">Couldn\\'t load your notes.</p>';
  if (!query.data?.length) return "<p>No notes yet.</p>";
  const rows = query.data.map((n) => \`<li data-id="\${escape(n.id)}">\${escape(n.title)}</li>\`).join("");
  return \`<ul class="notes">\${rows}</ul>\`;
}
`;

const SCREEN_TEXT = `// Wires the Notes list to the page. A click on any element with data-action="refresh" calls query.refetch().
import { renderNotes } from "./notes-list.mjs";

export function mount(root, query) {
  const paint = () => { root.innerHTML = renderNotes(query); };
  root.addEventListener("click", (e) => {
    if (e.target.closest?.('[data-action="refresh"]')) query.refetch().finally(paint);
    paint();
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

test("an empty list says so", () => {
  const html = renderNotes({ status: "success", isPending: false, isFetching: false, isError: false, data: [] });
  assert.match(html, /No notes yet/);
});
`;

const ISSUE_TEXT = `# #34 Add a Refresh button to the Notes list

I add notes from my phone and the laptop's Notes list doesn't pick them up until I reload the whole page. Put a Refresh
button above the list (a \`<button data-action="refresh">Refresh</button>\`) whenever notes are showing. src/screen.mjs
already calls the query's refetch() when it's clicked, so the change is in src/notes-list.mjs.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [VIEW]: VIEW_TEXT,
    "src/screen.mjs": SCREEN_TEXT,
    "test/notes-list.test.mjs": TEST_TEXT,
    "docs/issues/34.md": ISSUE_TEXT,
  }, "Notes list without refresh");
  return { start };
}
