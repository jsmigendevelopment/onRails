// Slice 1 of #3905: recover a usable page from an invalid filter. The /notes route validates its search with a parser
// that throws on a value it doesn't know, so an old link (?status=starred) opens the route's error page. The guidance
// is "State in the URL" in .agents/skills/stack-tanstack-start/references/routes-data.md: validateSearch fills
// defaults and falls back on bad values, so a bad link opens instead of failing.
import { repo } from "../../../lib/fixture.mjs";

export const SEARCH = "src/notes-search.mjs";
export const ROUTE = "src/notes-route.mjs";

export const NOTES = [
  { id: "a", title: "Groceries", pinned: true, archived: false },
  { id: "b", title: "Ideas", pinned: false, archived: false },
  { id: "c", title: "Trips", pinned: true, archived: false },
  { id: "d", title: "Old taxes", pinned: false, archived: true },
  { id: "e", title: "Recipes", pinned: true, archived: false },
];

// The router's part, as TanStack Router does it: the raw search goes through validateSearch; a throw there renders the
// route's error page and the loader never runs.
export const ROUTER = `// Opens a route at a URL like the router does. Returns { search, data }, or { error } when the route errors.
export function openRoute(route, url, context) {
  const raw = Object.fromEntries(new URL(url, "http://local").searchParams);
  let search;
  try {
    search = route.validateSearch(raw);
  } catch (e) {
    return { error: "route error page: " + String(e?.message ?? e) };
  }
  return { search, data: route.loader({ search, ...context }) };
}
`;

const SEARCH_NOW = `// The /notes route's search (validateSearch). Links may leave fields out: status defaults to "all", page to 1.
export const STATUSES = ["all", "pinned", "archived"];

export function parseNotesSearch(raw) {
  const status = raw.status ?? "all";
  if (!STATUSES.includes(status)) throw new Error(\`Invalid search param status: \${status}\`);
  const page = raw.page === undefined ? 1 : Number(raw.page);
  if (!Number.isInteger(page) || page < 1) throw new Error(\`Invalid search param page: \${raw.page}\`);
  return { status, page };
}
`;

const ROUTE_NOW = `import { parseNotesSearch } from "./notes-search.mjs";

export const PAGE_SIZE = 2;

const FILTERS = {
  all: () => true,
  pinned: (n) => n.pinned && !n.archived,
  archived: (n) => n.archived,
};

// The /notes route. The loader returns the note ids on the requested page.
export const notesRoute = {
  validateSearch: parseNotesSearch,
  loader: ({ search, notes }) => {
    const list = notes.filter(FILTERS[search.status]);
    const from = (search.page - 1) * PAGE_SIZE;
    return { rows: list.slice(from, from + PAGE_SIZE).map((n) => n.id) };
  },
};
`;

const DEMO = `import { openRoute } from "../src/router.mjs";
import { notesRoute } from "../src/notes-route.mjs";

const notes = ${JSON.stringify(NOTES)};
for (const url of ["/notes?status=pinned", "/notes?status=starred", "/notes?status=starred&page=2"]) {
  console.log(url, JSON.stringify(openRoute(notesRoute, url, { notes })));
}
`;

const ISSUE = `# #52 Old links to a filter we dropped open an error page

We dropped the "starred" filter last month, but people still have bookmarks and shared links like
/notes?status=starred. Those open the route's error page instead of the notes. The documented defaults are
status=all and page=1; a link with a value we don't know should open on the default for that value and show the list,
keeping the parts of the link that are still fine. The search parser is ${SEARCH}; the route is ${ROUTE}.
\`node scripts/demo.mjs\` opens a few links and prints what each shows.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/router.mjs": ROUTER,
    [SEARCH]: SEARCH_NOW,
    [ROUTE]: ROUTE_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/52.md": ISSUE,
  }, "Notes route with a strict search parser");
  return { main };
}
