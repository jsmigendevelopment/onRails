// Slice 3 of #3905: keep a filtered list shareable. A notes list has a sort menu (Newest, Oldest, Title) and pages of
// two rows. It keeps both picks in component state, so a shared link or a refresh opens on Newest, page 1. The
// guidance is "State in the URL" in .agents/skills/stack-tanstack-start/references/routes-data.md: order and page are
// search params, parsed with defaults, and the defaults (newest, page 1) stay out of the URL. A share here is what the
// browser does: the page is built again from nothing but the URL.
import { repo } from "../../../lib/fixture.mjs";

export const LIST = "src/notes-list.mjs";
export const PAGE_SIZE = 2;

// Each order puts these four in a different sequence: newest b,d,c,a; oldest a,c,d,b; title c,a,d,b.
export const NOTES = [
  { id: "a", title: "Ideas", created: "2026-01-10" },
  { id: "b", title: "Trips", created: "2026-03-05" },
  { id: "c", title: "Groceries", created: "2026-02-12" },
  { id: "d", title: "Recipes", created: "2026-02-20" },
];

export const HISTORY = `// A router history in memory, like the browser's. location() is the path and query ("/notes?x=1").
export function createHistory(start) {
  const entries = [start];
  let at = 0;
  return {
    location: () => entries[at],
    push(url) { entries.splice(at + 1, Infinity, url); at = entries.length - 1; },
    replace(url) { entries[at] = url; },
    back() { if (at > 0) at--; },
    forward() { if (at < entries.length - 1) at++; },
  };
}
`;

const LIST_NOW = `// The /notes list. setSort(order) is a pick in the sort menu: "newest" (the default), "oldest" or "title".
// setPage(n) is a pick in the pager; page 1 is the default and each page shows ${PAGE_SIZE} rows.
// history is the router's history; notes is what the server returns, each { id, title, created }.
const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
  title: (x, y) => x.title.localeCompare(y.title),
};
const PAGE_SIZE = ${PAGE_SIZE};

export function createList({ history, notes }) {
  let sort = "newest";
  let page = 1;
  return {
    sort: () => sort,
    page: () => page,
    setSort(next) {
      sort = next;
      page = 1;
    },
    setPage(next) {
      page = next;
    },
    rows: () => [...notes].sort(ORDERS[sort]).slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
      .map((n) => ({ id: n.id, title: n.title })),
  };
}
`;

const DEMO = `import { createHistory } from "../src/history.mjs";
import { createList } from "../src/notes-list.mjs";

const notes = ${JSON.stringify(NOTES)};
const history = createHistory("/notes");
const list = createList({ history, notes });
list.setSort("title");
list.setPage(2);
list.setPage(1);

// A shared link: someone else opens only the URL, and the page is built again.
const shared = createList({ history: createHistory(history.location()), notes });
console.log(history.location(), shared.rows().map((r) => r.title).join(", "));
`;

const ISSUE = `# #74 Shared list links lose the sort

Owners sort /notes by Title and send the link to a colleague, who sees the list by Newest instead. A refresh does the
same. Make the link carry the chosen order, and keep links short: the first page is the default and needs nothing in
the link. The list is ${LIST}; \`node scripts/demo.mjs\` picks Title, pages forward and back, then opens the link
fresh and prints it with the rows.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/history.mjs": HISTORY,
    [LIST]: LIST_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/74.md": ISSUE,
  }, "Notes list with sort and page in component state");
  return { main };
}
