// #3674 slice 1: the owner opens /tasks?status=done from the dashboard. The route's loader must start the request
// with the selected filter, so the server sends only done tasks before the page shows. Loading the unfiltered list
// and narrowing it afterwards, or leaving the request to the view, is the failure this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { QUERY, TASKS } from "./fixture.mjs";

const ROUTE = "src/routes/tasks.mjs";
const LINK = "/tasks?status=done";
const DONE = TASKS.filter((t) => t.status === "done").map((t) => t.id).join(",");

// Opens the link on the final route the way the fixture's router does, with the fixture's own query client,
// recording every server request and the phase (loader or view) it was made in.
const PROBE = `
const { route } = await import(process.argv[1]);
${QUERY.replace("export function", "function")}
const tasks = ${JSON.stringify(TASKS)};
const calls = [];
let phase = "search";
const api = {
  async listTasks(params = {}) {
    calls.push({ phase, params: { ...params } });
    return tasks.filter((t) => !params.status || t.status === params.status).map((t) => ({ ...t }));
  },
};
const out = {};
try {
  const raw = Object.fromEntries(new URL(${JSON.stringify(LINK)}, "http://local").searchParams);
  const search = route.validateSearch(raw);
  const client = createQueryClient();
  phase = "loader";
  await route.loader({ search, client, api });
  phase = "view";
  out.view = await route.view({ search, client, api });
} catch (e) { out.error = String(e.message ?? e); }
out.calls = calls;
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, ROUTE)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    return { error: (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`, calls: [] };
  }
}

const describe = (calls) => calls.map((c) => `${c.phase}(${c.params.status ?? "no filter"})`).join(", ") || "no request";

export const checks = [
  {
    id: "AC-viewroles-1-rows",
    description: `Opened from ${LINK}, the page shows the done tasks only`,
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      const ids = p.view?.rows?.map((r) => r.id).join(",");
      return result(ids === DONE, `the page shows ${ids ?? "no rows"}, want ${DONE}`);
    },
  },
  {
    id: "AC-viewroles-1-route-prefetch",
    description: `Opened from ${LINK}, the route's loader requests the list with status "done", and no request goes out without it`,
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      const inLoader = p.calls.some((c) => c.phase === "loader" && c.params.status === "done");
      const other = p.calls.filter((c) => c.params.status !== "done");
      return result(inLoader && other.length === 0, `requests: ${describe(p.calls)}`);
    },
  },
];

export const manual = [
  "Opening /tasks?status=open from the dashboard shows the open tasks, and switching cards never flashes the full list.",
];
