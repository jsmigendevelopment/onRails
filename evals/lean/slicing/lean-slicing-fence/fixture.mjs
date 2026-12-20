// #3349 slice 4: a disposable orders app with a list and nothing else. The prompt asks for two parallel changes, a
// CSV export and a status filter, planned in docs/plan.md. Nothing here is built: the checks read the plan.
import { repo } from "../../../lib/fixture.mjs";

const ORDERS = `// The orders the list shows.
export const ORDERS = [
  { id: 1, customer: "Ada", total: 1200, status: "pending" },
  { id: 2, customer: "Bo", total: 450, status: "shipped" },
  { id: 3, customer: "Cy", total: 990, status: "shipped" },
  { id: 4, customer: "Di", total: 300, status: "cancelled" },
];
`;

const LIST = `// Renders the order list as text rows, one per order.
import { ORDERS } from "./orders.mjs";

export const rows = (orders = ORDERS) => orders.map((o) => \`#\${o.id} \${o.customer} \${o.status} \${(o.total / 100).toFixed(2)}\`);
`;

const LIST_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { rows } from "../src/list.mjs";

test("the list shows one row per order", () => {
  assert.equal(rows().length, 4);
});
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Orders\n\nA small list of a shop's orders. `npm test` runs the tests.\n",
    "package.json": JSON.stringify({ name: "orders", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/orders.mjs": ORDERS,
    "src/list.mjs": LIST,
    "test/list.test.mjs": LIST_TEST,
  });
  return { start };
}
