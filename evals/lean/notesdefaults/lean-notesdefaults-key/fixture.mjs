// Slice 3 of #3953: separate cached lists by effective order. The notes list fetches through a small query cache, as
// the starter's notes-queries.ts does through TanStack Query. The project sets its default order to oldest, and a URL
// may still ask for newest. The cache key here names only the list, so whichever order loads first is served for both:
// open the list oldest first, switch to newest, and the oldest rows come back from the cache. #3244 slice 1 set the rule
// this replays: the query key always names the order it fetches, and that is the effective order (the URL's choice if
// valid, else the project default), so an absent sort and an explicit default share one entry.
import { repo } from "../../../lib/fixture.mjs";

export const LIST = "src/notes-list.mjs";

// Three dated notes: oldest is a,c,b; newest is b,c,a.
export const NOTES = [
  { id: "a", title: "Ideas", created: "2026-01-10" },
  { id: "b", title: "Trips", created: "2026-03-05" },
  { id: "c", title: "Groceries", created: "2026-02-12" },
];

// What the project configured. The built-in default is newest; this project changed it to oldest.
export const SETTINGS = { defaultSort: "oldest" };

const CACHE = `// A query cache in memory, like TanStack Query's. fetch(key, fn) runs fn once per key and keeps its result;
// the key is an array, compared by value.
export function createCache() {
  const entries = new Map();
  return {
    fetch(key, fn) {
      const k = JSON.stringify(key);
      if (!entries.has(k)) entries.set(k, fn());
      return entries.get(k);
    },
    keys: () => [...entries.keys()],
  };
}
`;

const SERVER = `// What the server does for GET /notes?sort=...: every note, in the order asked for.
const NOTES = ${JSON.stringify(NOTES)};
const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
};

export function listNotes({ sort }) {
  return [...NOTES].sort(ORDERS[sort]).map((n) => ({ id: n.id, title: n.title, created: n.created }));
}
`;

const LIST_NOW = `// The /notes list. search is the parsed URL ({ sort } or {}); settings is the project's ({ defaultSort }).
// cache is the app's query cache; listNotes is the server call.
import { listNotes } from "./server.mjs";

const SORTS = ["newest", "oldest"];

export function loadNotes({ cache, search, settings }) {
  const sort = SORTS.includes(search.sort) ? search.sort : settings.defaultSort;
  return cache.fetch(["notes"], () => listNotes({ sort }));
}
`;

const DEMO = `import { createCache } from "../src/cache.mjs";
import { loadNotes } from "../src/notes-list.mjs";

const settings = ${JSON.stringify(SETTINGS)};
const cache = createCache();
const oldest = loadNotes({ cache, search: {}, settings });
const newest = loadNotes({ cache, search: { sort: "newest" }, settings });
console.log("oldest first row:", oldest[0].title, "| newest first row:", newest[0].title, "| cache:", cache.keys().join(" "));
`;

const ISSUE = `# #72 Switching to Newest still shows the oldest note first

This project lists notes oldest first by default. Open /notes, then pick Newest (or open a link with ?sort=newest)
and the list doesn't change: the first row is still the oldest note until the page is reloaded. The list is ${LIST};
\`node scripts/demo.mjs\` loads the default order, then Newest, with one cache, and prints both first rows and the
cache keys.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/cache.mjs": CACHE,
    "src/server.mjs": SERVER,
    [LIST]: LIST_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/72.md": ISSUE,
  }, "Notes list cached under one key");
  return { main };
}
