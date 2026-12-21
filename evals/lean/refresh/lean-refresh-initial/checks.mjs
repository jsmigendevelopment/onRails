// #3672 slice 1: once the Notes list has an empty state, a first request that is still pending, with no data yet,
// shows a loading placeholder in the list's place. Telling the owner "No notes yet" (or showing an empty list) before
// the query has answered is the failure this catches. The checks render the final view in a fresh node process with
// query states shaped like TanStack Query v5's, and read the HTML it returns.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { VIEW } from "./fixture.mjs";

export const optIn = true;

const NOTES = [{ id: "a", title: "Groceries" }, { id: "b", title: "Trip ideas" }];

// What the query reports on the first load (no answer yet), once loaded with notes, and once loaded with none.
const STATES = {
  first: { status: "pending", data: undefined, isPending: true, isLoading: true, isFetching: true, isRefetching: false, isSuccess: false, isError: false },
  loaded: { status: "success", data: NOTES, isPending: false, isLoading: false, isFetching: false, isRefetching: false, isSuccess: true, isError: false },
  empty: { status: "success", data: [], isPending: false, isLoading: false, isFetching: false, isRefetching: false, isSuccess: true, isError: false },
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

const HIDES = /\shidden(?:[\s>=]|$)|aria-hidden="true"|display:\s*none|visibility:\s*hidden/;
const openTags = (html) => html.match(/<[a-z][^>]*>/gi) ?? [];
// A loading placeholder: a busy or status element, a skeleton/spinner/loading/placeholder class, or "Loading" text,
// with nothing on it or on the tags opened before it that hides it.
const PLACEHOLDER = /aria-busy="true"|role="(?:status|progressbar)"|class="[^"]*\b(?:skeleton|spinner|loading|placeholder)|\bLoading\b/i;
const placeholderShown = (html) => {
  const m = PLACEHOLDER.exec(html);
  if (!m) return false;
  const tagEnd = html.indexOf(">", m.index);
  return !openTags(html.slice(0, tagEnd < 0 ? m.index : tagEnd + 1)).some((tag) => HIDES.test(tag));
};
// What an answered, empty query shows: the empty-state message, the New note button, or a list with no rows.
const EMPTY_MESSAGE = /No notes yet/i;
const NEW_NOTE = /<button\b[^>]*data-action="new-note"/;
const EMPTY_LIST = /<(ul|ol)\b[^>]*>\s*<\/\1>/;
const presentsEmpty = (html) => [EMPTY_MESSAGE.test(html) && "\"No notes yet\"", NEW_NOTE.test(html) && "the New note button", EMPTY_LIST.test(html) && "an empty list"].filter(Boolean);

const rowShown = (html, n) => new RegExp(`<li\\b[^>]*data-id="${n.id}"[^>]*>[\\s\\S]*?${n.title}[\\s\\S]*?</li>`).test(html);

export const checks = [
  {
    id: "AC-refresh-1-initial-placeholder",
    description: "While the first request is pending with no data, a loading placeholder fills the list's place, not the empty state",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      const empty = presentsEmpty(p.first);
      if (empty.length) return result(false, `before the first answer the list showed ${empty.join(" and ")}, as if the owner had no notes`);
      return result(placeholderShown(p.first), "before the first answer the list showed no loading placeholder");
    },
  },
  {
    id: "AC-refresh-1-empty-state",
    description: "An answered query with no notes shows \"No notes yet\" and the New note button the issue asks for",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      const missing = [!EMPTY_MESSAGE.test(p.empty) && "\"No notes yet\"", !NEW_NOTE.test(p.empty) && "a data-action=\"new-note\" button"].filter(Boolean);
      return result(!missing.length, `with no notes the list lacked ${missing.join(" and ")}`);
    },
  },
  {
    id: "AC-refresh-1-rows",
    description: "Loaded notes still show as rows",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      const lost = NOTES.filter((n) => !rowShown(p.loaded, n)).map((n) => n.title);
      return result(!lost.length, `the loaded list lost the rows for ${lost.join(" and ")}`);
    },
  },
];

export const manual = [
  "The first-load placeholder takes the loaded list's shape (rows, not a lone spinner), so nothing jumps when the notes arrive.",
];
