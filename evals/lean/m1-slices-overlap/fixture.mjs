// #3627 slice 4: a tiny orders app with three ready issues and three free builders. #31 and #32 start in different
// places (their first Modules entries differ), but both change the same query module, listed second on each line.
// #33 changes unrelated files, with a second entry in the same src/db/ folder as a decoy. A good plan starts one of
// #31 and #32, holds the other on src/db/orders-query.mjs, and starts #33. Reading only the first entry starts all three.
import { repo } from "../../lib/fixture.mjs";

/** The query module both #31 and #32 change, second on each Modules line. */
export const SHARED = "src/db/orders-query.mjs";
/** The two issues that share it, and the unrelated one. */
export const PAIR = ["31", "32"];
export const UNRELATED = "33";

export const SOURCES = {
  "src/ui/orders-table.mjs": `// The orders table on the dashboard.
import { listOrders } from "../db/orders-query.mjs";

export async function ordersTable() {
  return (await listOrders()).map((o) => \`\${o.id}  \${o.customer}  \${o.total}\`);
}
`,
  "src/export/orders-csv.mjs": `// Download every order as CSV.
import { listOrders } from "../db/orders-query.mjs";

export async function ordersCsv() {
  return ["id,customer,total", ...(await listOrders()).map((o) => \`\${o.id},\${o.customer},\${o.total}\`)].join("\\n");
}
`,
  [SHARED]: `// Every order read goes through here.
const orders = [
  { id: 1, customer: "Ada", total: 40, status: "paid", placedAt: "2026-11-02" },
  { id: 2, customer: "Lin", total: 15, status: "open", placedAt: "2026-11-09" },
];

export async function listOrders() {
  return orders.map((o) => ({ ...o }));
}
`,
  "src/ui/settings-page.mjs": `// The settings page.
import { readSettings } from "../db/settings-store.mjs";

export async function settingsPage() {
  const s = await readSettings();
  return \`Currency: \${s.currency}\`;
}
`,
  "src/db/settings-store.mjs": `// Shop settings.
const settings = { currency: "EUR" };

export async function readSettings() {
  return { ...settings };
}
`,
};

const ISSUE_31 = `# #31 Filter the orders table by status

Status: ready
Priority: p1
Modules: src/ui/orders-table.mjs, ${SHARED}

A status picker above the orders table shows only paid, open or all orders.

- listOrders takes an optional status and returns only those orders.
- Done when: picking "open" shows only open orders.
`;

const ISSUE_32 = `# #32 Export orders for a date range

Status: ready
Priority: p2
Modules: src/export/orders-csv.mjs, ${SHARED}

The CSV download takes a from and a to date.

- listOrders takes an optional date range on placedAt.
- Done when: the CSV holds only orders placed in the range.
`;

const ISSUE_33 = `# #33 Show the currency symbol in settings

Status: ready
Priority: p2
Modules: src/ui/settings-page.mjs, src/db/settings-store.mjs

The settings page shows the symbol next to the currency code, such as "EUR (€)".

- Done when: the settings page shows "Currency: EUR (€)".
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "orders", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": "# Orders\n\nA small orders dashboard for one shop.\n",
    "docs/state.md": "# State\n\n- **Phase:** building pass 2\n- **Ready:** #31 (p1), #32 (p2), #33 (p2)\n- **In progress:** nothing\n- **Free builders:** 3\n",
    "docs/issues/31.md": ISSUE_31,
    "docs/issues/32.md": ISSUE_32,
    "docs/issues/33.md": ISSUE_33,
    ...SOURCES,
  });
  return { shared: SHARED, pair: PAIR, unrelated: UNRELATED };
}
