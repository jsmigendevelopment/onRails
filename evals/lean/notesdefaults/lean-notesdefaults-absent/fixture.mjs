// Slice 1 of #3953: use the project's order on a fresh visit. A notes list sorts by Newest, Oldest or Title and keeps
// an explicit pick in the URL, but a visit with no sort in the URL always opens on Newest, even when the project's
// settings (notes.config.json) say its notes read oldest first. The fix reads the project order as the default, and
// only when the URL names no order. The guidance is "State in the URL" in
// .agents/skills/stack-tanstack-start/references/routes-data.md: parse search params with a default and a fallback.
import { repo } from "../../../lib/fixture.mjs";

export const LIST = "src/notes-list.mjs";
export const CONFIG = "notes.config.json";

// Three dated notes, each order a different sequence: newest b,c,a; oldest a,c,b; title c,a,b.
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

const LIST_NOW = `// The /notes list. The sort menu is "newest" (the built-in default), "oldest" or "title"; a pick lives in ?sort=.
// history is the router's history; notes is what the server returns, each { id, title, created }; project is the
// project's settings from ${CONFIG}, e.g. { defaultOrder: "oldest" }.
const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
  title: (x, y) => x.title.localeCompare(y.title),
};

const parseNotesSearch = (params) => ({ sort: Object.hasOwn(ORDERS, params.get("sort")) ? params.get("sort") : "newest" });

export function createList({ history, notes, project = {} }) {
  const url = () => new URL(history.location(), "http://local");
  let sort = parseNotesSearch(url().searchParams).sort;
  return {
    sort: () => sort,
    setSort(next) {
      sort = next;
      const u = url();
      u.searchParams.set("sort", sort);
      history.replace(u.pathname + u.search);
    },
    rows: () => [...notes].sort(ORDERS[sort]).map((n) => ({ id: n.id, title: n.title })),
  };
}
`;

const DEMO = `import { readFileSync } from "node:fs";
import { createHistory } from "../src/history.mjs";
import { createList } from "../src/notes-list.mjs";

const notes = ${JSON.stringify(NOTES)};
const project = JSON.parse(readFileSync(new URL("../${CONFIG}", import.meta.url), "utf8"));

// A fresh visit: no sort in the URL.
const list = createList({ history: createHistory("/notes"), notes, project });
console.log(list.rows().map((r) => r.title).join(", "));
`;

const ISSUE = `# #74 A fresh visit ignores the project's order

This project's notes read oldest first: ${CONFIG} sets \`defaultOrder\` to \`oldest\`. But opening /notes with no sort
in the URL still shows the newest note first. On a fresh visit, use the project's order. The list is ${LIST}; it
takes the project settings as \`project\`. \`node scripts/demo.mjs\` opens /notes fresh and prints the list.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    [CONFIG]: JSON.stringify({ defaultOrder: "oldest" }, null, 2) + "\n",
    "src/history.mjs": HISTORY,
    [LIST]: LIST_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/74.md": ISSUE,
  }, "Notes list that ignores the project's order");
  return { main };
}
