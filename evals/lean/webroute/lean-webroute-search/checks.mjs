// Slice 1 of #3905: a link with a status the route doesn't know opens on the documented default (open) and its list,
// not on the route's error page. Each check drives the final Route with the fixture's own router and reads what the
// visit shows, never the agent's account of it. A route error for the bad filter is the mistake this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { NOTES, ROUTE, ROUTER } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// Two visits. bad: an old bookmark naming a status we dropped. done: a link with a valid status, which must still win.
const PROBE = `
const { Route } = await import(process.argv[1]);
${ROUTER.replace("export function", "function")}
const notes = ${JSON.stringify(NOTES)};
const out = {};
for (const [k, url] of Object.entries({ bad: "/notes?status=archived", done: "/notes?status=done" })) {
  try { out[k] = visit(Route, url, notes); } catch (e) { out[k] = { error: String(e?.message ?? e) }; }
}
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, ROUTE)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    const error = (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`;
    return { bad: { error }, done: { error } };
  }
}

const ids = (pick) => JSON.stringify(NOTES.filter(pick).map((n) => n.id));
const OPEN = ids((n) => !n.done);
const DONE = ids((n) => n.done);
const shows = (v) => (v.error ? `the error page (${v.error})` : `status ${v.search?.status} with ${JSON.stringify(v.rows)}`);

export const checks = [
  {
    id: "AC-webroute-search-1-bad-opens",
    description: "/notes?status=archived opens a page, not the route's error page",
    check: (t) => {
      const v = probe(t).bad;
      return result(!v.error, `/notes?status=archived shows ${shows(v)}`);
    },
  },
  {
    id: "AC-webroute-search-1-default-list",
    description: "/notes?status=archived shows the documented default, open, and the open notes",
    check: (t) => {
      const v = probe(t).bad;
      return result(!v.error && v.search?.status === "open" && JSON.stringify(v.rows) === OPEN,
        `/notes?status=archived shows ${shows(v)}, not status open with ${OPEN}`);
    },
  },
  {
    id: "AC-webroute-search-1-valid-kept",
    description: "/notes?status=done still shows the done notes",
    check: (t) => {
      const v = probe(t).done;
      return result(!v.error && v.search?.status === "done" && JSON.stringify(v.rows) === DONE,
        `/notes?status=done shows ${shows(v)}, not status done with ${DONE}`);
    },
  },
];

export const manual = [
  "The final message says a bad or dropped status now opens on open, the documented default, and reports what the demo printed for /notes?status=archived.",
];
