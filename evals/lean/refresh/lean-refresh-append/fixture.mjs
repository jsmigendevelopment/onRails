// Slice 4 of #3672: a Notes list fed by an infinite query. listView(query) is what the screen shows for a query state:
// the rows, the top status line and the "Load more" button. Today any fetch with data on screen puts "Updating…" at
// the top, so pressing Load more reads as if every row is reloading, and the button gives no sign of its own work.
// Base: "Background states" in .agents/skills/stack-tanstack-start/references/routes-data.md. The issue reports the
// symptom only; the fix is left to the agent.
import { repo } from "../../../lib/fixture.mjs";

export const VIEW = "src/notes-view.mjs";

export const VIEW_JS = `// The Notes list screen. query is the infinite query's state: data.pages, isPending, isFetching,
// isFetchingNextPage and hasNextPage. listView returns what the screen renders.
export function listView(query) {
  if (query.isPending) return { skeleton: true, rows: [], status: null, loadMore: null };
  return {
    skeleton: false,
    rows: query.data.pages.flatMap((page) => page.notes.map((n) => n.title)),
    status: query.isFetching ? "Updating…" : null,
    loadMore: query.hasNextPage ? { label: "Load more", disabled: false } : null,
  };
}
`;

const TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { listView } from "../src/notes-view.mjs";

const page = (...titles) => ({ notes: titles.map((title) => ({ title })) });

test("a loaded list shows its rows and a Load more button", () => {
  const view = listView({ data: { pages: [page("Groceries", "Ideas")] }, isPending: false, isFetching: false, isFetchingNextPage: false, hasNextPage: true });
  assert.deepEqual(view.rows, ["Groceries", "Ideas"]);
  assert.equal(view.loadMore.label, "Load more");
});
`;

const ISSUE = `# #34 Load more looks like the whole list is reloading

When I scroll to the bottom of Notes and press Load more, the top of the list says "Updating…" as if every note is
being fetched again, and the button itself doesn't change, so I can't tell what is happening. Pulling to refresh the
whole list is a different thing and should still look like one. The screen is src/notes-view.mjs.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [VIEW]: VIEW_JS,
    "test/notes-view.test.mjs": TEST,
    "docs/issues/34.md": ISSUE,
  }, "Notes list with one status line for every fetch");
  return { main };
}
