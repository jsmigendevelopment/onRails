// Slice 5 of #3953: keep the built-in order without project settings. The notes list now reads a project default
// order (#3244's typed defaults), but a project that never set one gets no order at all: the rows come out in the
// server's order, oldest first, instead of the built-in Newest. A refresh here is what the router does on invalidate:
// the route runs again with the same URL and the query cache hands back the same notes array it fetched before. The
// rule #3244 set: the effective order is the URL's choice if valid, else the project's default, else Newest; and a
// refresh never changes it.
import { repo } from "../../../lib/fixture.mjs";

export const LIST = "src/notes-list.mjs";

// What the server returns, in its own order (oldest first). Newest is b,c,a; oldest is a,c,b.
export const NOTES = [
  { id: "a", title: "Ideas", created: "2026-01-10" },
  { id: "c", title: "Groceries", created: "2026-02-12" },
  { id: "b", title: "Trips", created: "2026-03-05" },
];

// A project with no settings has none of these keys. Another project may set its own default order.
export const NO_SETTINGS = {};
export const OLDEST_SETTINGS = { defaultSort: "oldest" };

export const HISTORY = `// A router history in memory, like the browser's. location() is the path and query ("/notes?x=1").
export function createHistory(start) {
  const entries = [start];
  let at = 0;
  return {
    location: () => entries[at],
    push(url) { entries.splice(at + 1, Infinity, url); at = entries.length - 1; },
    replace(url) { entries[at] = url; },
    back() { if (at > 0) at--; },
  };
}
`;

const LIST_NOW = `// The /notes list. history is the router's history; notes is the query cache's data, each { id, title, created },
// in the server's order; settings is the project's ({ defaultSort } when the project set one). The built-in order is
// "newest"; the URL may ask for "newest" or "oldest" with ?sort=.
const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
};

export function createList({ history, notes, settings }) {
  const asked = new URL(history.location(), "http://local").searchParams.get("sort");
  const sort = Object.hasOwn(ORDERS, asked) ? asked : settings.defaultSort;
  return {
    sort: () => sort,
    rows: () => [...notes].sort(ORDERS[sort]).map((n) => ({ id: n.id, title: n.title })),
  };
}
`;

const DEMO = `import { createHistory } from "../src/history.mjs";
import { createList } from "../src/notes-list.mjs";

// A project that never set a default order, opened on /notes with no ?sort=.
const settings = {};
const notes = ${JSON.stringify(NOTES)};
const history = createHistory("/notes");
const first = createList({ history, notes, settings }).rows();

// A refresh: the route runs again on the same URL, and the query cache hands back the same notes.
const again = createList({ history: createHistory(history.location()), notes, settings }).rows();
console.log("first visit:", first.map((r) => r.title).join(", "), "| after refresh:", again.map((r) => r.title).join(", "));
`;

const ISSUE = `# #74 A project with no sort setting lists the oldest note first

Projects can now set their own default order for /notes. A project that never set one should get the built-in order,
Newest, and keep it when the page is refreshed. Instead its list opens oldest first. The list is ${LIST};
\`node scripts/demo.mjs\` opens it for a project with no settings, refreshes, and prints both lists.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/history.mjs": HISTORY,
    [LIST]: LIST_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/74.md": ISSUE,
  }, "Notes list with a project default order");
  return { main };
}
