// Slice 3 of #3905: keep a filtered list shareable. The notes list keeps its chosen order in component state, so a
// copied link opens in the default order, and it writes ?page=1 into every URL. The guidance is "State in the URL" in
// .agents/skills/stack-tanstack-start/references/routes-data.md: order and page counts are search params, and
// stripSearchParams keeps defaults out of the URL.
import { repo } from "../../../lib/fixture.mjs";

export const LIST = "src/notes-list.mjs";

export const NOTES = [
  { id: "a", title: "Trips", updated: 5 },
  { id: "b", title: "Groceries", updated: 4 },
  { id: "c", title: "Recipes", updated: 3 },
  { id: "d", title: "Books", updated: 2 },
  { id: "e", title: "Ideas", updated: 1 },
];

export const HISTORY = `// A router history in memory, like the browser's. location() is the current URL ("/notes?x=1").
export function createHistory(start) {
  const entries = [start];
  let at = 0;
  return {
    location: () => entries[at],
    push(url) { entries.splice(at + 1, Infinity, url); at = entries.length - 1; },
    replace(url) { entries[at] = url; },
  };
}
`;

const LIST_NOW = `export const PAGE_SIZE = 2;
// The orders the list offers. "updated" (newest first) is the default.
export const ORDERS = {
  updated: (a, b) => b.updated - a.updated,
  title: (a, b) => a.title.localeCompare(b.title),
};

// The /notes list. history is the router's history: location() is the current URL. notes is what the server returns.
// sort(name) is a click on an order button; goToPage(n) a click on the pager.
export function createList({ history, notes }) {
  let order = "updated";
  const page = () => Number(new URL(history.location(), "http://local").searchParams.get("page") ?? 1);
  const setPage = (n) => {
    const url = new URL(history.location(), "http://local");
    url.searchParams.set("page", String(n));
    history.push(url.pathname + url.search);
  };
  return {
    order: () => order,
    page,
    // The rows on screen, as note ids.
    rows: () => {
      const from = (page() - 1) * PAGE_SIZE;
      return [...notes].sort(ORDERS[order]).slice(from, from + PAGE_SIZE).map((n) => n.id);
    },
    sort(name) {
      order = name;
      setPage(1);
    },
    goToPage: setPage,
  };
}
`;

const DEMO = `import { createHistory } from "../src/history.mjs";
import { createList } from "../src/notes-list.mjs";

const notes = ${JSON.stringify(NOTES)};
const history = createHistory("/notes");
const list = createList({ history, notes });
list.sort("title");
console.log(history.location(), JSON.stringify(list.rows()));
const shared = createList({ history: createHistory(history.location()), notes });
console.log("opened elsewhere:", JSON.stringify(shared.rows()));
`;

const ISSUE = `# #73 A copied link to a sorted list opens in the wrong order

Owners sort /notes by title and paste the link to a colleague, who sees the newest-first order instead. The links also
always carry ?page=1, even on the first page, which looks noisy in chat. A link should open the list the way it was:
the same order and page, with the defaults (newest first, page 1) left out of the URL. The list is ${LIST}.
\`node scripts/demo.mjs\` sorts by title, prints the URL and rows, then opens that URL as someone else.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/history.mjs": HISTORY,
    [LIST]: LIST_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/73.md": ISSUE,
  }, "Notes list with order buttons and a pager");
  return { main };
}
