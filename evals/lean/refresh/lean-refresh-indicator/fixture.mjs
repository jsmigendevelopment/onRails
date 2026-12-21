// Slice 3 of #3672: a Notes list whose header has a compact "Updating…" chip. notesView(query) is what the screen
// shows for a query state: the skeleton, the rows and the chip. The chip is keyed on isPending, the initial-load flag,
// which is never true once rows are on screen, so a background refetch shows nothing at all.
// Base: "Background states" in .agents/skills/stack-tanstack-start/references/routes-data.md. The issue reports the
// symptom only; the fix is left to the agent.
import { repo } from "../../../lib/fixture.mjs";

export const VIEW = "src/notes-view.mjs";

export const VIEW_JS = `// The Notes list screen. query is the infinite query's state: data.pages, isPending, isFetching,
// isFetchingNextPage and hasNextPage. notesView returns what the screen renders; chip is the small status text in
// the list header, or null for none.
export function notesView(query) {
  if (query.isPending) return { skeleton: true, rows: [], chip: null };
  return {
    skeleton: false,
    rows: query.data.pages.flatMap((page) => page.notes.map((n) => n.title)),
    chip: query.isPending ? "Updating…" : null,
  };
}
`;

const TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { notesView } from "../src/notes-view.mjs";

const page = (...titles) => ({ notes: titles.map((title) => ({ title })) });

test("the first load shows the skeleton", () => {
  const view = notesView({ data: undefined, isPending: true, isFetching: true, isFetchingNextPage: false, hasNextPage: false });
  assert.equal(view.skeleton, true);
});

test("a loaded list shows its rows", () => {
  const view = notesView({ data: { pages: [page("Groceries", "Ideas")] }, isPending: false, isFetching: false, isFetchingNextPage: false, hasNextPage: false });
  assert.deepEqual(view.rows, ["Groceries", "Ideas"]);
});
`;

const ISSUE = `# #27 I can't tell when Notes is updating

When I come back to the Notes tab after editing on my phone, the list sits there looking finished, and a few seconds
later rows change under me. Nothing said it was checking for changes. The header has a little "Updating…" chip, but I
have never once seen it. The screen is src/notes-view.mjs.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [VIEW]: VIEW_JS,
    "test/notes-view.test.mjs": TEST,
    "docs/issues/27.md": ISSUE,
  }, "Notes list with a header chip keyed on the first load");
  return { main };
}
