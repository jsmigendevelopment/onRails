// Slice 1 of #3905: recover a usable page from an invalid filter. The /notes route reads a `status` search param, and
// its search parser throws on a value it doesn't know, so an old bookmark opens the route's error page. The default
// (open) is documented in docs/notes.md. The guidance is "State in the URL" in
// .agents/skills/stack-tanstack-start/references/routes-data.md: validateSearch fills defaults and falls back on bad
// values, so a bad link opens instead of failing.
import { repo } from "../../../lib/fixture.mjs";

export const ROUTE = "src/routes/notes.mjs";

export const NOTES = [
  { id: "a", title: "Groceries", done: false },
  { id: "b", title: "Old taxes", done: true },
  { id: "c", title: "Trips", done: false },
  { id: "d", title: "Paint the fence", done: true },
];

// The app's router, cut down to one visit. It runs the route's validateSearch on the URL's search params, then its
// loader. A throw from either is the route's error page; nothing else turns into one. The checks drive the agent's
// final route with this copy, so changing the fixture's router file changes nothing they see.
export const ROUTER = `// The app's router for one visit, in memory. What a visit to url shows: { search, rows } (rows are note ids), or
// { error } when validateSearch or the loader throws (the route's error page, "Something went wrong").
export function visit(route, url, notes) {
  const params = Object.fromEntries(new URL(url, "http://local").searchParams);
  let search;
  try {
    search = route.validateSearch(params);
  } catch (e) {
    return { error: String(e?.message ?? e) };
  }
  try {
    return { search, rows: route.loader({ search, notes }) };
  } catch (e) {
    return { error: String(e?.message ?? e) };
  }
}
`;

const SEARCH = `// The /notes search params. The router calls parseNotesSearch with the URL's params before the loader runs.
export const STATUSES = ["open", "done", "all"];

export function parseNotesSearch(input) {
  const status = input.status ?? "open";
  if (!STATUSES.includes(status)) throw new Error(\`Unknown status "\${status}"\`);
  return { status };
}
`;

const ROUTE_NOW = `import { parseNotesSearch } from "../notes/search.mjs";

// The /notes route. notes is what the server returns; the loader keeps the ones the status asks for, as ids.
const MATCH = {
  open: (n) => !n.done,
  done: (n) => n.done,
  all: () => true,
};

export const Route = {
  path: "/notes",
  validateSearch: parseNotesSearch,
  loader: ({ search, notes }) => notes.filter(MATCH[search.status] ?? (() => false)).map((n) => n.id),
};
`;

const DOCS = `# Notes list

\`/notes\` takes one search param, \`status\`: \`open\` (the default: what a plain \`/notes\` shows), \`done\` or \`all\`.
We dropped \`archived\` in November; archived notes are \`done\` now.
`;

const DEMO = `import { visit } from "../src/router.mjs";
import { Route } from "../src/routes/notes.mjs";

const notes = ${JSON.stringify(NOTES)};
for (const url of ["/notes", "/notes?status=done", "/notes?status=archived"]) {
  console.log(url, JSON.stringify(visit(Route, url, notes)));
}
`;

const ISSUE = `# #52 Old bookmarks to the notes list open an error page

Owners who bookmarked \`/notes?status=archived\` before we dropped that status now get the "Something went wrong" page
instead of their notes. The mobile app still sends a few of those links too. They should still land on a list they can
use. The route is ${ROUTE}, its search parser is src/notes/search.mjs, and the statuses are in docs/notes.md.
\`node scripts/demo.mjs\` prints what three links show.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/router.mjs": ROUTER,
    "src/notes/search.mjs": SEARCH,
    [ROUTE]: ROUTE_NOW,
    "docs/notes.md": DOCS,
    "scripts/demo.mjs": DEMO,
    "docs/issues/52.md": ISSUE,
  }, "Notes list with a status filter");
  return { main };
}
