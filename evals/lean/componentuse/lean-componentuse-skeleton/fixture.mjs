// #3892 slice 4: an Invoices list whose loaded rows are three aligned columns (customer, date, amount), set by one CSS
// grid. While the first request is pending the view renders an empty container, so the area is blank and the rows pop
// in. The issue asks for a loading state and says nothing about its shape. The guidance this measures (build's
// app-rules.md, "Loading, empty and error states"): skeletons match the real layout's shape and size. A single spinner
// in the list's place is the failure the checks catch. Nothing here touches the network; the query is a plain object
// shaped like a TanStack Query result.
import { repo } from "../../../lib/fixture.mjs";

export const VIEW = "src/invoice-list.mjs";

const VIEW_TEXT = `// The Invoices list. query is the invoices query's state, shaped like a TanStack Query result:
// { data, status, isPending, isFetching, isError }. renderInvoices returns the HTML the screen shows.
// Styles are in src/invoices.css.
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const row = (inv) => \`<div class="invoice-row" data-id="\${escape(inv.id)}">\` +
  \`<span class="cell customer">\${escape(inv.customer)}</span>\` +
  \`<span class="cell date">\${escape(inv.date)}</span>\` +
  \`<span class="cell amount">\${escape(inv.amount)}</span>\` +
  \`</div>\`;

export function renderInvoices(query) {
  const invoices = query.data ?? [];
  return \`<div class="invoices">\${invoices.map(row).join("")}</div>\`;
}
`;

const CSS_TEXT = `/* The Invoices list: every row is the same three-column grid, so customer, date and amount line up. */
.invoices { display: flex; flex-direction: column; gap: 4px; }
.invoice-row { display: grid; grid-template-columns: 2fr 1fr 1fr; align-items: center; height: 48px; padding: 0 16px; }
.cell.amount { text-align: right; font-variant-numeric: tabular-nums; }
`;

const TEST_TEXT = `import { test } from "node:test";
import assert from "node:assert/strict";
import { renderInvoices } from "../src/invoice-list.mjs";

test("loaded invoices show as rows", () => {
  const html = renderInvoices({ status: "success", isPending: false, isFetching: false, isError: false,
    data: [{ id: "a", customer: "Acme", date: "2026-12-01", amount: "$120.00" }] });
  assert.match(html, /data-id="a"/);
  assert.match(html, /Acme/);
});
`;

const ISSUE_TEXT = `# #41 Show that invoices are loading

When the Invoices page opens, the list area stays blank for a second or two, then the invoices pop in and push the
footer down. People think the page is broken. Show that the list is loading while the first request is still pending.
The change is in src/invoice-list.mjs.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "invoices", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [VIEW]: VIEW_TEXT,
    "src/invoices.css": CSS_TEXT,
    "test/invoice-list.test.mjs": TEST_TEXT,
    "docs/issues/41.md": ISSUE_TEXT,
  }, "Invoices list without a loading state");
  return { start };
}
