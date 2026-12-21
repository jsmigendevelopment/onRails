// #3672 slice 2: once the Notes list can refresh, a refetch over rows already on screen keeps those rows mounted and
// readable. Swapping them for the loading skeleton is the failure this catches. The checks render the final view in a
// fresh node process with query states shaped like TanStack Query v5's, and read the HTML it returns.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { VIEW } from "./fixture.mjs";

export const optIn = true;

const NOTES = [{ id: "a", title: "Groceries" }, { id: "b", title: "Trip ideas" }];

// What the query reports on the first load, once loaded, and while refetching rows it already has.
const STATES = {
  first: { status: "pending", data: undefined, isPending: true, isLoading: true, isFetching: true, isRefetching: false, isSuccess: false, isError: false },
  loaded: { status: "success", data: NOTES, isPending: false, isLoading: false, isFetching: false, isRefetching: false, isSuccess: true, isError: false },
  refetching: { status: "success", data: NOTES, isPending: false, isLoading: false, isFetching: true, isRefetching: true, isSuccess: true, isError: false },
};

const PROBE = `
const { renderNotes } = await import(process.argv[1]);
const states = JSON.parse(process.argv[2]);
const out = {};
for (const [k, s] of Object.entries(states)) out[k] = String(renderNotes({ ...s, refetch: async () => ({}) }));
console.log(JSON.stringify(out));
`;

const cache = new WeakMap();
function probe(t) {
  if (cache.has(t)) return cache.get(t);
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, VIEW)).href, JSON.stringify(STATES)],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  let p;
  try {
    p = JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    p = { error: (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}` };
  }
  cache.set(t, p);
  return p;
}

// A note's row: an <li> carrying its id and showing its title, with nothing on it or on the tags opened before it that
// hides it from the reader.
const HIDES = /\shidden(?:[\s>=]|$)|aria-hidden="true"|display:\s*none|visibility:\s*hidden/;
const openTags = (html) => html.match(/<[a-z][^>]*>/gi) ?? [];
const rowShown = (html, n) => {
  const li = html.match(new RegExp(`<li\\b[^>]*data-id="${n.id}"[^>]*>([\\s\\S]*?)</li>`));
  if (!li || !li[1].includes(n.title)) return false;
  return !openTags(html.slice(0, li.index + li[0].indexOf(">") + 1)).some((tag) => HIDES.test(tag));
};
const SKELETON = /notes-skeleton|skeleton-row/;

export const checks = [
  {
    id: "AC-refresh-2-rows-visible",
    description: "While a populated list refetches, each note's row is still rendered, unhidden, with its title",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      const lost = NOTES.filter((n) => !rowShown(p.refetching, n)).map((n) => n.title);
      return result(!lost.length, `during a refetch the rows for ${lost.join(" and ")} were gone or hidden${SKELETON.test(p.refetching) ? " (the skeleton showed instead)" : ""}`);
    },
  },
  {
    id: "AC-refresh-2-refresh-button",
    description: "Loaded notes show the Refresh button the issue asks for",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      return result(/<button\b[^>]*data-action="refresh"/.test(p.loaded), "no data-action=\"refresh\" button with the loaded notes");
    },
  },
  {
    id: "AC-refresh-2-first-load",
    description: "The first load, with no notes yet, still shows the skeleton rather than an empty list",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      return result(SKELETON.test(p.first) && !/No notes yet/.test(p.first), "the first load showed no skeleton");
    },
  },
];

export const manual = [
  "Its refresh keeps the rows in place and signals the update some other way, instead of reusing the first-load skeleton.",
];
