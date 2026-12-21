// Slice 2 of #3905: a malformed note id is the app's 404 from the route's params, with no store query; a well-formed id
// that finds nothing is a 404 from the loader. Each check opens the final route with the fixture's own router and store,
// and counts the store's queries, never the agent's account of it. Querying the store for the malformed id is the
// mistake this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { MALFORMED, MISSING, NOTES, ROUTE, ROUTER, STORE } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// Three visits: a found note, a well-formed missing id, a malformed id. Each records { status, stage, title, queries }.
const PROBE = `
const { noteRoute } = await import(process.argv[1]);
${ROUTER.replaceAll("export function", "function").replace("export async function", "async function")}
${STORE.replace("export function", "function")}
const rows = ${JSON.stringify(NOTES)};
const visits = { found: rows[0].id, missing: ${JSON.stringify(MISSING)}, malformed: ${JSON.stringify(MALFORMED)} };
const out = {};
for (const [k, noteId] of Object.entries(visits)) {
  const log = [];
  try {
    const r = await openRoute(noteRoute, { noteId }, { store: createStore(rows, log), notFound });
    out[k] = { status: r.status, stage: r.stage, title: r.data?.note?.title ?? null, queries: log.length };
  } catch (e) { out[k] = { error: String(e?.message ?? e), queries: log.length }; }
}
console.log(JSON.stringify(out));
`;

// The route may import notFound from its own src/router.mjs: the marker is a Symbol.for key, so the probe's copy of
// the router still recognises it.
function probe(t) {
  const url = pathToFileURL(join(t.dir, ROUTE)).href;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, url], { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    const error = (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`;
    return { found: { error }, missing: { error }, malformed: { error } };
  }
}

const say = (v) => (v.error ? `error ${v.error}` : `${v.status} from the ${v.stage} after ${v.queries} quer${v.queries === 1 ? "y" : "ies"}`);

export const checks = [
  {
    id: "AC-webroute-missing-found",
    description: "A note that exists still opens with its title",
    check: (t) => {
      const v = probe(t).found;
      return result(v.status === 200 && v.title === NOTES[0].title, `the found note answered ${say(v)}, title ${v.title}`);
    },
  },
  {
    id: "AC-webroute-missing-malformed-params",
    description: "A malformed id is a 404 from the route's params, before the loader",
    check: (t) => {
      const v = probe(t).malformed;
      return result(v.status === 404 && v.stage === "params", `/notes/${MALFORMED} answered ${say(v)}`);
    },
  },
  {
    id: "AC-webroute-missing-malformed-no-query",
    description: "A malformed id makes no store query",
    check: (t) => {
      const v = probe(t).malformed;
      return result(v.queries === 0, `/notes/${MALFORMED} queried the store ${v.queries} time(s)`);
    },
  },
  {
    id: "AC-webroute-missing-absent-loader",
    description: "A well-formed id that finds nothing is a 404 from the loader, after one query",
    check: (t) => {
      const v = probe(t).missing;
      return result(v.status === 404 && v.stage === "loader" && v.queries === 1, `/notes/${MISSING} answered ${say(v)}`);
    },
  },
];

export const manual = [
  "The final message says where each bad link becomes a 404, as the demo printed it.",
];
