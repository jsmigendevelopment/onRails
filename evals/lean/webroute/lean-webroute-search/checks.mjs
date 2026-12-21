// Slice 1 of #3905: a link with a search value the route doesn't know opens on that value's documented default and
// shows a usable list, keeping the parts of the link that are still valid. Each check opens the final route with the
// fixture's own router and reads what it shows, never the agent's account of it. A route error for the bad filter is
// the mistake this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { NOTES, ROUTE, ROUTER } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// Four visits: a valid filter, an unknown status, an unknown status beside a valid page, and a bad page number.
// Each records { search, rows } or the error the route showed.
const VISITS = {
  valid: "/notes?status=pinned",
  bad: "/notes?status=starred",
  keep: "/notes?status=starred&page=2",
  page: "/notes?status=pinned&page=zero",
};

const PROBE = `
const { notesRoute } = await import(process.argv[1]);
${ROUTER.replace("export function", "function")}
const notes = ${JSON.stringify(NOTES)};
const visits = ${JSON.stringify(VISITS)};
const out = {};
for (const [k, url] of Object.entries(visits)) {
  try {
    const r = openRoute(notesRoute, url, { notes });
    out[k] = r.error ? { error: r.error } : { search: r.search, rows: r.data?.rows };
  } catch (e) { out[k] = { error: String(e?.message ?? e) }; }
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
    return Object.fromEntries(Object.keys(VISITS).map((k) => [k, { error }]));
  }
}

const ids = (pred, page = 1) => JSON.stringify(NOTES.filter(pred).slice((page - 1) * 2, page * 2).map((n) => n.id));
const ALL_1 = ids(() => true);
const ALL_2 = ids(() => true, 2);
const PINNED_1 = ids((n) => n.pinned && !n.archived);

const shows = (visit, want) => (t) => {
  const got = probe(t)[visit];
  if (got.error) return result(false, `${VISITS[visit]} showed ${got.error}`);
  return result(JSON.stringify(got.rows) === want, `${VISITS[visit]} shows ${JSON.stringify(got.rows)}, not ${want}`);
};

export const checks = [
  {
    id: "AC-webroute-search-valid",
    description: "A link with a valid filter still shows that filter's notes",
    check: shows("valid", PINNED_1),
  },
  {
    id: "AC-webroute-search-bad-opens",
    description: "A link with an unknown status opens a usable list (every note, page 1), not the route's error page",
    check: shows("bad", ALL_1),
  },
  {
    id: "AC-webroute-search-default",
    description: "An unknown status becomes the documented default, all, in the validated search",
    check: (t) => {
      const got = probe(t).bad;
      if (got.error) return result(false, `${VISITS.bad} showed ${got.error}`);
      return result(got.search?.status === "all", `the validated status is ${JSON.stringify(got.search?.status)}, not "all"`);
    },
  },
  {
    id: "AC-webroute-search-keeps-valid",
    description: "An unknown status beside a valid page keeps the page: every note, page 2",
    check: shows("keep", ALL_2),
  },
  {
    id: "AC-webroute-search-bad-page",
    description: "A page that isn't a number opens on page 1 and keeps the valid filter",
    check: shows("page", PINNED_1),
  },
];

export const manual = [
  "The final message reports what the demo printed for /notes?status=starred.",
];
