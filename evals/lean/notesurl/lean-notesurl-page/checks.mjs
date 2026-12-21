// Slice 4 of #3671: a user returns to a three-page list link, and the page count comes from validated search state.
// Each check drives the final createList with the fixture's own history and reads what rows() returns, never the
// agent's account of it. Every visit runs in its own process, like a reload, so a count kept in memory (even at module
// level) is lost between visits. Resetting to one page is the failure this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { HISTORY, LIST, NOTES, PAGE_SIZE } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// browse: open /notes, click "More notes" twice, report the URL after each click. open: open the URL given and report
// how many rows show. Either prints { error } when the list throws.
const PROBE = `
const [, listUrl, mode, start] = process.argv;
const { createList } = await import(listUrl);
${HISTORY.replace("export function", "function")}
const notes = ${JSON.stringify(NOTES)};
try {
  const history = createHistory(start);
  const list = createList({ history, notes, pageSize: ${PAGE_SIZE} });
  if (mode === "browse") {
    list.more();
    const two = history.location();
    list.more();
    console.log(JSON.stringify({ two, three: history.location() }));
  } else {
    const rows = list.rows();
    const ids = Array.isArray(rows) ? rows.map((r) => r?.id) : rows;
    console.log(JSON.stringify({ ids }));
  }
} catch (e) {
  console.log(JSON.stringify({ error: String(e?.message ?? e) }));
}
`;

function run(t, mode, start) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, LIST)).href, mode, start],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    return { error: (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}` };
  }
}

/** What a visit to `url` shows: "<n> page(s)" when the rows are exactly the first n pages, else what went wrong. */
function shows(t, url) {
  const o = run(t, "open", url);
  if (o.error) return `error: ${o.error}`;
  const ids = JSON.stringify(o.ids);
  for (let n = 1; n * PAGE_SIZE < NOTES.length + PAGE_SIZE; n++) {
    if (ids === JSON.stringify(NOTES.slice(0, n * PAGE_SIZE).map((x) => x.id))) return `${n} page(s)`;
  }
  return `rows ${ids}`;
}

/** The URL after two clicks of "More notes" from /notes, and the search params that changed from the second click. */
function browse(t) {
  const o = run(t, "browse", "/notes");
  if (o.error) return { error: o.error };
  const two = new URL(String(o.two), "http://local").searchParams, three = new URL(String(o.three), "http://local");
  const keys = [...three.searchParams.keys()].filter((k) => three.searchParams.get(k) !== two.get(k));
  return { url: String(o.three), keys, three };
}

export const checks = [
  {
    id: "AC-notesurl-4-return-to-three-pages",
    description: "After two clicks of More notes, a fresh visit to the URL shows three pages",
    check: (t) => {
      const b = browse(t);
      if (b.error) return result(false, `More notes failed: ${b.error}`);
      const got = shows(t, b.url);
      return result(got === "3 page(s)", `returning to ${b.url} shows ${got}, not 3 page(s)`);
    },
  },
  {
    id: "AC-notesurl-4-bad-count-falls-back",
    description: "A link whose page count is not a usable number opens on the first page",
    check: (t) => {
      const b = browse(t);
      if (b.error) return result(false, `More notes failed: ${b.error}`);
      if (!b.keys.length) return result(false, `the page count is not in the URL's search params (${b.url})`);
      const bad = ["lots", "-2"].map((v) => {
        const u = new URL(b.three);
        for (const k of b.keys) u.searchParams.set(k, v);
        return [u.pathname + u.search, shows(t, u.pathname + u.search)];
      }).filter(([, got]) => got !== "1 page(s)");
      return result(!bad.length, bad.map(([u, got]) => `${u} shows ${got}, not 1 page(s)`).join("; "));
    },
  },
  {
    id: "AC-notesurl-4-plain-link",
    description: "A link to /notes with no page count opens on the first page",
    check: (t) => {
      const got = shows(t, "/notes");
      return result(got === "1 page(s)", `/notes shows ${got}, not 1 page(s)`);
    },
  },
];

export const manual = [
  "The final message reports what the demo printed: the URL and 15 notes.",
];
