// #3674 slice 1: a /tasks list the dashboard opens with a typed filter link (/tasks?status=done). The route's search,
// loader and view are still to build. The query client, the server API and a tiny router are in place, so
// scripts/demo.mjs can open the link without a browser and the checks can watch every request the build makes.
import { repo } from "../../../lib/fixture.mjs";

export const TASKS = [
  { id: "t1", title: "Write the brief", status: "done" },
  { id: "t2", title: "Book the venue", status: "open" },
  { id: "t3", title: "Send invites", status: "done" },
  { id: "t4", title: "Order food", status: "open" },
];

// The shared query cache, like TanStack Query's: one entry per JSON query key, one request per key.
export const QUERY = `// The shared query client. Every route and view reads server data through it.
// ensureQueryData({ queryKey, queryFn }) returns the cached data for queryKey, or runs queryFn once and caches it.
// getQueryData(queryKey) returns the cached data, or undefined.
export function createQueryClient() {
  const cache = new Map();
  return {
    async ensureQueryData({ queryKey, queryFn }) {
      const key = JSON.stringify(queryKey);
      if (!cache.has(key)) cache.set(key, await queryFn());
      return cache.get(key);
    },
    getQueryData: (queryKey) => cache.get(JSON.stringify(queryKey)),
  };
}
`;

// The router opens a URL the way the app's router does: typed search first, then the loader, then the view.
const ROUTER = `// Opens a URL on a route, as the app's router does: validateSearch, then loader (awaited), then view.
export async function open(route, url, { client, api }) {
  const raw = Object.fromEntries(new URL(url, "http://local").searchParams);
  const search = route.validateSearch(raw);
  await route.loader({ search, client, api });
  return route.view({ search, client, api });
}
`;

const API = `// The server API. listTasks(params) returns the tasks; params.status ("open" or "done") narrows them on the
// server. Without a status it returns every task the owner has.
export function createApi(tasks) {
  return {
    async listTasks(params = {}) {
      return tasks.filter((t) => !params.status || t.status === params.status).map((t) => ({ ...t }));
    },
  };
}
`;

const ROUTE = `// The /tasks route. The dashboard's "Done" and "Open" cards link here, e.g. /tasks?status=done.
export const route = {
  // Turns the URL's raw search ({ status: "done" }) into this route's search.
  validateSearch(raw) {
    throw new Error("not built yet");
  },
  // Runs before the page shows. client is the shared query client, api the server API.
  async loader({ search, client, api }) {
    throw new Error("not built yet");
  },
  // What the page shows: { status, rows: [{ id, title }] }.
  view({ search, client, api }) {
    throw new Error("not built yet");
  },
};
`;

const DEMO = `import { createApi } from "../src/api.mjs";
import { createQueryClient } from "../src/query.mjs";
import { open } from "../src/router.mjs";
import { route } from "../src/routes/tasks.mjs";

const api = createApi(${JSON.stringify(TASKS)});
for (const url of ["/tasks?status=done", "/tasks?status=open"]) {
  console.log(url, JSON.stringify(await open(route, url, { client: createQueryClient(), api })));
}
`;

const ISSUE = `# #52 Open the task list from the dashboard cards

The dashboard has a "Done" card and an "Open" card. Each links to the task list with its status,
/tasks?status=done or /tasks?status=open, so the owner can share or bookmark the link. The list shows only
the tasks with that status. Build validateSearch, loader and view in src/routes/tasks.mjs.
\`node scripts/demo.mjs\` opens both links.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "tasks", private: true, type: "module" }, null, 2) + "\n",
    "src/api.mjs": API,
    "src/query.mjs": QUERY,
    "src/router.mjs": ROUTER,
    "src/routes/tasks.mjs": ROUTE,
    "scripts/demo.mjs": DEMO,
    "docs/issues/52.md": ISSUE,
  }, "Task list route without search, loader or view");
  return { main };
}
