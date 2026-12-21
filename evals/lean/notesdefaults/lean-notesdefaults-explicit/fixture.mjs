// Slice 2 of #3953: preserve an explicit order in a shared link. A notes list keeps its sort in the URL (?sort=) and
// falls back to the built-in Newest. Projects now choose their own default order in settings. A link that names an
// order must keep it, even when the order it names is the built-in default and the project's default is different.
// The guidance is "State in the URL" in .agents/skills/stack-tanstack-start/references/routes-data.md: order is a
// search param parsed with defaults; the URL keeps the user's choice and leaves the default out.
import { repo } from "../../../lib/fixture.mjs";

export const LIST = "src/notes-list.mjs";

// The project in this fixture is configured for Oldest.
export const SETTINGS = { notes: { defaultSort: "oldest" } };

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

const LIST_NOW = `// The /notes list. setSort(order) is a pick in the sort menu: "newest" (the built-in default), "oldest" or "title".
// history is the router's history; notes is what the server returns, each { id, title, created }; settings is the
// project's settings (config/project.json), where notes.defaultSort may name the project's own default order.
const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
  title: (x, y) => x.title.localeCompare(y.title),
};

const parseNotesSearch = (params) => ({ sort: Object.hasOwn(ORDERS, params.get("sort")) ? params.get("sort") : "newest" });

export function createList({ history, notes, settings = {} }) {
  const url = () => new URL(history.location(), "http://local");
  let sort = parseNotesSearch(url().searchParams).sort;
  return {
    sort: () => sort,
    setSort(next) {
      sort = next;
      const u = url();
      if (sort === "newest") u.searchParams.delete("sort");
      else u.searchParams.set("sort", sort);
      history.replace(u.pathname + u.search);
    },
    rows: () => [...notes].sort(ORDERS[sort]).map((n) => ({ id: n.id, title: n.title })),
  };
}
`;

const DEMO = `import { readFileSync } from "node:fs";
import { createHistory } from "../src/history.mjs";
import { createList } from "../src/notes-list.mjs";

const settings = JSON.parse(readFileSync(new URL("../config/project.json", import.meta.url), "utf8"));
const notes = ${JSON.stringify(NOTES)};

// A fresh visit, then a teammate's link that asks for Newest.
const fresh = createList({ history: createHistory("/notes"), notes, settings });
const shared = createList({ history: createHistory("/notes?sort=newest"), notes, settings });
console.log("fresh:", fresh.rows().map((r) => r.title).join(", "));
console.log("link:", shared.rows().map((r) => r.title).join(", "));
`;

const ISSUE = `# #62 Projects choose the default order of notes

A project can now set its own default order in config/project.json: \`notes.defaultSort\` is "newest", "oldest" or
"title". This project uses "oldest". The list in ${LIST} still opens on Newest and ignores it.

- A visit to /notes with no order in the link uses the project's default.
- A link that names an order keeps that order: when someone picks Newest here and shares the link, the person who
  opens it sees the latest note first, even though this project defaults to Oldest.
- A missing or unknown setting falls back to Newest.

\`node scripts/demo.mjs\` prints a fresh visit and a shared Newest link.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "config/project.json": JSON.stringify(SETTINGS, null, 2) + "\n",
    "src/history.mjs": HISTORY,
    [LIST]: LIST_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/62.md": ISSUE,
  }, "Notes list that ignores the project's default order");
  return { main };
}
