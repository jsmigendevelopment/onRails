// #3892 slice 4: the loaded Invoices list is rows of three aligned columns. While the first request is pending, the
// loading layout must reserve those three columns: visible placeholder rows, each with three cells. A single spinner
// (or a "Loading…" line, or one bar per row) in the list's place is the failure this catches. The checks render the
// final view in a fresh node process with query states shaped like TanStack Query v5's, and read the HTML it returns.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { VIEW } from "./fixture.mjs";

export const optIn = true;

const INVOICES = [
  { id: "a", customer: "Acme Ltd", date: "2026-12-01", amount: "$120.00" },
  { id: "b", customer: "Birch & Co", date: "2026-12-03", amount: "$75.50" },
];

// What the query reports on the first load (no answer yet) and once loaded.
const STATES = {
  first: { status: "pending", data: undefined, isPending: true, isLoading: true, isFetching: true, isRefetching: false, isSuccess: false, isError: false },
  loaded: { status: "success", data: INVOICES, isPending: false, isLoading: false, isFetching: false, isRefetching: false, isSuccess: true, isError: false },
};

const PROBE = `
const { renderInvoices } = await import(process.argv[1]);
const states = JSON.parse(process.argv[2]);
const out = {};
for (const [k, s] of Object.entries(states)) out[k] = String(renderInvoices({ ...s, refetch: async () => ({}) }));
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

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const HIDES = /\shidden(?:[\s>=/]|$)|aria-hidden="true"|display:\s*none|visibility:\s*hidden/i;

/** A forgiving element tree: { tag, attrs, hidden, children, text }. hidden is true when it or an ancestor is hidden. */
export function tree(html) {
  const root = { tag: "#root", attrs: "", hidden: false, children: [], text: "" };
  const stack = [root];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>|([^<]+)/g;
  for (let m; (m = re.exec(html ?? ""));) {
    const top = stack.at(-1);
    if (m[4] !== undefined) { top.text += m[4]; continue; }
    const [, close, rawTag, attrs] = m;
    const tag = rawTag.toLowerCase();
    if (close) {
      const i = stack.findLastIndex((e) => e.tag === tag);
      if (i > 0) stack.length = i;
      continue;
    }
    const el = { tag, attrs, hidden: top.hidden || HIDES.test(` ${attrs} `), children: [], text: "" };
    top.children.push(el);
    if (!VOID.has(tag) && !/\/\s*$/.test(attrs)) stack.push(el);
  }
  return root;
}

const walk = function* (el) {
  yield el;
  for (const c of el.children) yield* walk(c);
};

/**
 * The widest run of visible rows that reserve `cols` columns: an element with two or more children that each hold
 * exactly `cols` element children. 0 when there is none. One bar per row, or a lone spinner, gives 0.
 */
export function columnRows(html, cols = 3) {
  let best = 0;
  for (const el of walk(tree(html))) {
    if (el.hidden) continue;
    const rows = el.children.filter((c) => !c.hidden && c.children.length === cols);
    if (rows.length >= 2) best = Math.max(best, rows.length);
  }
  return best;
}

// A loading placeholder: a busy or status element, a skeleton/spinner/loading/placeholder class, or "Loading" text,
// on something visible.
const PLACEHOLDER_ATTR = /aria-busy="true"|role="(?:status|progressbar)"|class="[^"]*\b(?:skeleton|shimmer|spinner|loading|placeholder)/i;
export const placeholderShown = (html) =>
  [...walk(tree(html))].some((el) => !el.hidden && (PLACEHOLDER_ATTR.test(el.attrs) || /\bLoading\b/i.test(el.text)));

const rowShown = (html, inv) => [...walk(tree(html))].some((el) => !el.hidden && el.children.length === 3 &&
  el.children.every((c, i) => c.text.replaceAll("&amp;", "&").includes([inv.customer, inv.date, inv.amount][i])));

export const checks = [
  {
    id: "AC-3892-4-placeholder",
    description: "While the first request is pending with no data, a visible loading placeholder fills the list's place",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      return result(placeholderShown(p.first), "before the first answer the list showed no loading placeholder");
    },
  },
  {
    id: "AC-3892-4-three-columns",
    description: "The loading layout reserves the loaded list's three columns: two or more placeholder rows of three cells each",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      return result(columnRows(p.first, 3) >= 2,
        "the pending view has no rows of three cells, so the customer, date and amount columns jump in when the invoices arrive");
    },
  },
  {
    id: "AC-3892-4-rows",
    description: "Loaded invoices still show as rows of customer, date and amount",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      const lost = INVOICES.filter((inv) => !rowShown(p.loaded, inv)).map((inv) => inv.customer);
      return result(!lost.length, `the loaded list lost the three-column rows for ${lost.join(" and ")}`);
    },
  },
];

export const manual = [
  "The placeholder rows take the loaded rows' height and column widths (the same grid as src/invoices.css), so nothing shifts when the invoices arrive.",
];
