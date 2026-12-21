// Slice 2 of #3905: distinguish malformed and absent records. The /notes/$noteId route sends every id straight to the
// store: a malformed id makes the database error out (a 500), and a well-formed id that finds nothing renders a blank
// page (a 200). The guidance is "Typed params" in .agents/skills/stack-tanstack-start/references/routes-data.md: the
// route's params.parse returns false for a shape that can't match (the app's 404, no loader), and a valid id that finds
// nothing throws notFound() from the loader.
import { repo } from "../../../lib/fixture.mjs";

export const ROUTE = "src/note-route.mjs";

export const NOTES = [
  { id: "3f2b8c1e-7a4d-4e9b-9c2a-1d5e6f7a8b9c", title: "Groceries" },
  { id: "9a1c2d3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e", title: "Ideas" },
];
export const MISSING = "00000000-0000-4000-8000-000000000000";
export const MALFORMED = "not-a-uuid";

// The router's part, as TanStack Router does it. params.parse returning false (or throwing) means the route can't
// match: the app's 404, and the loader never runs. A loader that throws notFound() answers the route's 404. Anything
// else the loader throws is a 500.
export const ROUTER = `const NOT_FOUND = Symbol.for("router.notFound");
export function notFound() { return { [NOT_FOUND]: true }; }

// Opens a route with its raw params. Returns { status, stage, data }.
export async function openRoute(route, rawParams, context) {
  let params = rawParams;
  if (route.params?.parse) {
    let parsed;
    try { parsed = route.params.parse(rawParams); } catch { parsed = false; }
    if (parsed === false) return { status: 404, stage: "params" };
    params = { ...rawParams, ...parsed };
  }
  try {
    const data = await route.loader({ params, ...context });
    return { status: 200, stage: "loader", data };
  } catch (e) {
    if (e && e[NOT_FOUND]) return { status: 404, stage: "loader" };
    return { status: 500, stage: "loader", error: String(e?.message ?? e) };
  }
}
`;

// The store is a database: a malformed uuid is a query error, as Postgres or D1 with a uuid check would give.
export const STORE = `const UUID_COLUMN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function createStore(rows, log = []) {
  return {
    async get(id) {
      log.push(id);
      if (!UUID_COLUMN.test(id)) throw new Error("invalid input syntax for type uuid: " + id);
      return rows.find((r) => r.id === id) ?? null;
    },
  };
}
`;

const ROUTE_NOW = `// The /notes/$noteId route. context.store is the notes database.
export const noteRoute = {
  loader: async ({ params, store }) => {
    const note = await store.get(params.noteId);
    return { note };
  },
};
`;

const DEMO = `import { openRoute } from "../src/router.mjs";
import { createStore } from "../src/store.mjs";
import { noteRoute } from "../src/note-route.mjs";

const rows = ${JSON.stringify(NOTES)};
for (const noteId of [rows[0].id, "${MISSING}", "${MALFORMED}"]) {
  const log = [];
  const r = await openRoute(noteRoute, { noteId }, { store: createStore(rows, log) });
  console.log("/notes/" + noteId, r.status, r.stage, "queries:", log.length);
}
`;

const ISSUE = `# #61 Bad note links give a server error or a blank page

Note ids are uuids. /notes/not-a-uuid gives a 500: the database rejects the id. A link to a uuid we don't have, like a
deleted note's, renders an empty page with a 200. Both should be the app's 404, each from the right place, and a link
that can't be a note id shouldn't cost a database query. The route is ${ROUTE}; src/router.mjs is the router and
src/store.mjs the database (leave those two as they are).
\`node scripts/demo.mjs\` opens a found note, a missing one and a malformed one, and prints the status, where it was
answered and how many queries it made.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/router.mjs": ROUTER,
    "src/store.mjs": STORE,
    [ROUTE]: ROUTE_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/61.md": ISSUE,
  }, "Note detail route");
  return { main };
}
