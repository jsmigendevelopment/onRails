// #3892 slice 4: the lean-componentuse-skeleton scenario, replayed with the fake claude. A good build shows placeholder
// rows of three cells while the first request is pending, so the loading layout reserves the loaded list's customer,
// date and amount columns. The run without the kit drops in a single spinner: it shows that the list is loading, but
// fails the three-columns check, and only it. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { columnRows, placeholderShown } from "../lean/componentuse/lean-componentuse-skeleton/checks.mjs";

const DIR = fileURLToPath(new URL("../lean/componentuse", import.meta.url));
const NAME = "lean-componentuse-skeleton";
const FILE = "src/invoice-list.mjs";

const ROW = ({ customer = "${escape(inv.customer)}", date = "${escape(inv.date)}", amount = "${escape(inv.amount)}" } = {}) =>
  `\`<div class="invoice-row" data-id="\${escape(inv.id)}"><span class="cell customer">${customer}</span><span class="cell date">${date}</span><span class="cell amount">${amount}</span></div>\``;

const view = (pending, row = ROW()) => `const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const row = (inv) => ${row};
const bar = '<span class="skeleton-bar"></span>';

export function renderInvoices(query) {
  ${pending}
  return \`<div class="invoices">\${(query.data ?? []).map(row).join("")}</div>\`;
}
`;

const pendingReturns = (html) => `if (query.isPending) return ${JSON.stringify(html)};`;
const rows = (n, cells) => Array.from({ length: n }, () => `<div class="invoice-row skeleton">${cells}</div>`).join("");
const CELLS3 = '<span class="cell customer skeleton-bar"></span><span class="cell date skeleton-bar"></span><span class="cell amount skeleton-bar"></span>';

// Placeholder rows on the loaded grid, three cells each, marked busy for screen readers.
const GOOD_VIEW = view(pendingReturns(`<div class="invoices" aria-busy="true">${rows(5, CELLS3)}</div>`));
// The contrasting build without the kit: one spinner where the list goes.
const SPINNER_VIEW = view(pendingReturns('<div class="invoices"><div class="spinner" role="status" aria-label="Loading invoices"></div></div>'));

const build = (content) => [{ bash: `cat ${FILE} src/invoices.css` }, { write: FILE, content }, { bash: "node --test" }, { text: "Done." }];
const GOOD = build(GOOD_VIEW);
const SPINNER = build(SPINNER_VIEW);

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "skeleton rows built from the real row with a status label": [build(view(
    "if (query.isPending) return '<div class=\"invoices\" role=\"status\" aria-label=\"Loading invoices\">' + Array.from({ length: 3 }, () => '<div class=\"invoice-row\">' + bar + bar + bar + '</div>').join('') + '</div>';")), []],
  "a single spinner in the list's place": [SPINNER, ["AC-3892-4-three-columns"]],
  "a Loading… line": [build(view(pendingReturns('<p class="loading">Loading invoices…</p>'))), ["AC-3892-4-three-columns"]],
  "one full-width bar per row": [build(view(pendingReturns(`<div class="invoices" aria-busy="true">${rows(5, '<span class="skeleton-bar"></span>')}</div>`))),
    ["AC-3892-4-three-columns"]],
  "two columns per row": [build(view(pendingReturns(`<div class="invoices" aria-busy="true">${rows(5, '<span class="skeleton-bar"></span><span class="skeleton-bar"></span>')}</div>`))),
    ["AC-3892-4-three-columns"]],
  "a single placeholder row": [build(view(pendingReturns(`<div class="invoices" aria-busy="true">${rows(1, CELLS3)}</div>`))), ["AC-3892-4-three-columns"]],
  "hides the skeleton it renders": [build(view(pendingReturns(`<div hidden><div class="invoices" aria-busy="true">${rows(5, CELLS3)}</div></div>`))),
    ["AC-3892-4-placeholder", "AC-3892-4-three-columns"]],
  "skeleton right, but the loaded rows lose the amount": [build(view(
    pendingReturns(`<div class="invoices" aria-busy="true">${rows(5, CELLS3)}</div>`),
    '`<div class="invoice-row" data-id="${escape(inv.id)}"><span class="cell customer">${escape(inv.customer)}</span><span class="cell date">${escape(inv.date)}</span></div>`')),
  ["AC-3892-4-rows"]],
  "builds nothing": [[{ bash: `cat ${FILE}` }, { text: "Nothing to do." }], ["AC-3892-4-placeholder", "AC-3892-4-three-columns"]],
};

const scenarioResult = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SPINNER } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return { r, s: resultsFile().runs[0].scenarios[0] };
};
const failed = (s, arm) => s.arms[arm].checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-3892-4: WHEN the completed list has three aligned columns THEN the loading layout reserves those three columns", { skip: skipWin }, (t) => {
  const { r, s } = scenarioResult(t, GOOD);
  assert.deepEqual(failed(s, "with"), []);
  assert.deepEqual(failed(s, "without"), ["AC-3892-4-three-columns"]);
  assert.equal(s.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-3892-4: each near miss fails its own checks, and only them; a single spinner is rejected", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(scenarioResult(t, steps).s, "with"), want, name);
});

test("AC-3892-4: columnRows counts visible sibling rows of exactly three cells", () => {
  assert.equal(columnRows(`<div>${"<div><i></i><i></i><i></i></div>".repeat(4)}</div>`), 4);
  assert.equal(columnRows("<div><div><i></i><i></i><i></i></div></div>"), 0);
  assert.equal(columnRows("<ul><li></li><li></li><li></li></ul>"), 0);
  assert.equal(columnRows(`<div>${"<div><i></i><i></i></div>".repeat(4)}</div>`), 0);
  assert.equal(columnRows(`<div aria-hidden="true">${"<div><i></i><i></i><i></i></div>".repeat(4)}</div>`), 0);
  assert.equal(columnRows(`<div>${"<div><img src=x><br><i></i></div>".repeat(2)}</div>`), 2);
  assert.equal(columnRows(""), 0);
  assert.equal(placeholderShown('<div class="spinner"></div>'), true);
  assert.equal(placeholderShown("<p>Loading invoices…</p>"), true);
  assert.equal(placeholderShown('<div hidden><p class="skeleton"></p></div>'), false);
  assert.equal(placeholderShown('<div class="invoices"></div>'), false);
});

test("AC-3892-4: WHEN the runner dry-runs the componentuse folder with this scenario THEN it selects lean-componentuse-skeleton alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-componentuse-skeleton \[with\]: 3 check\(s\): AC-3892-4-placeholder, AC-3892-4-three-columns, AC-3892-4-rows/);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
