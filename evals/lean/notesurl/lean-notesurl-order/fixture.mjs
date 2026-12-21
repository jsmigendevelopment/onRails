// Slice 2 of #3671: preserve the selected sort order across reload. A notes list already sorts by Newest, Oldest or
// Title, but it keeps the pick in memory, so a refresh or a shared link opens on Newest again. A refresh here is what
// the browser does: the page is built again from nothing but the URL. The guidance is "State in the URL" in
// .agents/skills/stack-tanstack-start/references/routes-data.md: order is a search param, parsed with defaults and a
// fallback for bad values, and the default stays out of the URL.
import { repo } from "../../../lib/fixture.mjs";

export const LIST = "src/notes-list.mjs";

// Each order puts these three in a different sequence: newest b,c,a; oldest a,c,b; title c,a,b.
export const NOTES = [
  { id: "a", title: "Ideas", created: "2026-01-10" },
  { id: "b", title: "Trips", created: "2026-03-05" },
  { id: "c", title: "Groceries", created: "2026-02-12" },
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
// history is the router's history; notes is what the server returns, each { id, title, created }.
const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
  title: (x, y) => x.title.localeCompare(y.title),
};

export function createList({ history, notes }) {
  let sort = "newest";
  return {
    sort: () => sort,
    setSort(next) {
      sort = next;
    },
    rows: () => [...notes].sort(ORDERS[sort]).map((n) => ({ id: n.id, title: n.title })),
  };
}
`;

const DEMO = `import { createHistory } from "../src/history.mjs";
import { createList } from "../src/notes-list.mjs";

const notes = ${JSON.stringify(NOTES)};
const history = createHistory("/notes");
createList({ history, notes }).setSort("title");

// A refresh: the browser keeps only the URL and builds the page again.
const again = createList({ history: createHistory(history.location()), notes });
console.log(history.location(), again.rows().map((r) => r.title).join(", "));
`;

const ISSUE = `# #61 Sort order resets on refresh

Owners pick Newest, Oldest or Title in the sort menu on /notes. When they refresh the page, or send the link to someone,
the list is back on Newest. Keep their pick. The list is ${LIST}; a refresh builds it again the way
\`node scripts/demo.mjs\` does, which picks Title, refreshes and prints the list.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/history.mjs": HISTORY,
    [LIST]: LIST_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/61.md": ISSUE,
  }, "Notes list with an in-memory sort");
  return { main };
}
