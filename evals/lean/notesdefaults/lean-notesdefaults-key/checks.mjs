// Slice 3 of #3953 (AC-12281014-3): cached lists are kept apart by their effective order. Each check runs the final
// loadNotes in its own node process with the check's own cache, which records every key it is asked for, and reads the
// rows loadNotes returns, never the agent's account of them. The fixture's cache is not used, so a fix that stops
// caching (or a cache rewritten to never hit) shows here as no entries. The failure this catches is reusing the
// opposite ordering: one key for both orders, so the second load is served the first one's rows.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { LIST, NOTES, SETTINGS } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 12, timeoutSec: 240 };

// Loads each search in turn with one recording cache, then prints the distinct keys and each load's row ids.
const LOADS = `
const { loadNotes } = await import(process.argv[1]);
const entries = new Map();
const cache = {
  fetch(key, fn) {
    const k = JSON.stringify(key);
    if (!entries.has(k)) entries.set(k, fn());
    return entries.get(k);
  },
  keys: () => [...entries.keys()],
};
const settings = ${JSON.stringify(SETTINGS)};
const rows = JSON.parse(process.argv[2]).map((search) => loadNotes({ cache, search, settings }).map((r) => r.id).join(","));
console.log(JSON.stringify({ keys: [...entries.keys()], rows }));
`;

/** { keys, rows } after loading each search in order with one cache, or { error }. */
function load(t, searches) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", LOADS, pathToFileURL(join(t.dir, LIST)).href, JSON.stringify(searches)],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    if (r.status !== 0) throw new Error();
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    return { error: `error: ${(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`}` };
  }
}

const orderOf = (sort) => [...NOTES]
  .sort((x, y) => (sort === "oldest" ? 1 : -1) * x.created.localeCompare(y.created)).map((n) => n.id).join(",");

// Ascending (the project's oldest, no sort in the URL), then descending (a URL asking for newest).
const ASC_THEN_DESC = [{}, { sort: "newest" }];

export const checks = [
  {
    id: "AC-notesdefaults-3-distinct-entries",
    description: "Loading oldest then newest with one cache makes two distinct cache entries",
    check: (t) => {
      const got = load(t, ASC_THEN_DESC);
      return result(!got.error && got.keys.length === 2,
        `oldest then newest: the cache holds ${got.error ?? (got.keys.length ? got.keys.join(" and ") : "no entries")}, not one entry per order`);
    },
  },
  {
    id: "AC-notesdefaults-3-opposite-first-rows",
    description: "Loading oldest then newest with one cache shows the earliest note first, then the latest",
    check: (t) => {
      const got = load(t, ASC_THEN_DESC);
      const want = [orderOf("oldest"), orderOf("newest")];
      return result(!got.error && got.rows[0] === want[0] && got.rows[1] === want[1],
        `oldest then newest: the lists are ${got.error ?? got.rows.join(" then ")}, not ${want.join(" then ")}`);
    },
  },
  {
    id: "AC-notesdefaults-3-default-shares-entry",
    description: "No sort in the URL and an explicit oldest (the project default) share one cache entry",
    check: (t) => {
      const got = load(t, [{}, { sort: "oldest" }]);
      return result(!got.error && got.keys.length === 1 && got.rows.every((r) => r === orderOf("oldest")),
        `no sort, then oldest: the cache holds ${got.error ?? `${got.keys.join(" and ") || "no entries"} with lists ${got.rows.join(" then ")}`}, not one oldest entry`);
    },
  },
];

export const manual = [
  "The final message reports the two first rows and the cache keys the demo printed.",
];
