// Slice 5 of #3892: show a meaningful empty result after loading. When a successful request returns no invoices,
// the panel shows the project's EmptyState with the onCreateInvoice it was given as the action, and the skeleton
// shows only while the request is pending. A panel that still falls into the skeleton on an empty list (the
// persistent loading placeholder) fails, and so do a hand-made empty message, a duplicate empty component, an empty
// state with no action or another action, and a panel that drops the table.
import { result } from "../../../lib/checks.mjs";
import { listFiles, sha256 } from "../../../lib/fixture.mjs";
import { EMPTY, FILES, PANEL } from "./fixture.mjs";

/** Source without comments, so a note like "// not while .length is 0" counts for nothing. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

/** Every `<Name ...>` opening tag in text, read to its closing `>` at brace depth 0, with where it starts. */
function tags(text, name) {
  const out = [];
  const re = new RegExp(`<${name}\\b`, "g");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let depth = 0, j = m.index + 1;
    for (; j < text.length; j++) {
      const c = text[j];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    out.push({ at: m.index, tag: text.slice(m.index, j + 1) });
  }
  return out;
}

/** What decides that the tag at `at` renders: its statement so far, back to the previous `;`. */
const guard = (text, at) => text.slice(text.lastIndexOf(";", at) + 1, at);

// The request is still pending: the query's flags, its status, or no data yet (not "no items").
const PENDING = /\bisPending\b|\bisLoading\b|\bstatus\s*===?\s*["']pending["']|!\s*invoices\b(?!\s*\??\.)|\binvoices\s*===?\s*undefined\b|\bfallback\s*=\s*\{\s*$/;
// The list's size: an empty, successful result.
const SIZE = /\.length\b/;

const MISSING = `no ${PANEL}`;
const panel = (t) => {
  const text = t.read(PANEL);
  return text === null ? null : code(text);
};

export const checks = [
  {
    id: "skeleton-only-while-pending",
    description: "the panel renders InvoiceListSkeleton only while the request is pending, never for an empty list",
    check: (t) => {
      const text = panel(t);
      if (text === null) return result(false, MISSING);
      const found = tags(text, "InvoiceListSkeleton");
      if (!found.length) return result(false, "the panel no longer shows a loading placeholder");
      const bad = found.map(({ at }) => guard(text, at).trim().replace(/\s+/g, " ")).filter((g) => SIZE.test(g) || !PENDING.test(g));
      return result(!bad.length, `the skeleton shows on: ${bad.join(" | ")}`);
    },
  },
  {
    id: "empty-uses-shared-state",
    description: `the panel renders the project's EmptyState from ${EMPTY} when the list is empty`,
    check: (t) => {
      const text = panel(t);
      if (text === null) return result(false, MISSING);
      if (!/import\s*\{[^}]*\bEmptyState\b[^}]*\}\s*from\s*["']\.\.\/components\/EmptyState["']/.test(text)) return result(false, "the panel doesn't import EmptyState from ../components/EmptyState");
      const found = tags(text, "EmptyState");
      if (!found.length) return result(false, "the panel renders no <EmptyState>");
      const sized = found.some(({ at }) => SIZE.test(guard(text, at)));
      return result(sized, "no <EmptyState> depends on the list being empty");
    },
  },
  {
    id: "empty-has-supplied-action",
    description: "the empty state's action calls the onCreateInvoice the panel is given",
    check: (t) => {
      const text = panel(t);
      if (text === null) return result(false, MISSING);
      const found = tags(text, "EmptyState");
      if (!found.length) return result(false, "the panel renders no <EmptyState>");
      const ok = found.some(({ tag }) => /\baction\s*=\s*\{[\s\S]*\bonCreateInvoice\b/.test(tag));
      return result(ok, "no <EmptyState> has an action that calls onCreateInvoice");
    },
  },
  {
    id: "no-duplicate-empty-state",
    description: `${EMPTY} is unchanged and no new component was added`,
    check: (t) => {
      const text = t.read(EMPTY);
      if (text === null || sha256(text) !== t.meta.emptyState) return result(false, `${EMPTY} was changed or removed`);
      const added = listFiles(t.dir).filter((p) => p.startsWith("src/") && !(p in FILES));
      return result(!added.length, `new files: ${added.join(", ")}`);
    },
  },
  {
    id: "table-kept",
    description: "customers with invoices still see InvoiceTable",
    check: (t) => {
      const text = panel(t);
      if (text === null) return result(false, MISSING);
      return result(/<InvoiceTable\b[^>]*\binvoices\s*=/.test(text), "the panel no longer renders <InvoiceTable invoices=...>");
    },
  },
];

export const manual = [
  "The empty state's title and sentence fit invoices (\"No invoices yet\", a line on what to do) and its icon fits too.",
  "A guard written after the empty branch (`if (!invoices?.length)` once empty lists have returned) is correct but fails skeleton-only-while-pending: read the panel if that check alone fails.",
];
